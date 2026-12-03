import { app, events, os } from '@neutralinojs/lib';
import { exists } from './fs.ts';
import { basename, join } from './paths.ts';
import { quotePath } from './shell.ts';

export function exitApp(): Promise<void> {
  return app.exit();
}

/** Runs handler when the user closes the window (exitProcessOnClose is false). */
export function onWindowClose(handler: () => void): void {
  void events.on('windowClose', handler);
}

/**
 * Starts another DAD window on folder. The folder travels in the environment variable
 * DAD_OPEN_FOLDER (inherited by the new process), never on the command line; the command is this
 * executable plus its own `--` flags (both come from how DAD itself was started).
 */
export async function openNewWindow(folder: string): Promise<void> {
  const argv0 = window.NL_ARGS[0] ?? '';
  let exe = argv0;
  if (!/^([a-zA-Z]:[\\/]|[\\/])/.test(argv0)) {
    const candidate = join(window.NL_PATH, basename(argv0));
    if (await exists(candidate)) exe = candidate;
  }
  const flags = window.NL_ARGS.slice(1).filter((a) => a.startsWith('--'));
  const command = [exe, ...flags].map((a) => quotePath(a)).join(' ');
  await os.setEnv('DAD_OPEN_FOLDER', folder);
  try {
    await os.execCommand(command, { background: true, cwd: window.NL_PATH });
  } finally {
    await os.setEnv('DAD_OPEN_FOLDER', '');
  }
}
