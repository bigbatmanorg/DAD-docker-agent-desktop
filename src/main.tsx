// Start-up sequence (architecture section 6) and the window's lifecycle.
import { filesystem, init } from '@neutralinojs/lib';
import { createRoot } from 'react-dom/client';
import { log, rotateLog } from './log.ts';
import { onWindowClose, exitApp, watchFolder } from './platform/app.ts';
import { applyAppearance } from './ui/appearance.ts';
import type { Accent } from './runtime/accent.ts';
import { pickFolder } from './platform/dialogs.ts';
import { isDirectory, list, remove } from './platform/fs.ts';
import { basename, canonicalFolder, dadHome, isAbsolute, isWindows, join, projectKey } from './platform/paths.ts';
import { errText, pruneOldHelpers, resolveBridge } from './provision/bridge.ts';
import { resolveRuntime } from './provision/runtime.ts';
import { writeEngineConfig } from './runtime/engine-config.ts';
import { layerAgentNames, stageAgents, stagedAgentsDir, stagedFoldersToRemove, type StagedAgent } from './runtime/staging.ts';
import { builderConfig, builderDir, builderFoldersToRemove, hasToolGroups, mcpEnv, pendingDirOf, writeBuilderConfig } from './runtime/builder.ts';
import { useBuilder } from './stores/builder.ts';
import { findCandidates, instructionList, LAYERS, loadedEverywhere, parseLoadedRecord, resolveStack, targetFor, type InstructionFs, type StackEntry } from './runtime/instructions.ts';
import { useInstructions, type InstructionsDeps } from './stores/instructions.ts';
import { exists, fileSize, mkdirp, readText, writeText } from './platform/fs.ts';
import { dirname } from './platform/paths.ts';
import { openWithSystem } from './runtime/agent-ops.ts';
import { assetOf, ensureMcpCommand, ensurePinnedTool, installBrowser, pinnedToolDir, pinnedToolPath, pruneOldMcpDirs } from './provision/tools.ts';
import { browserHome, computerUseEnv } from './runtime/computer-use.ts';
import { searchEnv } from './runtime/websearch.ts';
import { canvasEnv } from './runtime/canvas.ts';
import { runningPids } from './platform/proc.ts';
import { getEnv, hostPid } from './platform/env.ts';
import { startPerfProbe } from './ui/perf.ts';
import { runtimeLogTail } from './runtime/diagnostics.ts';
import { savedKeyNames, updateKeys } from './runtime/secrets.ts';
import { providersConfigured, type KeyChanges, type ProviderSettings } from './runtime/providers.ts';
import { Supervisor } from './runtime/supervisor.ts';
import { ProjectRuntime, StartError, type StartResult } from './runtime/project-runtime.ts';
import { addRecentFolder, addWorkspaceFolder, parseSettings, settingsPath, useSettings, workspaceWith, type Settings, type Workspace } from './stores/settings.ts';
import { useWorkspace, type WorkspaceActions } from './stores/workspace.ts';
import { removeFromSidebar, setFolderCollapsed, type FolderOps } from './runtime/folder-ops.ts';
import { openNewWindow } from './platform/app.ts';
import { openInFolder } from './runtime/agent-ops.ts';
import { helperListModels, helperProviderCheck, useEndpointModels } from './runtime/endpoint-models.ts';
import { helperMemory, useMemory } from './runtime/memory.ts';
import { memoryDbPath } from './runtime/engine-config.ts';
import { useStartup } from './stores/startup.ts';
import { anyTurnRunning, useConversations } from './stores/conversations.ts';
import { AppErrorBoundary } from './ui/ErrorBoundary.tsx';
import { collect, diagnosticsFor } from './ui/AboutDialog.tsx';
import { copyText } from './platform/clipboard.ts';
import { apiFor, useRuntime } from './stores/runtime.ts';
import { ChatScreen } from './ui/chat/ChatScreen.tsx';
import { StartupScreen } from './ui/StartupScreen.tsx';
import { confirmAction, ConfirmHost } from './ui/kit/confirm.tsx';
import { loadFolderDefault, loadProjectAgents, saveProjectAgents } from './runtime/agent-ops.ts';
import { projectAgentsStep } from './runtime/agent-files.ts';
import { dropFolderAgents, setFolderAgents, useAgents, type AgentControl } from './stores/agents.ts';
import { Toaster } from './ui/Toaster.tsx';
import { DiagnosticsDialog } from './ui/DiagnosticsDialog.tsx';
import { FilesDialog } from './ui/FilesDialog.tsx';
import { useToasts } from './stores/toasts.ts';
import { applyPlanned, checkAndUpdate, checkDue, CHECK_EVERY_MS, countOtherWindows, ensureWindowsLauncher, planNow, planUpdate, runningOffer, type UpdateStatus } from './updater.ts';
import { useUpdate } from './stores/update.ts';

const ui = () => useStartup.getState();

/**
 * First positional CLI argument (`dad <folder>`), resolved against the caller's cwd; otherwise
 * DAD_OPEN_FOLDER, set by a DAD window that opened this one ("Open another folder").
 */
async function resolveTargetPath(): Promise<string | null> {
  const arg = window.NL_ARGS.slice(1).find((a) => !a.startsWith('--')) ?? ((await getEnv('DAD_OPEN_FOLDER')) || null);
  if (!arg) return null;
  const isAbs = isAbsolute(arg);
  const joined = isAbs ? arg : await filesystem.getJoinedPath(window.NL_CWD, arg);
  return filesystem.getNormalizedPath(joined);
}

