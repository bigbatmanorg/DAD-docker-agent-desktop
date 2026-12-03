// Downloads with the system curl (as the updater does). The URL travels in curl's config on stdin,
// never on the command line; only the quoted destination path does.
import { os } from '@neutralinojs/lib';
import { isWindows } from './paths.ts';
import { quotePath } from './shell.ts';

function curlConfigString(s: string): string {
  return `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

export async function downloadFile(url: string, dest: string): Promise<void> {
  if (/[\r\n]/.test(url)) throw new Error('invalid URL');
  const curl = isWindows() ? 'curl.exe' : 'curl';
  const r = await os.execCommand(`${curl} -q -fsSL --retry 2 --connect-timeout 15 -K - -o ${quotePath(dest)}`, {
    stdIn: `url = ${curlConfigString(url)}\n`,
  });
  if (r.exitCode !== 0) throw new Error(`download of ${url} failed (curl exit ${r.exitCode}): ${r.stdErr.trim()}`);
}
