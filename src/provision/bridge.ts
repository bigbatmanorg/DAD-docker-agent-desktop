// Resolves the dad-bridge helper for this app version (architecture section 6, step 3).
import { downloadFile } from '../platform/download.ts';
import { getEnv, platformKey } from '../platform/env.ts';
import { exists, makeExecutable, mkdirp, move, remove, sha256File } from '../platform/fs.ts';
import { isWindows, join } from '../platform/paths.ts';

export interface LockAsset { name: string; sha256: string; size: number; url: string }
export interface BridgeLock { version: string; assets: Record<'linux_x64' | 'win_x64', LockAsset> }

/** resources/bridge.lock.json is written by the build and fetched, not imported. */
export async function loadBridgeLock(): Promise<BridgeLock> {
  const r = await fetch('/bridge.lock.json');
  if (!r.ok) throw new Error(`bridge.lock.json is missing from this build (HTTP ${r.status})`);
  return (await r.json()) as BridgeLock;
}

/** DAD_HOME/bin/dad-bridge-<first 12 hex of the expected sha>[.exe] */
export function bridgeFileName(asset: LockAsset): string {
  return `dad-bridge-${asset.sha256.slice(0, 12)}${isWindows() ? '.exe' : ''}`;
}

export async function resolveBridge(home: string, report: (text: string) => void): Promise<string> {
  const override = await getEnv('DAD_BRIDGE');
  if (override) {
    if (!(await exists(override))) throw new Error(`DAD_BRIDGE points to a missing file: ${override}`);
    return override;
  }
  const lock = await loadBridgeLock();
  const asset = lock.assets[platformKey()];
  const binDir = join(home, 'bin');
  const path = join(binDir, bridgeFileName(asset));
  if (await exists(path)) return path;

  const base = await getEnv('DAD_BRIDGE_BASE_URL');
  const url = base ? `${base.replace(/\/+$/, '')}/${asset.name}` : asset.url;
  report(`Downloading the helper (${(asset.size / 1e6).toFixed(1)} MB)…`);
  await mkdirp(binDir);
  const tmp = `${path}.download`;
  await remove(tmp);
  try {
    await downloadFile(url, tmp);
  } catch (e) {
    await remove(tmp).catch(() => {});
    throw new DownloadError(`Could not download the helper. Check the network connection. (${errText(e)})`);
  }
  const got = await sha256File(tmp);
  if (got !== asset.sha256) {
    await remove(tmp).catch(() => {});
    throw new ChecksumError(`Checksum mismatch for the helper: expected ${asset.sha256}, got ${got}.`);
  }
  if (!isWindows()) await makeExecutable(tmp);
  await move(tmp, path);
  return path;
}

export class DownloadError extends Error {}
export class ChecksumError extends Error {}

export function errText(e: unknown): string {
  if (e instanceof Error) return e.message;
  if (e && typeof e === 'object' && 'message' in e) return String((e as { message: unknown }).message);
  return String(e);
}