/** A file means its parent folder; a missing path means "no folder" plus a message. */
async function checkFolder(path: string | null): Promise<{ folder: string | null; problem: string | null }> {
  if (!path) return { folder: null, problem: null };
  try {
    const st = await filesystem.getStats(path);
    const dir = st.isDirectory ? path : (await filesystem.getPathParts(path)).parentPath;
    const folder = canonicalFolder(dir);
    // docker-agent refuses a working_dir that contains ".." anywhere (pkg/server/session_manager.go).
    if (folder.includes('..')) {
      return { folder: null, problem: `docker-agent cannot work in a folder whose path contains "..": ${folder}. Rename the folder or open it through another path.` };
    }
    return { folder, problem: null };
  } catch {
    return { folder: null, problem: `Folder not found: ${path}` };
  }
}

function describe(s: UpdateStatus): string {
  switch (s.kind) {
    case 'disabled': return 'Auto-update disabled (DAD_NO_UPDATE=1)';
    case 'up-to-date': return `Up to date (latest release ${s.latest})`;
    case 'skipped': return `Update skipped: ${s.reason}`;
    case 'deferred': return `Update ${s.to} is ready. Close the other DAD windows and start DAD again.`;
    case 'restarting': return `Updated to ${s.to}, restarting...`;
    case 'installer-started': return `Installing ${s.to}...`;
    case 'error': return `Update check failed: ${s.message}`;
  }
}

/** Set while the helper and runtime are being provisioned for this window. */
let provisioning = false;
/** Set once the helper and runtime are provisioned for this window. */
let provisioned: { home: string; bridge: string; runtime: string; tag: string; mcpDir: string } | null = null;
/** One runtime per folder of this window (architecture section 2). */
const runtimes = new Map<string, ProjectRuntime>();

/** A failure before the window runs (provisioning): the start-up screen shows it with Retry. */
async function failed(e: unknown, projectDir?: string): Promise<void> {
  let message = errText(e);
  await log(`startup: failed ${message.split('\n')[0]}`);
  if (projectDir) {
    const tail = await runtimeLogTail(projectDir);
    if (tail) message += `\n\nLast lines of runtime.log:\n${tail}`;
  }
  ui().set({ phase: 'error', error: message, progress: null });
}

const workspace = () => useSettings.getState().settings.workspace;

/**
 * Changes the workspace (and the recent folders) in settings.json, applied to the file's current
 * content under its lock, so folders another window added stay. A failure is logged, not fatal.
 */
async function saveWorkspace(change: (w: Workspace) => Workspace, recent?: string): Promise<void> {
  const patch = (cur: Settings) => ({ workspace: change(cur.workspace), ...(recent ? { recentFolders: addRecentFolder(cur.recentFolders, recent) } : {}) });
  const s = useSettings.getState().settings;
  useSettings.setState({ settings: { ...s, ...patch(s) } });
  await useSettings.getState().update(patch).catch(async (e) => {
    await log(`settings: could not record the folders: ${errText(e)}`);
    return useSettings.getState().settings;
  });
}

/** Steps 3–5: the helper, docker-agent and the provider; then the window runs. */
async function provision(focus: string | null): Promise<void> {
  if (provisioning) return;
  provisioning = true;
  try {
    ui().set({ phase: 'provision', step: 'Checking the helper…', progress: null, error: null, folder: focus });
    const home = useSettings.getState().home!;
    const bridge = await resolveBridge(home, (step) => ui().set({ step }));
    void pruneOldHelpers(home, bridge, log);
    ui().set({ step: 'Checking docker-agent…' });
    const runtime = await resolveRuntime(home, bridge, (received, total) =>
      ui().set({ step: 'Downloading docker-agent…', progress: { received, total } }),
    );
    // dad-mcp: the command agent files use for DAD's own MCP servers (roadmap 0.8 milestone 16).
    const mcpDirPath = await ensureMcpCommand(home, bridge);
    void pruneOldMcpDirs(home, mcpDirPath, log);
    provisioned = { home, bridge, runtime: runtime.path, tag: runtime.tag, mcpDir: mcpDirPath };
    useBuilder.getState().setDeps({
      async where(folder) {
        const rt = runtimes.get(folder);
        if (!rt) return null;
        const userHome = await getEnv(isWindows() ? 'USERPROFILE' : 'HOME');
        const stack = lastStacks.get(folder) ?? [];
        const instructionTargets = Object.fromEntries(LAYERS.map((l) => [l.id, targetFor(l.id, stack, { userHome, dadHome: home, folder })]));
        return {
          pendingDir: pendingDirOf(builderDir(rt.projectDir, hostPid())),
          places: { home, folder, userHome, staged: lastStaged.get(folder)?.staged ?? [], instructionTargets },
        };
      },
      saveKeys: (keys) => updateKeys(bridge, home, keys, []),
      restart: (folder, reason) => restartRuntime(folder, reason),
      toolsPublished: async () => void (await ensurePinnedTool(home, bridge, 'uv')),
    });
    useInstructions.getState().setDeps(instructionDeps(bridge));
    useAgents.setState({ app: { home, bridge, runtime: runtime.path }, setInstructions });
    useEndpointModels.getState().setRunner(helperListModels(bridge), helperProviderCheck(bridge));
    useMemory.getState().setup(memoryDbPath(home), helperMemory(bridge));
    if (!providersConfigured(useSettings.getState().settings)) {
      ui().set({ phase: 'provider', progress: null, savedKeys: await savedKeyNames(home) });
      await log('provider: setup needed');
      return;
    }
  } catch (e) {
    await failed(e);
    return;
  } finally {
    provisioning = false;
  }
  await enterRunning(focus);
}

/**
 * The chat screen with every folder of the workspace in the sidebar; their chats come from
 * chats.json. Only the focused folder's runtime starts now; the others start when expanded or
 * when one of their chats is opened (architecture section 2).
 */
async function enterRunning(focus: string | null): Promise<void> {
  const folders = workspace().folders;
  for (const f of folders) {
    await runtimeFor(f);
    void useConversations.getState().refreshSessions(f);
  }
  const first = focus ?? folders.find((f) => !workspace().collapsed.includes(f)) ?? folders[0] ?? null;
  useRuntime.getState().setFolder(first);
  if (first && !useAgents.getState().folder) useAgents.getState().setFolder(first);
  ui().set({ phase: 'running', tag: provisioned!.tag, progress: null, setupOpen: false });
  await log(`workspace: ${folders.length} folder(s)${first ? `, focus ${first}` : ''}`);
  void startUpdateChecks();
  if (first) await ensureStarted(first);
}

