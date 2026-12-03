// Stages the agent files the runtime is started on (architecture section 5).
import { mkdirp, remove, writeText } from '../platform/fs.ts';
import { join } from '../platform/paths.ts';

/** Built-in agents shipped in resources/agents/. */
export const BUILT_IN_AGENTS = ['assistant', 'team'] as const;

export interface StagedAgent { name: string; source: 'built-in' | 'global' | 'project'; path: string }

/** Empties stageDir and writes the built-in agents into it. */
export async function stageAgents(stageDir: string): Promise<StagedAgent[]> {
  await remove(stageDir);
  await mkdirp(stageDir);
  const staged: StagedAgent[] = [];
  for (const name of BUILT_IN_AGENTS) {
    const r = await fetch(`/agents/${name}.yaml`);
    if (!r.ok) throw new Error(`built-in agent ${name} is missing from this build (HTTP ${r.status})`);
    const path = join(stageDir, `${name}.yaml`);
    await writeText(path, await r.text());
    staged.push({ name, source: 'built-in', path });
  }
  return staged;
}
