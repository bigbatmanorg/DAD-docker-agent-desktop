// Start-up sequence (architecture section 6) and the window's lifecycle.
import { filesystem, init } from '@neutralinojs/lib';
import { createRoot } from 'react-dom/client';
import { log, rotateLog } from './log.ts';
import { onWindowClose, exitApp } from './platform/app.ts';
import { pickFolder } from './platform/dialogs.ts';
import { isDirectory, list, remove } from './platform/fs.ts';
import { canonicalFolder, dadHome, isAbsolute, join, projectKey } from './platform/paths.ts';
import { errText, pruneOldHelpers, resolveBridge } from './provision/bridge.ts';
import { resolveRuntime } from './provision/runtime.ts';
import { writeEngineConfig } from './runtime/engine-config.ts';
import { layerAgentNames, stageAgents, stagedAgentsDir, stagedFoldersToRemove } from './runtime/staging.ts';
import { runningPids } from './platform/proc.ts';
import { getEnv, hostPid } from './platform/env.ts';
import { runtimeLogTail, stripAnsi } from './runtime/diagnostics.ts';
import { savedKeyNames, saveKey } from './runtime/secrets.ts';
import { Supervisor } from './runtime/supervisor.ts';
import { addRecentFolder, useSettings, type Provider } from './stores/settings.ts';
import { useStartup } from './stores/startup.ts';
import { anyTurnRunning, useConversations } from './stores/conversations.ts';
import { guardedRestart } from './runtime/restart.ts';
import { AppErrorBoundary } from './ui/ErrorBoundary.tsx';
import { collect, diagnosticsFor } from './ui/AboutDialog.tsx';
import { copyText } from './platform/clipboard.ts';
import { useRuntime } from './stores/runtime.ts';
import { ChatScreen } from './ui/chat/ChatScreen.tsx';
import { StartupScreen } from './ui/StartupScreen.tsx';
import { confirmAction, ConfirmHost } from './ui/kit/confirm.tsx';
import { loadFolderDefault, loadProjectAgents, saveProjectAgents } from './runtime/agent-ops.ts';
import { projectAgentsStep } from './runtime/agent-files.ts';
import { useAgents, type AgentControl } from './stores/agents.ts';
import { Toaster } from './ui/Toaster.tsx';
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

let supervisor: Supervisor | null = null;
let busy = false;
/** Set once the helper and runtime are provisioned for this window. */
let provisioned: { home: string; bridge: string; runtime: string; tag: string } | null = null;

async function listAgents(s: Supervisor): Promise<{ name: string; description: string }[]> {
  const ep = s.endpoint!;
  const r = await fetch(`${ep.baseUrl}/api/agents`, { headers: { Authorization: `Bearer ${ep.token}` } });
  if (!r.ok) throw new Error(`GET /api/agents: HTTP ${r.status}`);
  const list = (await r.json()) as { name: string; description?: string }[];
  return list.map((a) => ({ name: a.name, description: a.description ?? '' }));
}

async function failed(e: unknown, projectDir?: string): Promise<void> {
  let message = errText(e);
  await log(`startup: failed ${message.split('\n')[0]}`);
  if (projectDir) {
    const tail = await runtimeLogTail(projectDir);
    if (tail) message += `\n\nLast lines of runtime.log:\n${tail}`;
  }
  ui().set({ phase: 'error', error: message, progress: null });
}

/** Staged agents that docker-agent did not load: ask it why (GET /api/agents/<name>). */
async function checkAgents(s: Supervisor, staged: { name: string; path: string; source: string }[], listed: { name: string }[]): Promise<void> {
  const missing = staged.filter((a) => !listed.some((l) => l.name === a.name));
  if (!missing.length) return;
  const ep = s.endpoint!;
  const problems: string[] = [];
  for (const a of missing) {
    let why = 'docker-agent did not load it.';
    try {
      const r = await fetch(`${ep.baseUrl}/api/agents/${encodeURIComponent(a.name)}`, { headers: { Authorization: `Bearer ${ep.token}` } });
      const body = (await r.json().catch(() => null)) as { message?: string } | null;
      if (body?.message) why = stripAnsi(body.message);
    } catch {
      // keep the generic text
    }
    problems.push(`The agent file ${a.source === 'built-in' ? `${a.name}.yaml (built-in)` : a.path} is invalid:\n${why}`);
  }
  throw new Error(problems.join('\n\n'));
}