/** The runtime object of a folder (created on first use; nothing starts yet). */
async function runtimeFor(folder: string): Promise<ProjectRuntime> {
  const known = runtimes.get(folder);
  if (known) return known;
  const p = provisioned!;
  const projectDir = join(p.home, 'projects', await projectKey(folder));
  const again = runtimes.get(folder); // created while the key was computed
  if (again) return again;
  const rt: ProjectRuntime = new ProjectRuntime(folder, projectDir, {
    async stage(r) {
      const folderAgents = join(r.folder, '.dad', 'agents');
      const useFolderAgents = await folderAgentsAllowed(r.folder, r.projectDir, folderAgents);
      if (!pruned.has(r.projectDir)) {
        pruned.add(r.projectDir);
        await pruneStagedFolders(r.projectDir);
      }
      const agentsDir = stagedAgentsDir(r.projectDir, hostPid());
      stagedDirs.add(agentsDir);
      const instructions = useSettings.getState().settings.genUi.instructions;
      const staged = await stageAgents(agentsDir, join(p.home, 'agents'), useFolderAgents ? folderAgents : null, { instructions });
      lastStaged.set(r.folder, { staged, agentsDir });
      return { staged, agentsDir };
    },
    engine: async (): Promise<{ env: Record<string, string>; envFile: string }> => {
      const base = await writeEngineConfig(p.home, useSettings.getState().settings);
      return { ...base, env: { ...base.env, ...(await builderEnv(rt, base)) } };
    },
    supervisor: (o) => new Supervisor({
      bridge: p.bridge, runtime: p.runtime, home: p.home, projectDir: o.projectDir, folder: o.folder, env: o.env, envFile: o.envFile, agentsDir: o.agentsDir,
      onChange: (sv) => o.onState(sv.state, sv.error),
    }),
    api: apiFor,
    log,
    changed: (r) => useRuntime.getState().setProject(r.folder, { state: r.state, api: r.api, agents: r.agents, projectDir: r.projectDir, stopped: r.state === 'failed' ? r.error : null }),
    turnRunning: (f) => anyTurnRunning(f),
    ask: (reason, f) =>
      confirmAction({
        title: 'Restart the runtime?',
        body: `${reason} A turn is still running in ${basename(f) || f}; restarting stops it.`,
        confirmLabel: 'Restart',
        destructive: true,
      }),
  });
  runtimes.set(folder, rt);
  useRuntime.getState().setProject(folder, { projectDir });
  return rt;
}

/** After a successful start: the folder's chats, agents and open chat follow the new runtime. */
async function afterStart(rt: ProjectRuntime): Promise<void> {
  const reopen = useConversations.getState().selected;
  await log(`runtime: running tag=${provisioned!.tag} folder=${rt.folder}`);
  setFolderAgents(rt.folder, { folderDefault: await loadFolderDefault(rt.projectDir), control: agentControl(rt) });
  useConversations.getState().reset(rt.folder);
  await useConversations.getState().refreshSessions(rt.folder);
  void useConversations.getState().refreshChanges(rt.folder);
  // After a (re)start the open chat comes back with its history reloaded from the runtime.
  if (reopen?.folder === rt.folder && useConversations.getState().folders[rt.folder]?.sessions.some((x) => x.id === reopen.sessionId)) useConversations.getState().select(reopen);
}

const startProblems = (folder: string, problems: string | null) => {
  if (problems) useToasts.getState().push({ level: 'warning', title: `Some agent files of ${basename(folder) || folder} were not loaded`, body: problems.slice(0, 400) });
};

/** A folder's runtime that did not start: the folder shows it (red dot, banner with Restart). */
async function startFailed(rt: ProjectRuntime, e: unknown): Promise<void> {
  let message = errText(e);
  if (!(e instanceof StartError && e.agentCheck)) {
    const tail = await runtimeLogTail(rt.projectDir);
    if (tail) message += `\n\nLast lines of runtime.log:\n${tail}`;
  }
  await log(`runtime: ${rt.folder} failed ${errText(e).split('\n')[0]}`);
  useRuntime.getState().setProject(rt.folder, { state: 'failed', stopped: message });
}

/**
 * Starts a folder's runtime unless it runs or is starting (expanding a folder, opening one of its
 * chats, choosing it on the Agents screen). An agent file docker-agent rejects does not stop the
 * start (review U3).
 */
async function ensureStarted(folder: string): Promise<void> {
  if (!provisioned || !providersConfigured(useSettings.getState().settings)) return;
  const rt = await runtimeFor(folder);
  if (rt.state === 'running' || rt.busy) return;
  try {
    const problems = await rt.start({ tolerateAgentErrors: true });
    if (problems === 'busy') return;
    await afterStart(rt);
    startProblems(folder, problems);
  } catch (e) {
    await startFailed(rt, e);
  }
}

/** The agents of the last staging run of each folder (for the builder's configuration). */
const lastStaged = new Map<string, { staged: StagedAgent[]; agentsDir: string }>();

/**
 * Browser and computer use (milestone 18): both programs are downloaded at the first runtime start
 * (small, checked), then Chrome for Testing in the background; a failure is logged and the tools
 * report it when called. One attempt per window.
 */
