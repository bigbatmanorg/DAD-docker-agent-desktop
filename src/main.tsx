// Start-up sequence (architecture section 6) and the window's lifecycle.
import { filesystem, init } from '@neutralinojs/lib';
import { createRoot } from 'react-dom/client';
import { log, rotateLog } from './log.ts';
import { onWindowClose, exitApp } from './platform/app.ts';
import { pickFolder } from './platform/dialogs.ts';
import { getEnv } from './platform/env.ts';
import { isDirectory } from './platform/fs.ts';
import { canonicalFolder, dadHome, join, projectKey } from './platform/paths.ts';
import { errText, resolveBridge } from './provision/bridge.ts';
import { resolveRuntime } from './provision/runtime.ts';
import { writeEngineConfig } from './runtime/engine-config.ts';
import { stageAgents } from './runtime/staging.ts';
import { savedKeyNames, saveKey } from './runtime/secrets.ts';
import { Supervisor } from './runtime/supervisor.ts';
import { addRecentFolder, useSettings, type Provider } from './stores/settings.ts';
import { useStartup } from './stores/startup.ts';
import { useConversations } from './stores/conversations.ts';
import { useRuntime } from './stores/runtime.ts';
import { ChatScreen } from './ui/chat/ChatScreen.tsx';
import { StartupScreen } from './ui/StartupScreen.tsx';
import { ConfirmHost } from './ui/kit/confirm.tsx';
import { Toaster } from './ui/Toaster.tsx';
import { checkAndUpdate, ensureWindowsLauncher, type UpdateStatus } from './updater.ts';

const ui = () => useStartup.getState();

/** First positional CLI argument (`dad <folder>`), resolved against the caller's cwd. */
async function resolveTargetPath(): Promise<string | null> {
  const arg = window.NL_ARGS.slice(1).find((a) => !a.startsWith('--'));
  if (!arg) return null;
  const isAbs = /^([a-zA-Z]:[\\/]|[\\/])/.test(arg);
  const joined = isAbs ? arg : await filesystem.getJoinedPath(window.NL_CWD, arg);
  return filesystem.getNormalizedPath(joined);
}

/** A file means its parent folder; a missing path means "no folder" plus a message. */
async function checkFolder(path: string | null): Promise<{ folder: string | null; problem: string | null }> {
  if (!path) return { folder: null, problem: null };
  try {
    const st = await filesystem.getStats(path);
    const dir = st.isDirectory ? path : (await filesystem.getPathParts(path)).parentPath;
    return { folder: canonicalFolder(dir), problem: null };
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

async function failed(e: unknown): Promise<void> {
  const message = errText(e);
  await log(`startup: failed ${message}`);
  ui().set({ phase: 'error', error: message, progress: null });
}

/** Steps 3–5 for a known folder; continues with launch() once a provider is set. */
async function startRuntime(folder: string): Promise<void> {
  if (busy) return;
  busy = true;
  try {
    ui().set({ phase: 'provision', step: 'Checking the helper…', progress: null, error: null, folder });
    const home = useSettings.getState().home!;
    const settings = await useSettings.getState().update({
      recentFolders: addRecentFolder(useSettings.getState().settings.recentFolders, folder),
    });
    const bridge = await resolveBridge(home, (step) => ui().set({ step }));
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
  await launch();
}

/** Step 6: stage agents, write the engine config, start the helper, list agents. */
async function launch(): Promise<void> {
  const folder = ui().folder;
  if (busy || !provisioned || !folder) return;
  busy = true;
  try {
    const { home, bridge, runtime, tag } = provisioned;
    ui().set({ phase: 'starting', step: 'Starting the runtime…', progress: null, setupOpen: false });
    const projectDir = join(home, 'projects', await projectKey(folder));
    const staged = await stageAgents(join(projectDir, 'agents'), join(home, 'agents'), join(folder, '.dad', 'agents'));
    const { env, envFile } = await writeEngineConfig(home, useSettings.getState().settings.provider);
    await supervisor?.stop();
    supervisor = new Supervisor({
      bridge, runtime, home, projectDir, folder, env, envFile,
      onChange: (sv) => useRuntime.getState().setState(sv.state),
    });
    await supervisor.start();
    await log(`runtime: running tag=${tag}`);
    const listed = await listAgents(supervisor);
    await log(`agents: ${listed.map((a) => a.name).join(',')}`);
    const source = new Map(staged.map((a) => [a.name, a.source]));
    const agents = listed.map((a) => ({ ...a, source: source.get(a.name) ?? 'built-in' }));
    useConversations.getState().reset();
    useRuntime.getState().connect(supervisor.endpoint!, agents, folder, projectDir);
    await useConversations.getState().refreshSessions();
    ui().set({ phase: 'running', tag, agents });
  } catch (e) {
    await failed(e);
  } finally {
    busy = false;
  }
}

async function saveProvider(provider: Provider, key: { name: string; value: string } | null): Promise<void> {
  if (!provisioned) throw new Error('The helper is not ready yet.');
  if (key) await saveKey(provisioned.bridge, provisioned.home, key.name, key.value);
  await useSettings.getState().update({ provider });
  await log(`provider: saved kind=${provider.kind}${key ? ` key=${key.name}` : ''}`);
  ui().set({ savedKeys: await savedKeyNames(provisioned.home) });
  await launch();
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

let closing = false;
/** What closing the window does. DAD_EXIT_AFTER_MS runs the same function. */
async function closeWindow(): Promise<void> {
  if (closing) return;
  closing = true;
  try {
    await supervisor?.stop();
  } catch (e) {
    await log(`shutdown: stopping the helper failed: ${errText(e)}`);
  }
  await log('shutdown: clean');
  await exitApp();
}

async function main(): Promise<void> {
  init();
  if (window.matchMedia?.('(prefers-color-scheme: dark)').matches) document.documentElement.classList.add('dark');
  onWindowClose(() => void closeWindow());
  await rotateLog();
  const exitAfter = Number(await getEnv('DAD_EXIT_AFTER_MS'));
  if (Number.isFinite(exitAfter) && exitAfter > 0) setTimeout(() => void closeWindow(), exitAfter);

  const setupProps = {
    onReloadAgents: () => void launch(),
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
  createRoot(document.getElementById('root')!).render(<Root />);

  const { folder, problem } = await checkFolder(await resolveTargetPath());
  await log(`started (path=${folder ?? '-'}, cwd=${window.NL_CWD})${problem ? ` ${problem}` : ''}`);
  await ensureWindowsLauncher();

  // 1. Update check
  ui().set({ phase: 'update', step: 'Checking for updates…' });
  const status = await checkAndUpdate(folder);
  ui().set({ updateText: describe(status) });
  await log(`update: ${describe(status)}`);
  if (status.kind === 'restarting' || status.kind === 'installer-started') return;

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