/** Steps 3–5 for a known folder; continues with launch() once a provider is set. */
async function startRuntime(folder: string): Promise<void> {
  if (busy) return;
  busy = true;
  try {
    ui().set({ phase: 'provision', step: 'Checking the helper…', progress: null, error: null, folder });
    const home = useSettings.getState().home!;
    // Recording the folder is not essential: another window may be writing settings.json.
    const settings = await useSettings
      .getState()
      .update({ recentFolders: addRecentFolder(useSettings.getState().settings.recentFolders, folder) })
      .catch(async (e) => {
        await log(`settings: could not record the recent folder: ${errText(e)}`);
        return useSettings.getState().settings;
      });
    const bridge = await resolveBridge(home, (step) => ui().set({ step }));
    void pruneOldHelpers(home, bridge, log);
    ui().set({ step: 'Checking docker-agent…' });
    const runtime = await resolveRuntime(home, bridge, (received, total) =>
      ui().set({ step: 'Downloading docker-agent…', progress: { received, total } }),
    );
    provisioned = { home, bridge, runtime: runtime.path, tag: runtime.tag };
    if (!settings.provider) {
      ui().set({ phase: 'provider', progress: null, savedKeys: await savedKeyNames(home) });
      await log('provider: setup needed');
      return;
    }
  } catch (e) {
    await failed(e);
    return;
  } finally {
    busy = false;
  }
  // An agent file docker-agent rejects does not keep the window on the error screen: the runtime
  // starts with the other agents and the Agents screen can fix the file (review U3).
  const problems = await launch({ tolerateAgentErrors: true });
  if (problems && problems !== 'busy' && ui().phase === 'running') useToasts.getState().push({ level: 'warning', title: 'Some agent files were not loaded', body: problems.slice(0, 400) });
}

/**
 * Step 6: stage agents, write the engine config, start the helper, list agents. With
 * tolerateAgentErrors (Agents screen) an agent file docker-agent rejects does not stop the start:
 * the runtime runs with the other agents and the problems are returned.
 */