let computerUse: Promise<{ browser: boolean; desktop: boolean }> | null = null;
let chrome: string | null = null;
function ensureComputerUse(home: string, bridge: string): Promise<{ browser: boolean; desktop: boolean }> {
  computerUse ??= (async () => {
    const got = async (key: 'agent-browser' | 'agent-desktop') =>
      ensurePinnedTool(home, bridge, key).then(() => true, async (e) => (await log(`tools: ${errText(e)}`), false));
    const [browser, desktop] = await Promise.all([got('agent-browser'), got('agent-desktop')]);
    if (browser) {
      void installBrowser(bridge, pinnedToolPath(home, 'agent-browser'), browserHome(home)).then(
        async (exe) => {
          if (!chrome) await log(`tools: Chrome for Testing ready at ${exe}`);
          chrome = exe;
        },
        (e) => log(`tools: Chrome for Testing: ${errText(e)}`),
      );
    }
    return { browser, desktop };
  })();
  return computerUse;
}

/**
 * The MCP environment of a runtime start (roadmap 0.8 milestones 16–18): dad-mcp and the pinned
 * browser and desktop programs on PATH, the builder's configuration file (written here) and the
 * script tools' uv. uv is downloaded when the first tool group exists; a failed download is logged
 * and the tools report it when called.
 */
async function builderEnv(rt: ProjectRuntime, base: { env: Record<string, string>; envFile: string }): Promise<Record<string, string>> {
  const p = provisioned!;
  let uv = pinnedToolPath(p.home, 'uv');
  if (await hasToolGroups(p.home)) {
    uv = await ensurePinnedTool(p.home, p.bridge, 'uv').catch(async (e) => {
      await log(`tools: ${errText(e)}`);
      return uv;
    });
  }
  const dir = builderDir(rt.projectDir, hostPid());
  stagedDirs.add(dir);
  const last = lastStaged.get(rt.folder);
  const projectAgents = await loadProjectAgents(rt.projectDir);
  const cfg = builderConfig({
    home: p.home, folder: rt.folder, projectDir: rt.projectDir, agentsDir: last?.agentsDir ?? stagedAgentsDir(rt.projectDir, hostPid()), dir,
    userHome: await getEnv(isWindows() ? 'USERPROFILE' : 'HOME'), projectAgents,
    staged: last?.staged ?? [], runtime: p.runtime, envFile: base.envFile, env: base.env, uv, uvAsset: assetOf('uv'),
  });
  const cfgPath = await writeBuilderConfig(dir, cfg);
  // Instruction files (milestone 24): the folder's stack, read by `dad-mcp instructions` every turn.
  const stack = await instructionStack(rt.folder);
  lastStacks.set(rt.folder, stack);
  const instructionsPath = join(rt.projectDir, 'instructions.json');
  await writeText(instructionsPath, JSON.stringify(instructionList(stack, join(rt.projectDir, 'instructions-loaded.json')), null, 2) + '\n');
  await log(`instructions: ${stack.filter((e) => e.state === 'loaded').map((e) => e.id).join(',') || 'none'}`);
  const cu = await ensureComputerUse(p.home, p.bridge);
  const dirs = [p.mcpDir, ...(cu.browser ? [pinnedToolDir(p.home, 'agent-browser')] : []), ...(cu.desktop ? [pinnedToolDir(p.home, 'agent-desktop')] : [])];
  return {
    ...mcpEnv({ home: p.home, mcpDirs: dirs, builderConfig: cfgPath, uv, envFile: base.envFile, pathSep: isWindows() ? ';' : ':' }),
    ...computerUseEnv({ home: p.home, pid: hostPid(), projectDir: rt.projectDir, agentBrowser: cu.browser ? pinnedToolPath(p.home, 'agent-browser') : null, chrome }),
    ...searchEnv(useSettings.getState().settings.searchUrl),
    ...canvasEnv(p.home, rt.folder, projectAgents),
    DAD_INSTRUCTIONS: instructionsPath,
  };
}

/** The last resolved instruction stack of each folder (for the Apply card's targets). */
const lastStacks = new Map<string, StackEntry[]>();

const instructionFs: InstructionFs = {
  size: async (path) => ((await exists(path)) && !(await isDirectory(path)) ? fileSize(path) : null),
  readText,
};

/** The instruction stack of a folder (null: layers 1 and 2 only), with the saved switches. */
async function instructionStack(folder: string | null): Promise<StackEntry[]> {
  const userHome = await getEnv(isWindows() ? 'USERPROFILE' : 'HOME');
  const cands = await findCandidates({ userHome, dadHome: provisioned!.home, folder }, instructionFs);
  return resolveStack(cands, useSettings.getState().settings.instructionSources, instructionFs);
}

/** Asks before restarting while a turn runs; true when it may go on. */
async function mayRestart(what: string): Promise<boolean> {
  if (!anyTurnRunning()) return true;
  return confirmAction({
    title: 'Restart the runtimes?',
    body: `${what} restarts the runtime of every open folder. A turn is still running; restarting stops it.`,
    confirmLabel: 'Change and restart',
    destructive: true,
  });
}

/** Settings, Instructions (milestone 24). */
function instructionDeps(bridge: string): InstructionsDeps {
  return {
    async load(folder) {
      const stack = await instructionStack(folder);
      const rt = folder ? runtimes.get(folder) : undefined;
      const recPath = rt ? join(rt.projectDir, 'instructions-loaded.json') : null;
      const record = recPath && (await exists(recPath)) ? parseLoadedRecord(await readText(recPath)) : null;
      return { stack, record };
    },
    open: (path) => openWithSystem(bridge, path),
    read: async (path) => ((await exists(path)) ? readText(path) : ''),
    async write(path, text) {
      // A loaded file's edits reach the next turn by themselves; a new file, or one left out at the
      // last start (empty, a copy), joins the hook's list at a restart (GUI finding F3).
      const restart = !loadedEverywhere(path, [...runtimes.keys()].map((f) => lastStacks.get(f) ?? []));
      if (restart && !(await mayRestart('Saving this instruction file'))) return 'cancelled';
      await mkdirp(dirname(path));
      await writeText(path, text);
      await log(`instructions: saved ${path}`);
      if (restart) await restartAllRuntimes('an instruction file to load');
      return 'done';
    },
    async setSwitches(next) {
      if (!(await mayRestart('Changing the instruction files'))) return 'cancelled';
      await useSettings.getState().update(() => ({ instructionSources: next }));
      await log(`instructions: switched off ${Object.keys(next).filter((k) => next[k] === false).join(',') || 'none'}`);
      await restartAllRuntimes('instruction sources');
      return 'done';
    },
  };
}

