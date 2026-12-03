// Helper calls and file operations of the Agents screen (roadmap 0.3 milestone 3). The helper
// gets paths in a JSON line on stdin, never on a command line (CLAUDE.md rule 6).
import { readText, remove, withLock, writeText, exists } from '../platform/fs.ts';
import { join } from '../platform/paths.ts';
import { spawnHelper } from '../platform/proc.ts';
import { parseProjectDefault } from './agent-files.ts';

/** Runs `dad-bridge <command>` with one JSON line on stdin; returns the error message or null. */
async function helperCall(bridge: string, command: 'open' | 'check-agent', request: object): Promise<string | null> {
  const proc = await spawnHelper(bridge, [command]);
  let error: string | null = null;
  let done = false;
  proc.onLine((line) => {
    try {
      const ev = JSON.parse(line) as { event?: string; message?: string };
      if (ev.event === 'done') done = true;
      else if (ev.event === 'error') error = ev.message ?? 'unknown error';
    } catch {
      // not JSON: ignore
    }
  });
  await proc.writeLine(JSON.stringify(request));
  await proc.closeStdin();
  const code = await proc.exited;
  if (done && code === 0) return null;
  return error ?? (proc.stderrText().trim() || `dad-bridge ${command} exited with ${code}`);
}

/** Opens an agent file (system editor) or an agents folder (file manager). */
export async function openWithSystem(bridge: string, path: string): Promise<void> {
  const err = await helperCall(bridge, 'open', { path });
  if (err) throw new Error(err);
}

/**
 * Checks YAML text with `docker-agent debug config` before it replaces an agent file: the text is
 * written to DAD_HOME/agent-check/<name>.yaml first. Returns docker-agent's message or null.
 */
export async function checkAgentText(bridge: string, runtime: string, home: string, name: string, text: string): Promise<string | null> {
  const file = join(home, 'agent-check', `${name}-${Math.random().toString(36).slice(2, 8)}.yaml`);
  await writeText(file, text);
  try {
    return await helperCall(bridge, 'check-agent', {
      runtime, file,
      configDir: join(home, 'engine', 'config'), dataDir: join(home, 'engine', 'data'), cacheDir: join(home, 'engine', 'cache'),
    });
  } finally {
    await remove(file).catch(() => {});
  }
}

const projectJson = (projectDir: string) => join(projectDir, 'project.json');

export async function loadFolderDefault(projectDir: string): Promise<string | null> {
  const p = projectJson(projectDir);
  return parseProjectDefault((await exists(p)) ? await readText(p) : null);
}

/** Sets (or clears with null) the folder's default agent in projects/<key>/project.json. */
export async function saveFolderDefault(projectDir: string, name: string | null): Promise<void> {
  const p = projectJson(projectDir);
  await withLock(p, async () => {
    let obj: Record<string, unknown> = {};
    try {
      if (await exists(p)) obj = JSON.parse(await readText(p)) as Record<string, unknown>;
    } catch {
      obj = {};
    }
    if (name) obj.defaultAgent = name;
    else delete obj.defaultAgent;
    await writeText(p, JSON.stringify(obj, null, 2) + '\n');
  });
}
