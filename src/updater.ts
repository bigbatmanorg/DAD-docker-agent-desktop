/**
 * Self-update based on GitHub Releases.
 *
 * Every release publishes an `update.json` manifest next to its assets. The app
 * reads `releases/latest/download/update.json` (a stable URL that GitHub
 * redirects to the newest release) and compares versions.
 *
 *  - Same Neutralino runtime as the running binary -> "resources update":
 *    download the new `resources.neu`, verify its SHA-256, swap it in place
 *    and restart. Takes a second, no installer involved.
 *  - Different Neutralino runtime -> "full update": run the platform installer
 *    (install.sh / install.ps1) of that release detached, and quit so it can
 *    replace the binary. The installer relaunches the app when done.
 *
 * Downloads use the system `curl` (shipped with Windows 10+/Server 2019+ and
 * virtually every Linux desktop) because GitHub release downloads do not send
 * CORS headers, so the webview's fetch() cannot read them.
 */
import { app, filesystem, os } from '@neutralinojs/lib';
import { UPDATE_MANIFEST_URL } from './config';
import { log } from './log';
import { compareVersions } from './semver';

export interface UpdateManifest {
  applicationId: string;
  version: string;
  neutralinoVersion: string;
  resourcesURL: string;
  resourcesSha256: string;
  installers: { linux: string; windows: string };
}

export type UpdateStatus =
  | { kind: 'disabled' }
  | { kind: 'up-to-date'; latest: string }
  | { kind: 'skipped'; reason: string }
  | { kind: 'restarting'; to: string }
  | { kind: 'installer-started'; to: string }
  | { kind: 'error'; message: string };

const isWindows = () => window.NL_OS === 'Windows';
const curl = () => (isWindows() ? 'curl.exe' : 'curl');
const q = (s: string) => `"${s.replace(/"/g, '\\"')}"`;

async function exec(command: string): Promise<string> {
  const r = await os.execCommand(command);
  if (r.exitCode !== 0) {
    throw new Error(`"${command}" exited with ${r.exitCode}: ${r.stdErr.trim()}`);
  }
  return r.stdOut;
}

async function download(url: string, dest: string): Promise<void> {
  await exec(`${curl()} -fsSL --retry 2 --connect-timeout 15 -o ${q(dest)} ${q(url)}`);
}

async function sha256Hex(path: string): Promise<string> {
  const data = await filesystem.readBinaryFile(path);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function exists(path: string): Promise<boolean> {
  try {
    await filesystem.getStats(path);
    return true;
  } catch {
    return false;
  }
}

export async function fetchManifest(url = UPDATE_MANIFEST_URL): Promise<UpdateManifest> {
  const text = await exec(`${curl()} -fsSL --retry 2 --connect-timeout 15 ${q(url)}`);
  const m = JSON.parse(text) as UpdateManifest;
  if (m.applicationId !== window.NL_APPID || !m.version || !m.resourcesURL) {
    throw new Error('Invalid update manifest or mismatching applicationId');
  }
  return m;
}

/** Remembers the last version we tried to install, so a broken release can't cause a restart loop. */
const stateFile = () => `${window.NL_PATH}/update-state.json`;

async function readAttempted(): Promise<string | null> {
  try {
    return JSON.parse(await filesystem.readFile(stateFile())).attempted ?? null;
  } catch {
    return null;
  }
}

async function writeAttempted(version: string): Promise<void> {
  await filesystem.writeFile(stateFile(), JSON.stringify({ attempted: version, at: new Date().toISOString() }));
}

async function applyResourcesUpdate(m: UpdateManifest): Promise<void> {
  const target = `${window.NL_PATH}/resources.neu`;
  const tmp = `${target}.download`;
  const bak = `${target}.bak`;

  await download(m.resourcesURL, tmp);
  const hash = await sha256Hex(tmp);
  if (hash !== m.resourcesSha256) {
    await filesystem.remove(tmp).catch(() => {});
    throw new Error(`Checksum mismatch for resources.neu (got ${hash})`);
  }

  if (await exists(bak)) await filesystem.remove(bak);
  await filesystem.move(target, bak);
  try {
    await filesystem.move(tmp, target);
  } catch (e) {
    await filesystem.move(bak, target); // roll back
    throw e;
  }
  await filesystem.remove(bak).catch(() => {});
}

async function startInstaller(m: UpdateManifest, reopenPath: string | null): Promise<void> {
  // Values travel as environment variables (inherited by the installer), so
  // nothing user-controlled is spliced into a shell command.
  await os.setEnv('DAD_VERSION', m.version);
  await os.setEnv('DAD_RELAUNCH', '1');
  await os.setEnv('DAD_RELAUNCH_PATH', reopenPath ?? '');
  const command = isWindows()
    ? `cmd /c start "" /min powershell -NoProfile -ExecutionPolicy Bypass -Command "irm '${m.installers.windows}' | iex"`
    : `setsid nohup sh -c "curl -fsSL '${m.installers.linux}' | sh" >/dev/null 2>&1 &`;
  await os.execCommand(command, { background: true, cwd: window.NL_CWD });
}

/**
 * Checks for a newer release and installs it. On success the process restarts
 * (or exits to let the installer run), so callers only see a status when no
 * update was applied.
 */
export async function checkAndUpdate(reopenPath: string | null = null): Promise<UpdateStatus> {
  if ((await os.getEnv('DAD_NO_UPDATE')) === '1') return { kind: 'disabled' };

  const current = window.NL_APPVERSION;
  try {
    const url = (await os.getEnv('DAD_UPDATE_URL')) || UPDATE_MANIFEST_URL;
    const m = await fetchManifest(url);
    if (compareVersions(m.version, current) <= 0) {
      return { kind: 'up-to-date', latest: m.version };
    }
    if ((await readAttempted()) === m.version) {
      const reason = `update to ${m.version} was already attempted and did not take effect`;
      await log(`skipping update: ${reason}`);
      return { kind: 'skipped', reason };
    }
    await writeAttempted(m.version);

    if (m.neutralinoVersion === window.NL_VERSION) {
      await log(`updating resources ${current} -> ${m.version}`);
      await applyResourcesUpdate(m);
      await log(`resources updated to ${m.version}, restarting`);
      await app.restartProcess();
      return { kind: 'restarting', to: m.version };
    }

    await log(`runtime ${window.NL_VERSION} -> ${m.neutralinoVersion}: running installer for ${m.version}`);
    await startInstaller(m, reopenPath);
    setTimeout(() => app.exit(), 500);
    return { kind: 'installer-started', to: m.version };
  } catch (e) {
    const message = e instanceof Error ? e.message : JSON.stringify(e);
    await log(`update check failed: ${message}`);
    return { kind: 'error', message };
  }
}
