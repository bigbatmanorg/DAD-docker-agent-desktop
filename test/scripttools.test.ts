// Roadmap 0.8 milestone 17: reading script-tool groups for the Agents screen.
import { describe, expect, test } from 'vitest';
import type { BuilderFs } from '../src/runtime/builder.ts';
import { groupsOfConfig, listToolGroups, parseScriptTool, scriptBlock, scriptGroupOf } from '../src/runtime/scripttools.ts';

const TOOL = '# /// script\r\n# requires-python = ">=3.11"\r\n# dependencies = [\r\n#   "httpx>=0.27",\r\n#   \'rich\',\r\n# ]\r\n# ///\r\n\r\n# /// dad-tool\r\n# {"description": "Fetch a title", "parameters": {"type": "object"}}\r\n# ///\r\nprint(1)\r\n';

function memFs(files: Record<string, string>): BuilderFs {
  const dirs = new Set<string>();
  for (const f of Object.keys(files)) {
    const parts = f.split('/');
    for (let i = 1; i < parts.length; i++) dirs.add(parts.slice(0, i).join('/'));
  }
  return {
    exists: async (p) => p in files || dirs.has(p),
    readText: async (p) => files[p] ?? '',
    writeText: async () => {},
    mkdirp: async () => {},
    remove: async () => {},
    isDirectory: async (p) => dirs.has(p),
    list: async (d) => {
      const names = new Set([...Object.keys(files), ...dirs].filter((p) => p.startsWith(`${d}/`)).map((p) => p.slice(d.length + 1).split('/')[0]!));
      return [...names].map((n) => ({ name: n, path: `${d}/${n}`, isFile: `${d}/${n}` in files, isDirectory: dirs.has(`${d}/${n}`) }));
    },
  };
}

describe('script tools', () => {
  test('blocks, description and dependencies (CRLF too)', () => {
    expect(scriptBlock(TOOL, 'dad-tool')).toBe('{"description": "Fetch a title", "parameters": {"type": "object"}}');
    expect(parseScriptTool(TOOL)).toEqual({ description: 'Fetch a title', dependencies: ['httpx>=0.27', 'rich'], problem: null });
    expect(parseScriptTool('print(1)').problem).toMatch(/dad-tool/);
    expect(parseScriptTool('# /// dad-tool\n# {nope\n# ///\n').problem).toMatch(/JSON/);
  });

  test('groups with their tools; bad names skipped', async () => {
    const fs = memFs({
      '/h/tools/web/group.json': '{"description":"Web things"}',
      '/h/tools/web/title.py': TOOL,
      '/h/tools/web/Bad-Name.py': TOOL,
      '/h/tools/web/notes.txt': 'x',
      '/h/tools/Nope/x.py': TOOL,
      '/h/tools/text/count.py': 'print(2)',
    });
    const g = await listToolGroups('/h', fs);
    expect(g.map((x) => [x.name, x.description, x.tools.map((t) => t.name)])).toEqual([['text', '', ['count']], ['web', 'Web things', ['title']]]);
    expect(g[0]!.tools[0]!.problem).toBeTruthy();
    expect(await listToolGroups('/none', fs)).toEqual([]);
  });

  test('which groups an agent file uses', () => {
    expect(scriptGroupOf({ type: 'mcp', command: 'dad-mcp', args: ['script-tools', '--group', 'web'] })).toBe('web');
    expect(scriptGroupOf({ type: 'mcp', command: 'C:\\x\\dad-mcp.exe', args: ['script-tools', '--group', 'w'] })).toBe('w');
    expect(scriptGroupOf({ type: 'mcp', command: 'dad-mcp', args: ['agent-tools'] })).toBeNull();
    expect(scriptGroupOf({ type: 'mcp', command: 'other', args: ['script-tools', '--group', 'web'] })).toBeNull();
    expect(groupsOfConfig({ agents: [{ toolsets: [{ type: 'mcp', command: 'dad-mcp', args: ['script-tools', '--group', 'b'] }] }, { toolsets: [{ type: 'mcp', command: 'dad-mcp', args: ['script-tools', '--group', 'a'] }] }] })).toEqual(['a', 'b']);
  });
});