/** projects/<key> folders already cleaned up in this window, and the staged folders it made. */
const pruned = new Set<string>();
const stagedDirs = new Set<string>();

/** Removes staged agent folders of windows that no longer run (review B6, B10). */
async function pruneStagedFolders(projectDir: string): Promise<void> {
  try {
    if (!(await isDirectory(projectDir))) return; // first start in this folder: nothing to clean
    const names = (await list(projectDir)).map((e) => e.name);
    if (!names.some((n) => n === 'agents' || n.startsWith('agents.') || n.startsWith('agents-') || n.startsWith('builder-'))) return;
    const running = await runningPids();
    if (!running) return;
    for (const n of [...stagedFoldersToRemove(names, hostPid(), running), ...builderFoldersToRemove(names, hostPid(), running)]) {
      await remove(join(projectDir, n)).catch(() => {});
      await log(`agents: removed the staged folder ${n} of a window that is gone`);
    }
  } catch (e) {
    await log(`agents: cleanup failed ${errText(e)}`);
  }
}

/**
 * Review S2: a folder's own agents (`<folder>/.dad/agents`) are used only after the user agreed
 * once for this folder; the answer is kept in project.json and can be changed on the Agents screen.
 */
async function folderAgentsAllowed(folder: string, projectDir: string, folderAgents: string): Promise<boolean> {
  const names = await layerAgentNames(folderAgents);
  let choice = await loadProjectAgents(projectDir);
  const step = projectAgentsStep(names, choice);
  if (step === 'ask') {
    const ok = await confirmAction({
      title: 'Use this folder\'s own agents?',
      body: `This folder has its own agents (${names.join(', ')}) in ${folderAgents}. An agent file can replace the default agent and can run commands through hooks without asking you. Use them only if you trust this folder. You can change this later on the Agents screen.`,
      confirmLabel: 'Use them',
      cancelLabel: 'Don\'t use them',
    });
    choice = ok ? 'allow' : 'deny';
    await saveProjectAgents(projectDir, choice);
    await log(`agents: folder agents ${choice === 'allow' ? 'allowed' : 'denied'} (${names.join(',')})`);
  }
  setFolderAgents(folder, { projectAgents: { names, choice } });
  return step === 'use' || (step === 'ask' && choice === 'allow');
}

/** What the Agents screen may do with the runtime of a folder. */
function agentControl(rt: ProjectRuntime): AgentControl {
  const p = provisioned!;
  return {
    home: p.home, folder: rt.folder, projectDir: rt.projectDir, bridge: p.bridge, runtime: p.runtime,
    restart: (reason) => restartRuntime(rt.folder, reason),
  };
}

/**
 * The one way to restart a folder's runtime (review U3). Asks while a turn runs in it; an agent
 * file docker-agent rejects does not stop the start (its text is returned).
 */
async function restartRuntime(folder: string, reason: string): Promise<StartResult | 'cancelled'> {
  if (!provisioned) return 'busy';
  const rt = await runtimeFor(folder);
  if (rt.busy) return 'busy';
  try {
    const r = await rt.restart(reason);
    if (r !== 'cancelled' && r !== 'busy') await afterStart(rt);
    return r;
  } catch (e) {
    await startFailed(rt, e);
    return errText(e);
  }
}

/** Reload agents and the Restart button of a folder: problems with agent files are shown, not fatal. */
async function reloadAgents(folder: string): Promise<void> {
  const r = await restartRuntime(folder, 'Reload agents.');
  if (r === 'cancelled') return;
  if (r === 'busy') {
    useToasts.getState().push({ level: 'info', title: 'The runtime is starting', body: 'Try again in a moment.' });
    return;
  }
  startProblems(folder, r);
}

/**
 * Saving the providers (a provider added, edited or removed, a key, the default model) restarts
 * every runtime of the window that runs (in parallel): keys and DOCKER_AGENT_DEFAULT_MODEL are read
 * at start. Asks first while a turn runs in any folder. On the first setup it opens the window.
 */
async function saveProviders(next: ProviderSettings, keys: KeyChanges): Promise<void> {
  if (!provisioned) throw new Error('The helper is not ready yet.');
  const p = provisioned;
  if (anyTurnRunning()) {
    const ok = await confirmAction({
      title: 'Restart the runtimes?',
      body: 'Saving the providers restarts the runtime of every open folder. A turn is still running; restarting stops it.',
      confirmLabel: 'Save and restart',
      destructive: true,
    });
    if (!ok) throw new Error('Not saved: a turn is still running. Save again when it has finished, or stop it first.');
  }
  await updateKeys(p.bridge, p.home, keys.set, keys.remove);
  await useSettings.getState().update({ providers: next.providers, defaultModel: next.defaultModel });
  await log(`provider: saved ${next.providers.map((x) => `${x.id}(${x.kind})`).join(',')} default=${next.defaultModel ?? 'none'}${keys.set.length ? ` keys=${keys.set.map((k) => k.name).join(',')}` : ''}${keys.remove.length ? ` removed=${keys.remove.join(',')}` : ''}`);
  ui().set({ savedKeys: await savedKeyNames(p.home) });
  if (ui().phase !== 'running') {
    await enterRunning(ui().folder);
    return;
  }
  // The providers dialog stays open: more providers may follow.
  await restartAllRuntimes('the new providers');
}

