// Stages the agent files the runtime is started on (architecture section 5): built-in, then
// DAD_HOME/agents, then <folder>/.dad/agents; a later layer wins for the same name.
import { copyFile, isDirectory, list, mkdirp, move, remove, writeText } from '../platform/fs.ts';
import { join } from '../platform/paths.ts';
import { agentNamesOf } from './agent-files.ts';

/** Built-in agents shipped in resources/agents/. */
export const BUILT_IN_AGENTS = ['assistant', 'team'] as const;

export type AgentSource = 'built-in' | 'global' | 'project';
export interface StagedAgent { name: string; source: AgentSource; path: string }
export interface LayerFile { file: string; path: string }

const AGENT_FILE = /^(.+)\.(ya?ml)$/i;

/** Pure merge of the three layers. `files` are file names in each layer folder. */
export function mergeAgentLayers(layers: { source: AgentSource; files: LayerFile[] }[]): StagedAgent[] {
  const byName = new Map<string, StagedAgent>();
  for (const layer of layers) {
    for (const f of layer.files) {
      const m = AGENT_FILE.exec(f.file);
      if (!m) continue;
      byName.set(m[1]!, { name: m[1]!, source: layer.source, path: f.path });
    }
  }
  return [...byName.values()].sort((a, b) => a.name.localeCompare(b.name));
}

export interface SwapOps {
  remove(path: string): Promise<void>;
  move(from: string, to: string): Promise<void>;
  sleep(ms: number): Promise<void>;
}

/**
 * Replaces `target` with the fully staged folder `staged`. Two windows on one folder stage into the
 * same `projects/<key>/agents` at start-up; each builds its own folder first and swaps it in, so
 * neither deletes files the other is writing. A swap that loses the race is retried.
 */
export async function swapIntoPlace(ops: SwapOps, staged: string, target: string, attempts = 5): Promise<void> {
  for (let i = 1; ; i++) {
    try {
      await ops.remove(target);
      await ops.move(staged, target);
      return;
    } catch (e) {
      if (i >= attempts) {
        await ops.remove(staged).catch(() => {});
        throw e;
      }
      await ops.sleep(50 * i);
    }
  }
}

const fsOps: SwapOps = { remove, move, sleep: (ms) => new Promise((r) => setTimeout(r, ms)) };

async function layerFiles(dir: string): Promise<LayerFile[]> {
  if (!(await isDirectory(dir))) return [];
  return (await list(dir)).filter((e) => e.isFile).map((e) => ({ file: e.name, path: e.path }));
}

/** Agent names in a layer folder (none when it does not exist). */
export async function layerAgentNames(dir: string): Promise<string[]> {
  return agentNamesOf((await layerFiles(dir)).map((f) => f.file));
}

/**
 * Rebuilds stageDir with the winning file of each name as <name>.yaml (built in a private folder,
 * then swapped into place).
 * Returns where each staged agent came from. projectDir null leaves the folder's own agents out.
 */
export async function stageAgents(stageDir: string, globalDir: string, projectDir: string | null): Promise<StagedAgent[]> {
  const builtIn: LayerFile[] = BUILT_IN_AGENTS.map((n) => ({ file: `${n}.yaml`, path: `/agents/${n}.yaml` }));
  const merged = mergeAgentLayers([
    { source: 'built-in', files: builtIn },
    { source: 'global', files: await layerFiles(globalDir) },
    { source: 'project', files: projectDir ? await layerFiles(projectDir) : [] },
  ]);
  const staged = `${stageDir}.new-${Math.random().toString(36).slice(2, 10)}`;
  await mkdirp(staged);
  for (const a of merged) {
    const target = join(staged, `${a.name}.yaml`);
    if (a.source === 'built-in') {
      const r = await fetch(a.path);
      if (!r.ok) throw new Error(`built-in agent ${a.name} is missing from this build (HTTP ${r.status})`);
      await writeText(target, await r.text());
    } else {
      await copyFile(a.path, target);
    }
  }
  await swapIntoPlace(fsOps, staged, stageDir);
  return merged;
}
