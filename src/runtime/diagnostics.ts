// Text for start-up failures: the tail of runtime.log and docker-agent's load error of an agent.
import { exists, readText } from '../platform/fs.ts';
import { join } from '../platform/paths.ts';

/** Removes terminal colour codes from docker-agent messages. */
export function stripAnsi(s: string): string {
  // eslint-disable-next-line no-control-regex
  return s.replace(/\x1b\[[0-9;]*m/g, '');
}

/** The last n lines of a log text (trailing empty line ignored). */
export function lastLines(text: string, n: number): string {
  const lines = text.replace(/\r\n/g, '\n').replace(/\n+$/, '').split('\n');
  return lines.slice(-n).join('\n');
}

/** The last 20 lines of projects/<key>/runtime.log, or '' when there is none. */
export async function runtimeLogTail(projectDir: string, n = 20): Promise<string> {
  const p = join(projectDir, 'runtime.log');
  try {
    if (!(await exists(p))) return '';
    return stripAnsi(lastLines(await readText(p), n));
  } catch {
    return '';
  }
}