/** Restarts every runtime of the window that runs or failed, in parallel. */
async function restartAllRuntimes(why: string): Promise<void> {
  const running = [...runtimes.values()].filter((rt) => rt.state === 'running' || rt.state === 'failed');
  await log(`runtime: restarting ${running.length} runtime(s) for ${why}`);
  await Promise.all(running.map(async (rt) => {
    try {
      const r = await rt.start({ tolerateAgentErrors: true });
      if (r === 'busy') return;
      await afterStart(rt);
      startProblems(rt.folder, r);
    } catch (e) {
      await startFailed(rt, e);
    }
  }));
}

/**
 * The Agents screen's "Built-in agents use generated interfaces" switch (milestone 14): saves
 * genUi.instructions and restarts the runtimes, which stage the matching `_dad/` files. Asks first
 * while a turn runs anywhere; nothing changes when the user declines.
 */
async function setInstructions(on: boolean): Promise<'done' | 'cancelled'> {
  if (anyTurnRunning()) {
    const ok = await confirmAction({
      title: 'Restart the runtimes?',
      body: 'Changing the instructions of the built-in agents restarts the runtime of every open folder. A turn is still running; restarting stops it.',
      confirmLabel: 'Change and restart',
      destructive: true,
    });
    if (!ok) return 'cancelled';
  }
  await useSettings.getState().update((cur) => ({ genUi: { ...cur.genUi, instructions: on } }));
  await log(`agents: generated-interface instructions ${on ? 'on' : 'off'}`);
  await restartAllRuntimes(`instructions ${on ? 'on' : 'off'}`);
  return 'done';
}

/**
 * Settings, Web search (milestone 19): saves the SearXNG address and restarts the runtimes, whose
 * `dad-mcp web-search` reads DAD_SEARCH_URL at start. Asks first while a turn runs anywhere.
 */
async function setSearchUrl(url: string): Promise<'done' | 'cancelled'> {
  if (anyTurnRunning()) {
    const ok = await confirmAction({
      title: 'Restart the runtimes?',
      body: 'Changing the web search address restarts the runtime of every open folder. A turn is still running; restarting stops it.',
      confirmLabel: 'Change and restart',
      destructive: true,
    });
    if (!ok) return 'cancelled';
  }
  await useSettings.getState().update(() => ({ searchUrl: url }));
  await log(`settings: web search ${url ? `address ${url}` : 'off'}`);
  await restartAllRuntimes('search url');
  return 'done';
}

/** Stops every runtime of this window, in parallel (each stop can take up to 8 s). */
async function stopAll(): Promise<void> {
  await Promise.all([...runtimes.values()].map((rt) => rt.stop().catch(async (e) => log(`shutdown: stopping ${rt.folder} failed: ${errText(e)}`))));
}

async function openSetup(): Promise<void> {
  if (!provisioned) return;
  ui().set({ setupOpen: true, savedKeys: await savedKeyNames(provisioned.home) });
}

/** Adds a folder to the window: the list in settings, its runtime object, and starts it. */
async function addFolder(path: string | null): Promise<void> {
  let picked = path;
  if (!picked) {
    try {
      picked = await pickFolder('Add a folder');
    } catch (e) {
      await log(`folder: dialog failed ${errText(e)}`);
      useToasts.getState().push({ level: 'error', title: 'The folder dialog failed', body: errText(e) });
      return;
    }
    await log(`folder: dialog returned ${picked ?? '(cancelled)'}`);
    if (!picked) return;
  }
  const { folder, problem } = await checkFolder(picked);
  if (!folder) {
    if (ui().phase === 'running') useToasts.getState().push({ level: 'error', title: 'Cannot add this folder', body: problem ?? picked });
    else ui().set({ folderProblem: problem });
    return;
  }
  await log(`folder: added ${folder}`);
  await saveWorkspace((w) => addWorkspaceFolder(w, folder), folder);
  if (ui().phase !== 'running') {
    ui().set({ folder });
    await provision(folder);
    return;
  }
  await runtimeFor(folder);
  void useConversations.getState().refreshSessions(folder);
  useRuntime.getState().setFolder(folder);
  await ensureStarted(folder);
}

/** The effects behind expanding, collapsing and removing a folder (src/runtime/folder-ops.ts). */
const folderOps: FolderOps = {
  save: (change) => saveWorkspace(change),
  ensureStarted,
  async stop(folder) {
    const rt = runtimes.get(folder);
    if (!rt) return;
    await rt.stop();
    const staged = stagedAgentsDir(rt.projectDir, hostPid());
    await remove(staged).catch(() => {});
    stagedDirs.delete(staged);
  },
  forget(folder) {
    runtimes.delete(folder);
    useConversations.getState().removeFolder(folder);
    useRuntime.getState().removeProject(folder);
    dropFolderAgents(folder);
  },
  turnRunning: (folder) => anyTurnRunning(folder),
  ask: (folder) =>
    confirmAction({
      title: `Remove ${basename(folder) || folder} from the sidebar?`,
      body: 'A turn is still running in this folder. Removing the folder stops its runtime and the turn. Its chats stay on disk; adding the folder again shows them.',
      confirmLabel: 'Remove',
      destructive: true,
    }),
};

async function removeFolder(folder: string): Promise<void> {
  if (!(await removeFromSidebar(folderOps, folder))) return;
  if (useRuntime.getState().folder === folder) useRuntime.getState().setFolder(workspace().folders[0] ?? null);
  if (!useAgents.getState().folder && workspace().folders[0]) useAgents.getState().setFolder(workspace().folders[0]!);
  await log(`folder: removed ${folder}`);
}