async function launch(opts: { tolerateAgentErrors?: boolean; keepScreen?: boolean } = {}): Promise<string | null | 'busy'> {
  const folder = ui().folder;
  if (busy || !provisioned || !folder) return 'busy';
  let problems: string | null = null;
  busy = true;
  let projectDir: string | undefined;
  let agentCheck = false;
  const reopen = useConversations.getState().selected;
  try {
    const { home, bridge, runtime, tag } = provisioned;
    // A restart while the chat screen shows keeps it (and an open editor) in place.
    if (!opts.keepScreen) ui().set({ phase: 'starting', step: 'Starting the runtime…', progress: null, setupOpen: false });
    projectDir = join(home, 'projects', await projectKey(folder));
    const folderAgents = join(folder, '.dad', 'agents');
    const useFolderAgents = await folderAgentsAllowed(projectDir, folderAgents);
    if (!pruned.has(projectDir)) {
      pruned.add(projectDir);
      await pruneStagedFolders(projectDir);
    }
    const stageDir = stagedAgentsDir(projectDir, hostPid());
    stagedDirs.add(stageDir);
    const staged = await stageAgents(stageDir, join(home, 'agents'), useFolderAgents ? folderAgents : null);
    const { env, envFile } = await writeEngineConfig(home, useSettings.getState().settings.provider);
    await supervisor?.stop();
    supervisor = new Supervisor({
      bridge, runtime, home, projectDir, folder, env, envFile, agentsDir: stageDir,
      onChange: (sv) => useRuntime.getState().setState(sv.state, sv.error),
    });
    await supervisor.start();
    await log(`runtime: running tag=${tag}`);
    const listed = await listAgents(supervisor);
    await log(`agents: ${listed.map((a) => a.name).join(',')}`);
    agentCheck = true;
    try {
      await checkAgents(supervisor, staged, listed);
    } catch (e) {
      if (!opts.tolerateAgentErrors) throw e;
      problems = errText(e);
      await log(`agents: rejected ${staged.filter((a) => !listed.some((l) => l.name === a.name)).map((a) => a.name).join(',')}`);
    }
    agentCheck = false;
    const byName = new Map(staged.map((a) => [a.name, a]));
    const agents = listed.map((a) => ({ ...a, source: byName.get(a.name)?.source ?? 'built-in', path: byName.get(a.name)?.path ?? `/agents/${a.name}.yaml` }));
    useAgents.setState({ folderDefault: await loadFolderDefault(projectDir), control: agentControl(projectDir) });
    useConversations.getState().reset();
    useRuntime.getState().connect(supervisor.endpoint!, agents, folder, projectDir);
    await useConversations.getState().refreshSessions();
    void useConversations.getState().refreshChanges();
    // After a restart the open chat comes back with its history reloaded from the runtime.
    if (reopen && useConversations.getState().sessions.some((x) => x.id === reopen)) useConversations.getState().select(reopen);
    ui().set({ phase: 'running', tag, agents });
    void startUpdateChecks();
    return problems;
  } catch (e) {
    await supervisor?.stop().catch(() => {});
    // The runtime.log tail helps when the runtime failed, not when an agent file is invalid.
    await failed(e, agentCheck ? undefined : projectDir);
    return errText(e);
  } finally {
    busy = false;
  }
}

/** projects/<key> folders already cleaned up in this window, and the staged folders it made. */
const pruned = new Set<string>();
const stagedDirs = new Set<string>();

