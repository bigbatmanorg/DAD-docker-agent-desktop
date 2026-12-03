import { app, events, filesystem, init, os } from '@neutralinojs/lib';
import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { log, rotateLog } from './log.ts';
import { checkAndUpdate, ensureWindowsLauncher, type UpdateStatus } from './updater.ts';

/** First positional CLI argument (`dad <folder>`), resolved against the caller's cwd. */
async function resolveTargetPath(): Promise<string | null> {
  const arg = window.NL_ARGS.slice(1).find((a) => !a.startsWith('--'));
  if (!arg) return null;
  const isAbsolute = /^([a-zA-Z]:[\\/]|[\\/])/.test(arg);
  const joined = isAbsolute ? arg : await filesystem.getJoinedPath(window.NL_CWD, arg);
  return filesystem.getNormalizedPath(joined);
}

/** A file argument means its parent folder; a missing path means "no folder". */
async function checkFolder(path: string | null): Promise<{ folder: string | null; problem: string | null }> {
  if (!path) return { folder: null, problem: null };
  try {
    const st = await filesystem.getStats(path);
    if (st.isDirectory) return { folder: path, problem: null };
    return { folder: (await filesystem.getPathParts(path)).parentPath, problem: null };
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

let closing = false;
/** What closing the window does. DAD_EXIT_AFTER_MS runs the same function. */
async function onWindowClose(): Promise<void> {
  if (closing) return;
  closing = true;
  await log('shutdown: clean');
  await app.exit();
}

function App() {
  const [folder, setFolder] = useState('...');
  const [update, setUpdate] = useState('Checking for updates...');
  useEffect(() => {
    void (async () => {
      const { folder: target, problem } = await checkFolder(await resolveTargetPath());
      setFolder(problem ?? target ?? 'No folder given. Usage: dad <folder>');
      await log(`started (path=${target ?? '-'}, cwd=${window.NL_CWD})${problem ? ` ${problem}` : ''}`);
      await ensureWindowsLauncher();
      const status = await checkAndUpdate(target);
      setUpdate(describe(status));
      await log(`update: ${describe(status)}`);
    })().catch((e) => setUpdate(`Startup error: ${String(e)}`));
  }, []);
  return (
    <main className="mx-auto flex h-full max-w-xl flex-col justify-center gap-4 p-8">
      <h1 className="text-2xl font-semibold">
        DAD <span className="text-sm font-normal text-muted-foreground">v{window.NL_APPVERSION}</span>
      </h1>
      <section>
        <div className="text-xs uppercase tracking-wide text-muted-foreground">Folder</div>
        <code className="break-all">{folder}</code>
      </section>
      <section>
        <div className="text-xs uppercase tracking-wide text-muted-foreground">Updates</div>
        <span>{update}</span>
      </section>
    </main>
  );
}

async function main(): Promise<void> {
  init();
  if (window.matchMedia?.('(prefers-color-scheme: dark)').matches) document.documentElement.classList.add('dark');
  events.on('windowClose', () => void onWindowClose());
  await rotateLog();
  const exitAfter = Number(await os.getEnv('DAD_EXIT_AFTER_MS'));
  if (Number.isFinite(exitAfter) && exitAfter > 0) setTimeout(() => void onWindowClose(), exitAfter);
  createRoot(document.getElementById('root')!).render(<App />);
}

void main();
