import { app, events, filesystem, init, os } from '@neutralinojs/lib';
import { log, rotateLog } from './log';
import { checkAndUpdate, ensureWindowsLauncher, type UpdateStatus } from './updater';

/** First positional CLI argument (`dad <folder>`), resolved against the caller's cwd. */
async function resolveTargetPath(): Promise<string | null> {
  const arg = window.NL_ARGS.slice(1).find((a) => !a.startsWith('--'));
  if (!arg) return null;
  const isAbsolute = /^([a-zA-Z]:[\\/]|[\\/])/.test(arg);
  const joined = isAbsolute ? arg : await filesystem.getJoinedPath(window.NL_CWD, arg);
  return filesystem.getNormalizedPath(joined);
}

/**
 * A file argument means its parent folder; a missing path means "no folder".
 * Returns the folder and, when the argument was unusable, the text to show.
 */
async function checkFolder(path: string | null): Promise<{ folder: string | null; problem: string | null }> {
  if (!path) return { folder: null, problem: null };
  try {
    const st = await filesystem.getStats(path);
    if (st.isDirectory) return { folder: path, problem: null };
    return { folder: await filesystem.getPathParts(path).then((p) => p.parentPath), problem: null };
  } catch {
    return { folder: null, problem: `Folder not found: ${path}` };
  }
}

function setText(id: string, text: string): void {
  const el = document.getElementById(id);
  if (el) el.textContent = text;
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

async function main(): Promise<void> {
  init();
  events.on('windowClose', () => void onWindowClose());
  await rotateLog();

  const exitAfter = Number(await os.getEnv('DAD_EXIT_AFTER_MS'));
  if (Number.isFinite(exitAfter) && exitAfter > 0) setTimeout(() => void onWindowClose(), exitAfter);

  setText('version', `v${window.NL_APPVERSION}`);
  setText('runtime', `Neutralino ${window.NL_VERSION} · ${window.NL_OS} ${window.NL_ARCH}`);

  const { folder: target, problem } = await checkFolder(await resolveTargetPath());
  setText('target', problem ?? target ?? 'No folder given. Usage: dad <folder>');
  await log(`started (path=${target ?? '-'}, cwd=${window.NL_CWD})${problem ? ` ${problem}` : ''}`);

  await ensureWindowsLauncher();
  setText('update', 'Checking for updates...');
  const status = await checkAndUpdate(target);
  setText('update', describe(status));
  await log(`update: ${describe(status)}`);
}

main().catch((e) => {
  setText('update', `Startup error: ${String(e)}`);
});