const actions: WorkspaceActions = {
  addFolder,
  ensureStarted,
  setCollapsed: (folder, collapsed) => setFolderCollapsed(folderOps, folder, collapsed),
  remove: removeFolder,
  reloadAgents,
  async openInNewWindow(folder) {
    try {
      await log(`folder: opening a new window on ${folder}`);
      await openNewWindow(folder);
      useToasts.getState().push({ level: 'info', title: 'Opening a new window', body: folder });
    } catch (e) {
      useToasts.getState().push({ level: 'error', title: 'Could not open a new window', body: errText(e) });
    }
  },
  async reveal(folder) {
    try {
      await openInFolder(provisioned!.bridge, folder, folder);
    } catch (e) {
      useToasts.getState().push({ level: 'error', title: 'Could not open the folder', body: errText(e) });
    }
  },
  async openChat(folder, sessionId) {
    useAgents.getState().setView('chats');
    useRuntime.getState().setFolder(folder);
    useConversations.getState().select({ folder, sessionId });
    await ensureStarted(folder);
    // Started just now: afterStart re-selected the chat; otherwise make sure its history loads.
    const e = useConversations.getState().open[sessionId];
    if (useConversations.getState().selected?.sessionId === sessionId && e && !e.historyLoaded) void useConversations.getState().loadHistory(sessionId);
  },
  async showAgents(folder) {
    useAgents.getState().setFolder(folder);
    useAgents.getState().setView('agents');
    await ensureStarted(folder);
  },
};
useWorkspace.setState({ actions });

async function chooseFolder(picked: string): Promise<void> {
  await addFolder(picked);
}

async function openFolder(): Promise<void> {
  let picked: string | null;
  try {
    picked = await pickFolder();
  } catch (e) {
    await log(`folder: dialog failed ${errText(e)}`);
    ui().set({ folderProblem: `The folder dialog failed: ${errText(e)}` });
    return;
  }
  await log(`folder: dialog returned ${picked ?? '(cancelled)'}`);
  if (picked) await chooseFolder(picked);
}

async function showFolderChooser(problem: string | null): Promise<void> {
  const recent: string[] = [];
  for (const f of useSettings.getState().settings.recentFolders) if (await isDirectory(f)) recent.push(f);
  ui().set({ phase: 'folder', folderProblem: problem, recentFolders: recent });
}

async function retry(): Promise<void> {
  if (workspace().folders.length) await provision(ui().folder);
  else await showFolderChooser(null);
}

// ---- updates while running (roadmap 0.3 milestone 5) ----------------------------------------

let lastUpdateCheck = Date.now();
/** The start-up check found an update but other windows were open: offer it at once. */
let startupDeferred = false;
let updateTimer: ReturnType<typeof setInterval> | null = null;


async function checkWhileRunning(reason: 'timer' | 'focus', interval: number): Promise<void> {
  if (!checkDue({ now: Date.now(), lastCheck: lastUpdateCheck, reason, interval })) return;
  lastUpdateCheck = Date.now();
  try {
    const r = await planNow();
    if (!r) return;
    const offer = runningOffer(r.plan);
    const before = useUpdate.getState().offer;
    useUpdate.setState({ offer: offer.kind === 'offer' ? { ...offer, manifest: r.manifest, plan: r.plan } : null });
    if (offer.kind === 'offer' && before?.to !== offer.to) await log(`update: ${offer.to} available while running (${reason}${offer.blockedByWindows ? ', other windows open' : ''})`);
  } catch (e) {
    await log(`update check while running failed: ${errText(e)}`);
  }
}

/** Starts the 6-hourly and on-focus checks once the window runs. DAD_UPDATE_CHECK_MS shortens the interval (checks). */
async function startUpdateChecks(): Promise<void> {
  if (updateTimer || (await getEnv('DAD_NO_UPDATE')) === '1') return;
  const custom = Number(await getEnv('DAD_UPDATE_CHECK_MS'));
  const interval = Number.isFinite(custom) && custom > 0 ? custom : CHECK_EVERY_MS;
  updateTimer = setInterval(() => void checkWhileRunning('timer', interval), Math.min(interval, 60_000));
  window.addEventListener('focus', () => void checkWhileRunning('focus', interval));
  if (startupDeferred) void checkWhileRunning('timer', 0);
}

/** The "Update" button: applies the update now unless a turn runs or other windows are open. */
async function applyUpdateNow(): Promise<void> {
  const offer = useUpdate.getState().offer;
  if (!offer || useUpdate.getState().busy) return;
  if (anyTurnRunning()) {
    useToasts.getState().push({ level: 'warning', title: 'A turn is running', body: 'Update when it has finished, or stop it first.' });
    return;
  }
  const others = await countOtherWindows();
  const plan = planUpdate({ current: window.NL_APPVERSION, hostVersion: window.NL_VERSION, manifest: offer.manifest, attempted: null, otherWindows: others });
  if (plan.kind === 'deferred') {
    useUpdate.setState({ offer: { ...offer, blockedByWindows: true } });
    await confirmAction({
      title: `Close the other DAD windows first`,
      body: `${others} other DAD window${others === 1 ? ' is' : 's are'} open. Updating replaces files they use. Close ${others === 1 ? 'it' : 'them'}, then click Update again — or simply close this window last: DAD updates when its last window closes.`,
      confirmLabel: 'OK',
    });
    return;
  }
  useUpdate.setState({ busy: true });
  try {
    await log(`update: applying ${offer.to} from the Update button`);
    await stopAll();
    const done = await applyPlanned(offer.manifest, plan, ui().folder, true);
    if (plan.kind === 'installer' && done) setTimeout(() => void exitApp(), 500);
  } catch (e) {
    await log(`update: failed ${errText(e)}`);
    useToasts.getState().push({ level: 'error', title: 'Update failed', body: errText(e) });
    useUpdate.setState({ busy: false });
    await Promise.all([...runtimes.keys()].map((f) => ensureStarted(f)));
  }
}

/** On closing the last window: apply a pending update without relaunching. */
async function applyOnClose(): Promise<void> {
  const offer = useUpdate.getState().offer;
  if (!offer) return;
  try {
    const plan = planUpdate({ current: window.NL_APPVERSION, hostVersion: window.NL_VERSION, manifest: offer.manifest, attempted: null, otherWindows: await countOtherWindows() });
    if (plan.kind === 'deferred') return;
    await log(`update: applying ${offer.to} while closing the last window`);
    await applyPlanned(offer.manifest, plan, null, false);
  } catch (e) {
    await log(`update on close failed: ${errText(e)}`);
  }
}

