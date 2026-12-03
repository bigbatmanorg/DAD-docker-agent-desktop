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
import { UPDATE_MANIFEST_URL } from './config.ts';
import { log } from './log.ts';
import { isWindows } from './platform/paths.ts';
import { quotePath } from './platform/shell.ts';
import { compareVersions } from './semver.ts';

export interface UpdateManifest {
  applicationId: string;
  version: string;
  neutralinoVersion: string;
  resourcesURL: string;
  resourcesSha256: string;
  installers: { linux: string; windows: string };
}

export type UpdatePlan =
  | { kind: 'up-to-date'; latest: string }
  | { kind: 'skipped'; reason: string }
  | { kind: 'deferred'; to: string } // other windows are open
  | { kind: 'resources'; to: string }
  | { kind: 'installer'; to: string };

/**
 * Decides what to do with a manifest. Pure: no Neutralino calls, so it is unit-tested.
 * Order: not newer -> up-to-date; already attempted -> skipped; other windows open -> deferred;
 * same Neutralino version -> resources; else installer.
 */
export function planUpdate(i: {
  current: string;
  hostVersion: string;
  manifest: UpdateManifest;
  attempted: string | null;
  otherWindows: number;
}): UpdatePlan {
  const m = i.manifest;
  if (compareVersions(m.version, i.current) <= 0) return { kind: 'up-to-date', latest: m.version };
  if (i.attempted === m.version) {
    return { kind: 'skipped', reason: `update to ${m.version} was already attempted and did not take effect` };
  }
  if (i.otherWindows > 0) return { kind: 'deferred', to: m.version };
  if (m.neutralinoVersion === i.hostVersion) return { kind: 'resources', to: m.version };
  return { kind: 'installer', to: m.version };
}

/** While running: check every 6 hours, and when the window regains focus after more than an hour. */
export const CHECK_EVERY_MS = 6 * 3600 * 1000;
export const FOCUS_AFTER_MS = 3600 * 1000;

/** Whether a check is due now (pure). */
export function checkDue(i: { now: number; lastCheck: number; reason: 'timer' | 'focus'; interval?: number }): boolean {
  const since = i.now - i.lastCheck;
  return i.reason === 'timer' ? since >= (i.interval ?? CHECK_EVERY_MS) : since > FOCUS_AFTER_MS;
}

/**
 * What a check while running shows (pure, from planUpdate): nothing, or the "Update available"
 * button; with other windows open the button explains that they must be closed first.
 */
export type RunningOffer = { kind: 'none' } | { kind: 'offer'; to: string; blockedByWindows: boolean };

export function runningOffer(plan: UpdatePlan): RunningOffer {
  switch (plan.kind) {
    case 'up-to-date':
    case 'skipped':
      return { kind: 'none' };
    case 'deferred':
      return { kind: 'offer', to: plan.to, blockedByWindows: true };
    case 'resources':
    case 'installer':
      return { kind: 'offer', to: plan.to, blockedByWindows: false };
  }
}

export type UpdateStatus =
  | { kind: 'disabled' }
  | { kind: 'up-to-date'; latest: string }
  | { kind: 'skipped'; reason: string }
  | { kind: 'deferred'; to: string }
  | { kind: 'restarting'; to: string }
  | { kind: 'installer-started'; to: string }
  | { kind: 'error'; message: string };

const curl = () => (isWindows() ? 'curl.exe' : 'curl');
// Paths and the resources URL from the manifest are quoted with quotePath (refuses quote
// characters); the installer URLs travel in an environment variable (installerCommand).
const q = (s: string) => quotePath(s);

async function exec(command: string): Promise<string> {
  const r = await os.execCommand(command);
  if (r.exitCode !== 0) {
    throw new Error(`"${command}" exited with ${r.exitCode}: ${r.stdErr.trim()}`);
  }
  return r.stdOut;
}

