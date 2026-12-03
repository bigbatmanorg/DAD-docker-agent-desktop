// API keys live only in DAD_HOME/.env (mode 0600), written by `dad-bridge write-private`. The key
// travels on the helper's stdin, never on a command line, and is never logged.
import { exists, readText } from '../platform/fs.ts';
import { join } from '../platform/paths.ts';
import { spawnHelper } from '../platform/proc.ts';
import { quotePath } from '../platform/shell.ts';

const LINE = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/;

/** Replaces the line for `name` (or appends one); every other line is kept as it is. */
export function setEnvLine(text: string, name: string, value: string): string {
  const lines = text === '' ? [] : text.replace(/\r\n/g, '\n').replace(/\n$/, '').split('\n');
  let found = false;
  const out: string[] = [];
  for (const l of lines) {
    if (LINE.exec(l)?.[1] === name) {
      if (!found) out.push(`${name}=${value}`);
      found = true;
    } else out.push(l);
  }
  if (!found) out.push(`${name}=${value}`);
  return out.join('\n') + '\n';
}

/** Names of the variables set in .env text (values are not returned). */
export function envNames(text: string): Set<string> {
  const names = new Set<string>();
  for (const l of text.split(/\r?\n/)) {
    const m = LINE.exec(l);
    if (m && l.slice(l.indexOf('=') + 1).trim() !== '') names.add(m[1]!);
  }
  return names;
}

export const envPath = (home: string) => join(home, '.env');

export async function savedKeyNames(home: string): Promise<Set<string>> {
  const p = envPath(home);
  return (await exists(p)) ? envNames(await readText(p)) : new Set();
}

/** Writes `name=value` into DAD_HOME/.env through the helper. */
export async function saveKey(bridge: string, home: string, name: string, value: string): Promise<void> {
  const p = envPath(home);
  const current = (await exists(p)) ? await readText(p) : '';
  const proc = await spawnHelper(bridge, ['write-private', '--out', quotePath(p)]);
  let error: string | null = null;
  let done = false;
  proc.onLine((line) => {
    try {
      const ev = JSON.parse(line) as { event?: string; message?: string };
      if (ev.event === 'done') done = true;
      if (ev.event === 'error') error = ev.message ?? 'error';
    } catch {
      // ignore
    }
  });
  const content = setEnvLine(current, name, value);
  // writeLine adds the final newline itself.
  await proc.writeLine(content.replace(/\n$/, ''));
  await proc.closeStdin();
  const code = await proc.exited;
  if (!done || code !== 0) throw new Error(`Saving the key failed: ${error ?? `helper exited with ${code}`}`);
}
