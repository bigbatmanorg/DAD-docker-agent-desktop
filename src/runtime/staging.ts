// Stages the agent files the runtime is started on (architecture section 5): built-in, then
// DAD_HOME/agents, then <folder>/.dad/agents; a later layer wins for the same name.
import { copyFile, isDirectory, list, mkdirp, remove, writeText } from '../platform/fs.ts';
import { join } from '../platform/paths.ts';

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

async function layerFiles(dir: string): Promise<LayerFile[]> {
  if (!(await isDirectory(dir))) return [];
  return (await list(dir)).filter((e) => e.isFile).map((e) => ({ file: e.name, path: e.path }));
}

/**
 * Empties stageDir and copies the winning file of each name into it as <name>.yaml.
 * Returns where each staged agent came from.
 */
export async function stageAgents(stageDir: string, globalDir: string, projectDir: string): Promise<StagedAgent[]> {
  const builtIn: LayerFile[] = BUILT_IN_AGENTS.map((n) => ({ file: `${n}.yaml`, path: `/agents/${n}.yaml` }));
  const merged = mergeAgentLayers([
    { source: 'built-in', files: builtIn },
    { source: 'global', files: await layerFiles(globalDir) },
    { source: 'project', files: await layerFiles(projectDir) },
  ]);
  await remove(stageDir);
  await mkdirp(stageDir);
  for (const a of merged) {
    const target = join(stageDir, `${a.name}.yaml`);
    if (a.source === 'built-in') {
      const r = await fetch(a.path);
      if (!r.ok) throw new Error(`built-in agent ${a.name} is missing from this build (HTTP ${r.status})`);
      await writeText(target, await r.text());
    } else {
      await copyFile(a.path, target);
    }
  }
  return merged;
}
