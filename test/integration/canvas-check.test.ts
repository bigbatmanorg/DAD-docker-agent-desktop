// Roadmap milestone 25: a self-contained, checked app canvas, built through the real docker-agent,
// `dad-mcp canvas-tools` and real uv. The mock model writes the canvas's own script
// (tools/stats.py), CANVAS.md and an app.openui that reads a key the script does not print;
// check_canvas (no card) names that key; after the fix it answers ok with the script's real output.
// A CANVAS.md naming shell/shell is refused. Nothing is written outside the canvas folder. The
// runtime's shell is the one DAD sets (SHELL), not the user's login shell.
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TurnController } from '../../src/client/turn.ts';
import { builderConfig } from '../../src/runtime/builder.ts';
import { canvasEnv, globalCanvasDir } from '../../src/runtime/canvas.ts';
import { haveRuntime, startHarness, waitFor, type Harness } from './harness.ts';
import { startMockModelServer, type MockModelServer } from './mock-model-server.ts';

let uv = '';
try {
  uv = execFileSync(process.platform === 'win32' ? 'where' : 'which', ['uv'], { encoding: 'utf8' }).split(/\r?\n/)[0]!.trim();
} catch {
  uv = '';
}

const SCRIPT = [
  '# /// dad-tool',
  '# {"description": "Number of files in this folder"}',
  '# ///',
  'import json, os',
  'names = sorted(n for n in os.listdir(".") if os.path.isfile(n))',
  'print(json.dumps({"count": len(names), "countText": f"{len(names)} files", "rows": [{"name": n} for n in names]}))',
  '',
].join('\n');
const MAIN = '---\ntitle: Files\ndescription: Files of this folder\nkind: app\ntools: [canvas/stats]\n---\n# Files\n';
const app = (key: string) => [
  'root = Stack([head, list])',
  'data = Query("canvas/stats", {}, {count: 0, countText: "", rows: []}, 30)',
  `head = Metric("Files", data.${key})`,
  'list = Table([Col("File", data.rows.name)])',
  '',
].join('\n');

