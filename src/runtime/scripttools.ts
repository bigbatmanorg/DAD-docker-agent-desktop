// Script tools on the Agents screen (roadmap 0.8 milestone 17): the groups in DAD_HOME/tools with
// each tool's description and dependencies, and which agents use a group. Read-only: the builder
// stages changes and the Apply card publishes them; the screen only deletes after a confirmation.
// The bridge (bridge/scripttools.go) is what checks and runs the scripts; this only shows them.
import type { AgentFileConfig } from '../client/api.ts';
import { join } from '../platform/paths.ts';
import { GROUP_NAME, platformBuilderFs, TOOL_NAME, toolsDirOf, type BuilderFs } from './builder.ts';

export interface ScriptTool {
  name: string;
  path: string;
  description: string;
  dependencies: string[];
  /** Why the bridge would not serve it, or null. */
  problem: string | null;
}
export interface ToolGroup { name: string; path: string; description: string; tools: ScriptTool[] }

/** The text of a `# /// <kind>` block of a script, without the `# ` prefixes, or null. */
export function scriptBlock(text: string, kind: string): string | null {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const start = lines.findIndex((l) => l.trim() === `# /// ${kind}`);
  if (start < 0) return null;
  const out: string[] = [];
  for (const l of lines.slice(start + 1)) {
    if (l.trim() === '# ///') return out.join('\n');
    if (!l.startsWith('#')) return null;
    out.push(l.replace(/^# ?/, ''));
  }
  return null;
}

/** Description, dependencies and the first problem of one tool file. */
export function parseScriptTool(text: string): Omit<ScriptTool, 'name' | 'path'> {
  const deps = /dependencies\s*=\s*\[([\s\S]*?)\]/.exec(scriptBlock(text, 'script') ?? '')?.[1] ?? '';
  const dependencies = [...deps.matchAll(/["']([^"']+)["']/g)].map((m) => m[1]!);
  const block = scriptBlock(text, 'dad-tool');
  if (block === null) return { description: '', dependencies, problem: 'no `# /// dad-tool` block' };
  try {
    const spec = JSON.parse(block) as { description?: unknown };
    const description = typeof spec.description === 'string' ? spec.description.trim() : '';
    return { description, dependencies, problem: description ? null : 'no description' };
  } catch {
    return { description: '', dependencies, problem: 'the dad-tool block is not valid JSON' };
  }
}

/** Every group with its tools, sorted by name. A missing tools folder is no groups. */
export async function listToolGroups(home: string, fs: BuilderFs = platformBuilderFs): Promise<ToolGroup[]> {
  const dir = toolsDirOf(home);
  if (!(await fs.isDirectory(dir))) return [];
  const groups: ToolGroup[] = [];
  for (const g of (await fs.list(dir)).filter((e) => e.isDirectory && GROUP_NAME.test(e.name))) {
    let description = '';
    const meta = join(g.path, 'group.json');
    if (await fs.exists(meta)) {
      try {
        description = String((JSON.parse(await fs.readText(meta)) as { description?: unknown }).description ?? '');
      } catch {
        description = '';
      }
    }
    const tools: ScriptTool[] = [];
    for (const f of await fs.list(g.path)) {
      const name = f.name.endsWith('.py') ? f.name.slice(0, -3) : '';
      if (!f.isFile || !TOOL_NAME.test(name)) continue;
      tools.push({ name, path: f.path, ...parseScriptTool(await fs.readText(f.path).catch(() => '')) });
    }
    tools.sort((a, b) => a.name.localeCompare(b.name));
    groups.push({ name: g.name, path: g.path, description, tools });
  }
  return groups.sort((a, b) => a.name.localeCompare(b.name));
}

/** The script-tool groups a toolset entry serves (`command: dad-mcp`, `args: [script-tools, --group, X]`). */
export function scriptGroupOf(t: { type?: string; command?: string; args?: string[] }): string | null {
  if (t.type !== 'mcp' || !/(^|[\\/])dad-mcp(\.exe)?$/i.test(t.command ?? '')) return null;
  const a = t.args ?? [];
  const i = a.indexOf('--group');
  return a[0] === 'script-tools' && i > 0 && a[i + 1] ? a[i + 1]! : null;
}

/** Groups used anywhere in a resolved agent file. */
export function groupsOfConfig(config: AgentFileConfig | null | undefined): string[] {
  const out = new Set<string>();
  for (const a of config?.agents ?? []) for (const t of a.toolsets ?? []) {
    const g = scriptGroupOf(t);
    if (g) out.add(g);
  }
  return [...out].sort();
}