/** Removes staged agent folders of windows that no longer run (review B6, B10). */
async function pruneStagedFolders(projectDir: string): Promise<void> {
  try {
    if (!(await isDirectory(projectDir))) return; // first start in this folder: nothing to clean
    const names = (await list(projectDir)).map((e) => e.name);
    if (!names.some((n) => n === 'agents' || n.startsWith('agents.') || n.startsWith('agents-'))) return;
    const running = await runningPids();
    if (!running) return;
    for (const n of stagedFoldersToRemove(names, hostPid(), running)) {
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
async function folderAgentsAllowed(projectDir: string, folderAgents: string): Promise<boolean> {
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
  useAgents.setState({ projectAgents: { names, choice } });
  return step === 'use' || (step === 'ask' && choice === 'allow');
}

/** What the Agents screen may do with the runtime of this window. */
function agentControl(projectDir: string): AgentControl {
  const p = provisioned!;
  return {
    home: p.home, folder: ui().folder!, projectDir, bridge: p.bridge, runtime: p.runtime,
    restart: (reason) => restartRuntime(reason),
  };
}

const askRestart = (reason: string) => () =>
  confirmAction({
    title: 'Restart the runtime?',
    body: `${reason} A turn is still running in this window; restarting stops it.`,
    confirmLabel: 'Restart',
    destructive: true,
  });

/**
 * The one way to restart the runtime of this window (review U3). Asks while a turn runs; an
 * agent file docker-agent rejects does not stop the start (its text is returned).
 */
async function restartRuntime(reason: string, before?: () => Promise<void>): Promise<string | null | 'cancelled' | 'busy'> {
  return guardedRestart({
    running: anyTurnRunning,
    ask: askRestart(reason),
    restart: async () => {
      await before?.();
      await log(`runtime: restarting (${reason})`);
      return launch({ tolerateAgentErrors: true, keepScreen: ui().phase === 'running' });
    },
  });
}

/** Reload agents and the Restart button: problems with agent files are shown, not fatal. */
async function reloadAgents(): Promise<void> {
  const r = await restartRuntime('Reload agents.');
  if (r === 'cancelled') return;
  if (r === 'busy') {
    useToasts.getState().push({ level: 'info', title: 'The runtime is starting', body: 'Try again in a moment.' });
    return;
  }
  if (r && ui().phase === 'running') useToasts.getState().push({ level: 'warning', title: 'Some agent files were not loaded', body: r.slice(0, 400) });
}

async function saveProvider(provider: Provider, key: { name: string; value: string } | null): Promise<void> {
  if (!provisioned) throw new Error('The helper is not ready yet.');
  const p = provisioned;
  const r = await restartRuntime('Saving the provider restarts the runtime.', async () => {
    if (key) await saveKey(p.bridge, p.home, key.name, key.value);
    await useSettings.getState().update({ provider });
    await log(`provider: saved kind=${provider.kind}${key ? ` key=${key.name}` : ''}`);
    ui().set({ savedKeys: await savedKeyNames(p.home) });
  });
  if (r === 'cancelled') throw new Error('Not saved: a turn is still running. Save again when it has finished, or stop it first.');
  if (r === 'busy') throw new Error('The runtime is starting; save again in a moment.');
  if (r && ui().phase === 'running') useToasts.getState().push({ level: 'warning', title: 'Some agent files were not loaded', body: r.slice(0, 400) });
}

async function openSetup(): Promise<void> {
  if (!provisioned) return;
  ui().set({ setupOpen: true, savedKeys: await savedKeyNames(provisioned.home) });
}

async function chooseFolder(picked: string): Promise<void> {
  const { folder, problem } = await checkFolder(picked);
  if (!folder) {
    ui().set({ folderProblem: problem });
    return;
  }
  await log(`folder: ${folder}`);
  await startRuntime(folder);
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
  const folder = ui().folder;
  if (folder) await startRuntime(folder);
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
    await supervisor?.stop();
    const done = await applyPlanned(offer.manifest, plan, ui().folder, true);
    if (plan.kind === 'installer' && done) setTimeout(() => void exitApp(), 500);
  } catch (e) {
    await log(`update: failed ${errText(e)}`);
    useToasts.getState().push({ level: 'error', title: 'Update failed', body: errText(e) });
    useUpdate.setState({ busy: false });
    await launch({ tolerateAgentErrors: true });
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
  try {
    await supervisor?.stop();
  } catch (e) {
    await log(`shutdown: stopping the helper failed: ${errText(e)}`);
  }
  for (const d of stagedDirs) await remove(d).catch(() => {});
  await applyOnClose();
  await log('shutdown: clean');
  await exitApp();
}

async function main(): Promise<void> {
  init();
  if (window.matchMedia?.('(prefers-color-scheme: dark)').matches) document.documentElement.classList.add('dark');
  onWindowClose(() => void closeWindow());
  await rotateLog();
  const exitAfter = Number(await getEnv('DAD_EXIT_AFTER_MS'));
  if (Number.isFinite(exitAfter) && exitAfter > 0) setTimeout(() => void closeWindow(true), exitAfter);

  const setupProps = {
    onReloadAgents: () => void reloadAgents(),
    onApplyUpdate: () => void applyUpdateNow(),
    onOpenSetup: () => void openSetup(),
    onCloseSetup: () => ui().set({ setupOpen: false }),
    onSaveProvider: saveProvider,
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
      </>
    );
  }
  const reloadWindow = async () => {
    // The helper would outlive a page reload (its lifelines are the host process and stdin).
    await supervisor?.stop().catch(() => {});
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

  // 2. Folder
  if (!folder) {
    await showFolderChooser(problem);
    return;
  }
  // 3–6
  await startRuntime(folder);
}

main().catch(async (e) => {
  await log(`startup: error ${errText(e)}`);
  ui().set({ phase: 'error', error: errText(e) });
});