describe.skipIf(!haveRuntime || !uv)('app canvas: own script and check_canvas', () => {
  let model: MockModelServer;
  let h: Harness;
  let fixtures = '';
  const w = (path: string, text: string) => ({ kind: 'tools' as const, calls: [{ name: 'write_canvas_file', args: { canvas: 'files', layer: 'global', path, text } }] });
  const check = { kind: 'tools' as const, calls: [{ name: 'check_canvas', args: { canvas: 'files' } }] };

  beforeAll(async () => {
    model = await startMockModelServer({
      scenarios: {
        build: { steps: [
          { kind: 'tools', calls: [{ name: 'write_file', args: { path: '.dad/canvas/files/tools/stats.py', content: SCRIPT } }] },
          { kind: 'tools', calls: [{ name: 'shell', args: { cmd: 'cd .dad/canvas/files && python3 tools/stats.py' } }] },
          w('CANVAS.md', MAIN.replace('canvas/stats', 'shell/shell')),
          w('tools/stats.py', SCRIPT),
          w('CANVAS.md', MAIN),
          w('app.openui', app('countTxt')),
          check,
          // Finding F8: the fix tried with edit_file on a path without .dad/canvas.
          { kind: 'tools', calls: [{ name: 'edit_file', args: { path: 'global/files/app.openui', edits: [{ oldText: 'countTxt', newText: 'countText' }] } }] },
          w('app.openui', app('countText')),
          check,
          { kind: 'text', chunks: ['Open [Files](canvas:global/files).'] },
        ] },
      },
    });
    fixtures = mkdtempSync(join(resolve('.work'), 'it-canvascheck-fixture-'));
    const agents = join(fixtures, 'agents');
    mkdirSync(join(agents, '_dad'), { recursive: true });
    cpSync(resolve('resources/agents/assistant.yaml'), join(agents, 'assistant.yaml'));
    for (const f of readdirSync(resolve('resources/agents/_dad'))) cpSync(resolve('resources/agents/_dad', f), join(agents, '_dad', f));
    const mcpDir = join(fixtures, 'mcp');
    mkdirSync(mcpDir);
    execFileSync(resolve(process.env.DAD_BRIDGE!), ['copy-self', '--out', join(mcpDir, process.platform === 'win32' ? 'dad-mcp.exe' : 'dad-mcp')]);
    h = await startHarness({
      name: 'canvascheck', model, agentsFrom: agents, envText: '',
      prepare: (p) => {
        const cfgPath = join(p.root, 'builder-1', 'config.json');
        mkdirSync(dirname(cfgPath), { recursive: true });
        writeFileSync(cfgPath, JSON.stringify(builderConfig({
          home: p.home, folder: p.project, projectDir: join(p.home, 'projects', 'proj'), agentsDir: p.agentsDir, dir: join(p.root, 'builder-1'),
          userHome: join(p.root, 'user'), projectAgents: null, staged: [], runtime: resolve(process.env.DAD_RUNTIME!),
          envFile: join(p.home, '.env'), env: {}, uv,
        })));
        writeFileSync(join(p.project, 'a.txt'), 'a');
        writeFileSync(join(p.project, 'b.txt'), 'b');
        return {
          ...canvasEnv(p.home, p.project, null), DAD_MCP_DIR: mcpDir, DAD_MEMORY_DB: join(p.home, 'memory', 'memory.db'),
          DAD_BUILDER_CONFIG: cfgPath, DAD_TOOLS_DIR: join(p.home, 'tools'),
          ...(process.platform === 'win32' ? {} : { SHELL: '/bin/sh' }),
        };
      },
    });
  }, 300_000);

  afterAll(async () => {
    await h?.close();
    await model?.close();
    if (fixtures) rmSync(fixtures, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }, 60_000);

  it('refuses an unknown tool, reports the wrong key without a card, then says ok with the real output', async () => {
    const before = readdirSync(h.project).sort();
    const s = await h.api.createSession({ working_dir: h.project });
    const t = new TurnController(h.api, s.id!);
    await t.start({ agentId: 'assistant', messages: [{ role: 'user', content: '[[build]] an app with the files of this folder' }] });
    const asked: string[] = [];
    while (t.active) {
      await waitFor(() => t.state.status === 'waiting-approval' || !t.active, 120_000, 'approval or end');
      if (!t.active) break;
      const [sessionId, pending] = [...t.state.approvals.entries()][0]!;
      asked.push(`${pending.toolName} ${(pending.args as { path?: string }).path ?? ''}`);
      await t.approve('approve', { sessionId });
      await waitFor(() => t.state.approvals.get(sessionId)?.toolCallId !== pending.toolCallId || !t.active, 60_000, 'resumed');
    }
    await t.finished;
    const rows = (t.state.items as unknown as { kind: string; name?: string; isError?: boolean; response?: string | null }[]).filter((i) => i.kind === 'tool');
    expect(rows.map((r) => r.name)).toEqual(['write_file', 'shell', 'write_canvas_file', 'write_canvas_file', 'write_canvas_file', 'write_canvas_file', 'check_canvas', 'edit_file', 'write_canvas_file', 'check_canvas']);
    // Every write asked; check_canvas never did (rule 9 exception of 2026-12-04).
    expect(asked).toEqual(['write_canvas_file CANVAS.md', 'write_canvas_file tools/stats.py', 'write_canvas_file CANVAS.md', 'write_canvas_file app.openui', 'write_canvas_file app.openui']);
    // GUI finding F3: a file-tool write into a canvas is refused by the agent file's deny rule, without a card.
    expect(rows[0]!.isError).toBe(true);
    expect(rows[0]!.response).toContain('denied by permissions configuration');
    expect(rows[1]!.isError).toBe(true); // GUI finding F4: shell may not touch a canvas folder either
    expect(rows[1]!.response).toContain('denied by permissions configuration');
    expect(rows[2]!.response).toContain('not written: shell/shell is not a tool DAD has');
    expect(rows[6]!.response).toContain('app.openui line 3 reads data.countTxt, but canvas/stats printed no key "countTxt" (its keys: count, countText, rows)');
    expect(rows[6]!.response).toContain('fix them with write_canvas_file (the whole file)');
    expect(rows[7]!.isError).toBe(true); // finding F8: refused by the app.openui deny rule, without a card
    expect(rows[7]!.response).toContain('denied by permissions configuration');
    expect(rows[9]!.response).toContain('ok: the canvas is complete.');
    expect(rows[9]!.response).toContain('"countText":"2 files"');

    const dir = join(globalCanvasDir(h.home), 'files');
    expect(readFileSync(join(dir, 'tools', 'stats.py'), 'utf8')).toBe(SCRIPT);
    expect(readdirSync(h.project).sort()).toEqual(before); // nothing outside the canvas folder
  }, 300_000);

  it.skipIf(process.platform === 'win32')('the shell tool runs the shell DAD set, not the login shell', () => {
    const tools = (model.requests.map((r) => r.body as { tools?: { function?: { name?: string; description?: string } }[] }).find((b) => b.tools)?.tools ?? []);
    const shell = tools.find((x) => x.function?.name === 'shell');
    expect(shell?.function?.description).toContain('Executes the given shell command with sh on Linux.');
  });
});