async function download(url: string, dest: string): Promise<void> {
  // -q first: ignore ~/.curlrc. No total time limit: resources.neu may be slow to arrive.
  await exec(`${curl()} -q -fsSL --retry 2 --connect-timeout 15 -o ${q(dest)} ${q(url)}`);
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
  // Bounded so an offline start does not hang: at most about 20 s, usually far less.
  const text = await exec(`${curl()} -q -fsSL --connect-timeout 5 --max-time 10 --retry 1 ${q(url)}`);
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

/**
 * Number of other DAD processes running the same executable file as this one.
 * Only the numeric NL_PID goes into the command. Failure -> 0 (behaviour of 0.1.0).
 */
export async function countOtherWindows(): Promise<number> {
  const pid = Number(window.NL_PID);
  if (!Number.isInteger(pid) || pid <= 0) return 0;
  const command = isWindows()
    ? `powershell -NoProfile -Command "$s=(Get-Process -Id ${pid}).Path; @(Get-Process | Where-Object { $_.Path -eq $s }).Count"`
    : `self=$(readlink /proc/${pid}/exe); n=0; for p in /proc/[0-9]*; do [ "$(readlink $p/exe 2>/dev/null)" = "$self" ] && n=$((n+1)); done; echo $n`;
  try {
    const r = await os.execCommand(command);
    const n = parseInt(r.stdOut.trim(), 10);
    if (r.exitCode !== 0 || !Number.isFinite(n)) {
      await log(`window count failed (exit ${r.exitCode}): ${r.stdErr.trim() || r.stdOut.trim()}`);
      return 0;
    }
    return Math.max(0, n - 1);
  } catch (e) {
    await log(`window count failed: ${e instanceof Error ? e.message : String(e)}`);
    return 0;
  }
}

async function startInstaller(m: UpdateManifest, reopenPath: string | null, relaunch = true): Promise<void> {
  // Values travel as environment variables (inherited by the installer), so
  // nothing user-controlled is spliced into a shell command.
  await os.setEnv('DAD_VERSION', m.version);
  await os.setEnv('DAD_RELAUNCH', relaunch ? '1' : '0');
  await os.setEnv('DAD_RELAUNCH_PATH', reopenPath ?? '');
  await os.setEnv('DAD_INSTALLER_URL', isWindows() ? m.installers.windows : m.installers.linux);
  await os.execCommand(installerCommand(isWindows()), { background: true, cwd: window.NL_CWD });
}

/**
 * The command that runs the installer. Fixed text: the installer address is read from
 * `DAD_INSTALLER_URL` by the inner shell (single-quoted on Linux, so the outer shell does not
 * expand it; PowerShell expands `$env:` at run time), never spliced in (review B4).
 */
export function installerCommand(windows: boolean): string {
  return windows
    ? 'cmd /c start "" /min powershell -NoProfile -ExecutionPolicy Bypass -Command "irm $env:DAD_INSTALLER_URL | iex"'
    : `setsid nohup sh -c 'curl -q -fsSL "$DAD_INSTALLER_URL" | sh' >/dev/null 2>&1 &`;
}

/** `bin\dad.cmd`: starts dad.exe by its full path so Neutralino finds its files (see below). */
const WINDOWS_LAUNCHER = '@echo off\r\nrem DAD launcher: starts dad.exe by its full path.\r\nstart "" "%~dp0..\\dad.exe" %*\r\n';

/**
 * Windows only, installed copy only. Neutralino takes its app folder from argv[0]; cmd.exe passes
 * the bare name `dad` when it finds dad.exe on PATH, so the app looked for its files in the current
 * folder and never started. Installs from 0.1.1 put `<app>\bin` (holding dad.cmd) on the user PATH
 * instead of `<app>`. Copies installed by 0.1.0 update through resources.neu only, so the app
 * applies the same change once itself. The folder travels in an environment variable, not in the
 * command line.
 */
export async function ensureWindowsLauncher(): Promise<void> {
  if (!isWindows()) return;
  const localAppData = (await os.getEnv('LOCALAPPDATA')).replace(/[\\/]+$/, '');
  const appDir = window.NL_PATH.replace(/\//g, '\\').replace(/[\\]+$/, '');
  if (!localAppData || appDir.toLowerCase() !== `${localAppData}\\Programs\\DAD`.toLowerCase()) return;
  const launcher = `${appDir}\\bin\\dad.cmd`;
  if (await exists(launcher)) return;
  try {
    await filesystem.createDirectory(`${appDir}\\bin`).catch(() => {});
    await filesystem.writeFile(launcher, WINDOWS_LAUNCHER);
    await os.setEnv('DAD_APP_DIR', appDir);
    const r = await os.execCommand(
      `powershell -NoProfile -Command "$a=$env:DAD_APP_DIR; $b=Join-Path $a 'bin'; $p=[Environment]::GetEnvironmentVariable('Path','User'); $parts=@(); if ($p) { $parts=@($p.Split(';') | Where-Object { $_ -and $_.TrimEnd('\\') -ne $a -and $_.TrimEnd('\\') -ne $b }) }; $parts+=$b; [Environment]::SetEnvironmentVariable('Path', ($parts -join ';'), 'User')"`,
    );
    await log(r.exitCode === 0
      ? `launcher: installed ${launcher} and put ${appDir}\\bin on the user PATH`
      : `launcher: PATH update failed (exit ${r.exitCode}): ${r.stdErr.trim()}`);
  } catch (e) {
    await log(`launcher: failed: ${e instanceof Error ? e.message : String(e)}`);
  }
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
    const plan = planUpdate({
      current,
      hostVersion: window.NL_VERSION,
      manifest: m,
      attempted: await readAttempted(),
      otherWindows: await countOtherWindows(),
    });
    await log(`update plan: ${plan.kind} ${'to' in plan ? plan.to : ''}`.trimEnd());
    switch (plan.kind) {
      case 'up-to-date':
        return plan;
      case 'skipped':
        await log(`skipping update: ${plan.reason}`);
        return plan;
      case 'deferred':
        return plan;
      case 'resources':
        await log(`updating resources ${current} -> ${m.version}`);
        await applyResourcesUpdate(m);
        // Recorded only after the new resources.neu is in place: a failed download must not
        // block this version forever.
        await writeAttempted(m.version);
        await log(`resources updated to ${m.version}, restarting`);
        await app.restartProcess();
        return { kind: 'restarting', to: m.version };
      case 'installer':
        break;
    }

    await log(`runtime ${window.NL_VERSION} -> ${m.neutralinoVersion}: running installer for ${m.version}`);
    await writeAttempted(m.version);
    await startInstaller(m, reopenPath);
    setTimeout(() => app.exit(), 500);
    return { kind: 'installer-started', to: m.version };
  } catch (e) {
    const message = e instanceof Error ? e.message : JSON.stringify(e);
    await log(`update check failed: ${message}`);
    return { kind: 'error', message };
  }
}

/** Fetches the manifest and plans as at start, without applying anything. Null when disabled. */
export async function planNow(): Promise<{ manifest: UpdateManifest; plan: UpdatePlan } | null> {
  if ((await os.getEnv('DAD_NO_UPDATE')) === '1') return null;
  const url = (await os.getEnv('DAD_UPDATE_URL')) || UPDATE_MANIFEST_URL;
  const manifest = await fetchManifest(url);
  const plan = planUpdate({
    current: window.NL_APPVERSION,
    hostVersion: window.NL_VERSION,
    manifest,
    attempted: await readAttempted(),
    otherWindows: await countOtherWindows(),
  });
  return { manifest, plan };
}

/**
 * Applies a planned update while the app is running (the caller stopped the runtime first).
 * relaunch: restart into the new version (Update button) or just exit afterwards (last window
 * closed). Returns false when the plan is not one that can be applied now.
 */
export async function applyPlanned(m: UpdateManifest, plan: UpdatePlan, reopenPath: string | null, relaunch: boolean): Promise<boolean> {
  if (plan.kind === 'resources') {
    await log(`updating resources ${window.NL_APPVERSION} -> ${m.version} (while running)`);
    await applyResourcesUpdate(m);
    await writeAttempted(m.version);
    await log(`resources updated to ${m.version}, ${relaunch ? 'restarting' : 'exiting'}`);
    if (relaunch) await app.restartProcess();
    return true;
  }
  if (plan.kind === 'installer') {
    await log(`runtime ${window.NL_VERSION} -> ${m.neutralinoVersion}: running installer for ${m.version} (while running)`);
    await writeAttempted(m.version);
    await startInstaller(m, reopenPath, relaunch);
    return true;
  }
  return false;
}
