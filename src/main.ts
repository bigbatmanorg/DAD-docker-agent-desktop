import { app, events, filesystem, init } from '@neutralinojs/lib';
import { log } from './log';
import { checkAndUpdate, type UpdateStatus } from './updater';

/** First positional CLI argument (`dad <folder>`), resolved against the caller's cwd. */
async function resolveTargetPath(): Promise<string | null> {
  const arg = window.NL_ARGS.slice(1).find((a) => !a.startsWith('--'));
  if (!arg) return null;
  const isAbsolute = /^([a-zA-Z]:[\\/]|[\\/])/.test(arg);
  const joined = isAbsolute ? arg : await filesystem.getJoinedPath(window.NL_CWD, arg);
  return filesystem.getNormalizedPath(joined);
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

async function main(): Promise<void> {
  init();
  events.on('windowClose', () => app.exit());

  setText('version', `v${window.NL_APPVERSION}`);
  setText('runtime', `Neutralino ${window.NL_VERSION} · ${window.NL_OS} ${window.NL_ARCH}`);

  const target = await resolveTargetPath();
  setText('target', target ?? 'No folder given. Usage: dad <folder>');
  await log(`started (path=${target ?? '-'}, cwd=${window.NL_CWD})`);

  setText('update', 'Checking for updates...');
  const status = await checkAndUpdate(target);
  setText('update', describe(status));
  await log(`update: ${describe(status)}`);
}

main().catch((e) => {
  setText('update', `Startup error: ${String(e)}`);
});
