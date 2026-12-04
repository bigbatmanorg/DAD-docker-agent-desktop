// The files behind app canvas (roadmap 0.8 milestone 21): the grants in DAD_HOME/canvas-grants.json
// and each app's kept form and $state values in DAD_HOME/engine/canvas-state/<hash of path>.json,
// plus what `dad-bridge canvas-call` needs to run a tool.
import { exists, mkdirp, readText, writeText } from '../platform/fs.ts';
import { join } from '../platform/paths.ts';
import { assetOf, pinnedToolPath } from '../provision/tools.ts';
import { APP_FILE, parseGrants, savedAppMain, sha256, type CanvasGrant, type CanvasGrants } from '../runtime/app-canvas.ts';
import { CANVAS_MAIN, isCanvasName } from '../runtime/canvas.ts';
import type { CanvasCallBase } from '../runtime/agent-ops.ts';
import { toolsDirOf } from '../runtime/builder.ts';
import { envPath } from '../runtime/secrets.ts';

export const grantsPath = (home: string) => join(home, 'canvas-grants.json');
const stateDir = (home: string) => join(home, 'engine', 'canvas-state');

export async function loadGrants(home: string): Promise<CanvasGrants> {
  return parseGrants(await readText(grantsPath(home)).catch(() => '{}'));
}

/** Stores (or with null removes) the grant of one canvas folder. */
export async function saveGrant(home: string, dir: string, grant: CanvasGrant | null): Promise<void> {
  const all = await loadGrants(home);
  if (grant) all[dir] = grant;
  else delete all[dir];
  await writeText(grantsPath(home), JSON.stringify(all, null, 2) + '\n');
}

const statePath = async (home: string, dir: string) => join(stateDir(home), `${(await sha256(dir)).slice(0, 32)}.json`);

export async function loadAppState(home: string, dir: string): Promise<Record<string, unknown> | undefined> {
  try {
    const v = JSON.parse(await readText(await statePath(home, dir))) as unknown;
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
}

export async function saveAppState(home: string, dir: string, state: Record<string, unknown>): Promise<void> {
  await mkdirp(stateDir(home));
  await writeText(await statePath(home, dir), JSON.stringify(state));
}

/** Writes a new app canvas from a chat block; refuses a name that is taken. Returns its folder. */
export async function saveAppCanvas(layerDir: string, name: string, title: string, source: string): Promise<string> {
  if (!isCanvasName(name)) throw new Error('Use lower-case letters, digits and dashes for the name.');
  const dir = join(layerDir, name);
  if (await exists(dir)) throw new Error(`There is already a canvas named “${name}” there.`);
  await mkdirp(dir);
  await writeText(join(dir, CANVAS_MAIN), savedAppMain(title || name));
  await writeText(join(dir, APP_FILE), source.endsWith('\n') ? source : `${source}\n`);
  return dir;
}

export const canvasCallBase =(home: string, searchUrl: string): CanvasCallBase => ({
  toolsDir: toolsDirOf(home),
  uv: pinnedToolPath(home, 'uv'),
  envFile: envPath(home),
  uvCache: join(home, 'engine', 'uv-cache'),
  uvPython: join(home, 'engine', 'uv-python'),
  uvAsset: assetOf('uv'),
  searchUrl,
});