let closing = false;
/**
 * What closing the window does. Asks first while a turn is running. DAD_EXIT_AFTER_MS runs the same
 * function with force (checks must not wait for a click).
 */
async function closeWindow(force = false): Promise<void> {
  if (closing) return;
  closing = true;
  const running = anyTurnRunning();
  if (running && !force) {
    const ok = await confirmAction({
      title: 'Close DAD?',
      body: 'A turn is still running in this window. Closing stops it.',
      confirmLabel: 'Close',
      destructive: true,
    });
    if (!ok) {
      closing = false;
      return;
    }
  }
  if (running) await log('shutdown: closing with a running turn');
  await stopAll();
  for (const d of stagedDirs) await remove(d).catch(() => {});
  await applyOnClose();
  await log('shutdown: clean');
  await exitApp();
}

/**
 * Light/dark and the accent (milestone 22): painted now, on every settings change of this window,
 * on a system scheme change, and when another window writes settings.json (only these two fields
 * are taken from it; the rest of this window's settings stay as they are).
 */
async function watchAppearance(home: string): Promise<void> {
  const mq = window.matchMedia?.('(prefers-color-scheme: dark)');
  const paint = () => {
    const s = useSettings.getState().settings;
    applyAppearance(document.documentElement, s.theme, s.accent, !!mq?.matches);
  };
  paint();
  useSettings.subscribe(paint);
  mq?.addEventListener?.('change', paint);
  let timer: ReturnType<typeof setTimeout> | null = null;
  const reread = async () => {
    const s = parseSettings(await readText(settingsPath(home)).catch(() => null));
    const cur = useSettings.getState().settings;
    if (s.theme !== cur.theme || s.accent !== cur.accent) {
      useSettings.setState({ settings: { ...cur, theme: s.theme, accent: s.accent } });
      await log(`appearance: ${s.theme}, ${s.accent} (changed in another window)`);
    }
  };
  await watchFolder(home, (name) => {
    if (name !== 'settings.json') return;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => void reread(), 150);
  }).catch((e) => log(`appearance: no settings watch (${errText(e)})`));
}

async function main(): Promise<void> {
  init();
  if (window.matchMedia?.('(prefers-color-scheme: dark)').matches) document.documentElement.classList.add('dark');
  onWindowClose(() => void closeWindow());
  await rotateLog();
  const exitAfter = Number(await getEnv('DAD_EXIT_AFTER_MS'));
  if (Number.isFinite(exitAfter) && exitAfter > 0) setTimeout(() => void closeWindow(true), exitAfter);
  if ((await getEnv('DAD_PERF')) === '1') startPerfProbe((line) => void log(line));

  const setupProps = {
    onReloadAgents: () => { const f = useRuntime.getState().folder; if (f) void reloadAgents(f); },
    onApplyUpdate: () => void applyUpdateNow(),
    onOpenSetup: () => void openSetup(),
    onCloseSetup: () => ui().set({ setupOpen: false }),
    onSaveProviders: saveProviders,
    onSaveSearchUrl: setSearchUrl,
    onSaveAppearance: async (patch: { theme?: 'system' | 'light' | 'dark'; accent?: Accent }) => {
      await useSettings.getState().update(patch);
      await log(`appearance: ${JSON.stringify(patch)}`);
    },
  };
  function Root() {
    const phase = useStartup((s) => s.phase);
    return (
      <>
        {phase === 'running' ? (
          <ChatScreen {...setupProps} />
        ) : (
          <StartupScreen
            version={window.NL_APPVERSION}
            onRetry={() => void retry()}
            onOpenFolder={() => void openFolder()}
            onOpenRecent={(f) => void chooseFolder(f)}
            {...setupProps}
          />
        )}
        <Toaster />
        <ConfirmHost />
        <DiagnosticsDialog />
        <FilesDialog />
      </>
    );
  }
  const reloadWindow = async () => {
    // The helper would outlive a page reload (its lifelines are the host process and stdin).
    await stopAll();
    await log('window: reloaded after an error');
    window.location.reload();
  };
  createRoot(document.getElementById('root')!).render(
    <AppErrorBoundary
      onCopyDiagnostics={async (error) => copyText(await diagnosticsFor(await collect(), `Error:\n${error}`))}
      onReload={() => void reloadWindow()}
      onError={(e) => void log(`window: render error ${e.message}`)}
    >
      <Root />
    </AppErrorBoundary>,
  );

  const { folder, problem } = await checkFolder(await resolveTargetPath());
  await log(`started (path=${folder ?? '-'}, cwd=${window.NL_CWD})${problem ? ` ${problem}` : ''}`);
  await ensureWindowsLauncher();

  // 1. Update check
  ui().set({ phase: 'update', step: 'Checking for updates…' });
  const status = await checkAndUpdate(folder);
  ui().set({ updateText: describe(status) });
  await log(`update: ${describe(status)}`);
  if (status.kind === 'restarting' || status.kind === 'installer-started') return;
  startupDeferred = status.kind === 'deferred';

  await useSettings.getState().load(await dadHome());
  await watchAppearance(await dadHome());

  // 2. Folders: `dad <folder>` adds that folder to the window's list (on the first start of 0.4
  // the list is that folder only) and focuses it.
  if (folder) await saveWorkspace((w) => workspaceWith(w, folder), folder);
  if (!workspace().folders.length) {
    await showFolderChooser(problem);
    return;
  }
  if (problem) useToasts.getState().push({ level: 'warning', title: 'Folder not opened', body: problem });
  // 3–6
  await provision(folder);
}

main().catch(async (e) => {
  await log(`startup: error ${errText(e)}`);
  ui().set({ phase: 'error', error: errText(e) });
});
