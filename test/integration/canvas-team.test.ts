// Roadmap milestone 26: the canvas team through the real docker-agent, `dad-mcp canvas-tools` and
// real uv. The assistant transfers the request to `canvas`; the lead writes CANVAS.md and hands the
// spec with its sample to `canvas-backend` (the script) and `canvas-frontend` (app.openui, then
// check_canvas), checks, and answers with the link. Asserted: the order of transfers, what each
// specialist received (the spec and sample, not the user's conversation), that each has only the
// canvas tools, which calls asked, and that only the three canvas files were written.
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

const SAMPLE = '{"count": 2, "countText": "2 files", "rows": [{"name": "a.txt"}]}';
const SPEC = `Canvas files, layer global, tool name stats. Shows how many files this folder has and their names; refresh every 30 s. Sample: ${SAMPLE}`;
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
const APP = [
  'root = Stack([head, list, refresh])',
  'data = Query("canvas/stats", {}, {count: 0, countText: "", rows: []}, 30)',
  'head = Metric("Files", data.countText)',
  'list = Table([Col("File", data.rows.name)])',
  'refresh = Button("Refresh", @Run(data), "secondary")',
  '',
].join('\n');

describe.skipIf(!haveRuntime || !uv)('canvas team: assistant → canvas → backend and frontend', () => {
  let model: MockModelServer;
  let h: Harness;
  let fixtures = '';
  const w = (path: string, text: string) => ({ kind: 'tools' as const, calls: [{ name: 'write_canvas_file', args: { canvas: 'files', layer: 'global', path, text } }] });
  const check = { kind: 'tools' as const, calls: [{ name: 'check_canvas', args: { canvas: 'files', layer: 'global' } }] };
  const transfer = (agent: string, task: string) => ({ kind: 'tools' as const, calls: [{ name: 'transfer_task', args: { agent, task, expected_output: 'what you wrote' } }] });

  beforeAll(async () => {
    model = await startMockModelServer({
      scenarios: {
        ctbuild: { steps: [transfer('canvas', '[[ctlead]] An app with the number of files of this folder and their names.'), { kind: 'text', chunks: ['Here it is: [Files](canvas:global/files).'] }] },
        ctlead: { steps: [
          { kind: 'tools', calls: [{ name: 'app_canvas_guide', args: {} }] },
          w('CANVAS.md', MAIN),
          transfer('canvas-backend', `[[ctback]] ${SPEC}`),
          transfer('canvas-frontend', `[[ctfront]] ${SPEC}`),
          check,
          { kind: 'text', chunks: ['[Files](canvas:global/files) shows the files of this folder.'] },
        ] },
        ctback: { steps: [w('tools/stats.py', SCRIPT), { kind: 'text', chunks: ['Wrote tools/stats.py; it prints count, countText, rows.'] }] },
        ctfront: { steps: [w('app.openui', APP), check, { kind: 'text', chunks: ['ok: the canvas is complete.'] }] },
      },
    });
    fixtures = mkdtempSync(join(resolve('.work'), 'it-canvasteam-fixture-'));
    const agents = join(fixtures, 'agents');
    mkdirSync(join(agents, '_dad'), { recursive: true });
    cpSync(resolve('resources/agents/assistant.yaml'), join(agents, 'assistant.yaml'));
    for (const f of readdirSync(resolve('resources/agents/_dad'))) cpSync(resolve('resources/agents/_dad', f), join(agents, '_dad', f));
    const mcpDir = join(fixtures, 'mcp');
    mkdirSync(mcpDir);
    execFileSync(resolve(process.env.DAD_BRIDGE!), ['copy-self', '--out', join(mcpDir, process.platform === 'win32' ? 'dad-mcp.exe' : 'dad-mcp')]);
    h = await startHarness({
      name: 'canvasteam', model, agentsFrom: agents, envText: '',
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
        };
      },
    });
  }, 300_000);

  afterAll(async () => {
    await h?.close();
    await model?.close();
    if (fixtures) rmSync(fixtures, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }, 60_000);

  it('builds the app through the team; each specialist gets the spec and only the canvas tools', async () => {
    const before = readdirSync(h.project).sort();
    const s = await h.api.createSession({ working_dir: h.project });
    const t = new TurnController(h.api, s.id!);
    await t.start({ agentId: 'assistant', messages: [{ role: 'user', content: '[[ctbuild]] make me an app with the files of this folder' }] });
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
    expect(t.state.status).toBe('finished');

    // Only the three canvas writes asked: no card for a transfer, the guide or check_canvas.
    expect(asked).toEqual(['write_canvas_file CANVAS.md', 'write_canvas_file tools/stats.py', 'write_canvas_file app.openui']);
    const items = t.state.items as unknown as { kind: string; name?: string; agent?: string; childAgent?: string; response?: string | null; isError?: boolean }[];
    expect(items.filter((i) => i.kind === 'delegation').map((i) => i.childAgent)).toEqual(['canvas', 'canvas-backend', 'canvas-frontend']);
    const tools = items.filter((i) => i.kind === 'tool');
    expect(tools.map((i) => `${i.agent} ${i.name}`)).toEqual([
      'root transfer_task', 'canvas app_canvas_guide', 'canvas write_canvas_file', 'canvas transfer_task',
      'canvas-backend write_canvas_file', 'canvas transfer_task', 'canvas-frontend write_canvas_file', 'canvas-frontend check_canvas', 'canvas check_canvas',
    ]);
    for (const c of tools.filter((i) => i.name === 'check_canvas')) {
      expect(c.response).toContain('ok: the canvas is complete.');
      expect(c.response).toContain('"countText":"2 files"');
    }
    const answer = items.filter((i) => i.kind === 'assistant' && i.agent === 'root').map((i) => (i as unknown as { text: string }).text).join('');
    expect(answer).toContain('canvas:global/files');

    // What each specialist received: the lead's task with spec and sample in the system text, the
    // user message "Please proceed.", not the user's request; and only the canvas tools.
    const bodies = model.requests.map((r) => r.body as { messages?: { role: string; content: unknown }[]; tools?: { function?: { name?: string } }[] });
    const sys = (b: (typeof bodies)[number]) => (b.messages ?? []).filter((m) => m.role === 'system').map((m) => String(m.content)).join('\n');
    for (const tag of ['[[ctback]]', '[[ctfront]]']) {
      const first = bodies.find((b) => sys(b).includes(tag))!;
      expect(sys(first)).toContain(SAMPLE);
      expect(sys(first)).toContain('<task>');
      const users = (first.messages ?? []).filter((m) => m.role === 'user').map((m) => String(m.content));
      expect(users).toEqual(['Please proceed.']);
      const names = (first.tools ?? []).map((x) => x.function?.name ?? '').sort();
      expect(names).toEqual(['app_canvas_guide', 'check_canvas', 'delete_canvas_file', 'list_canvas', 'read_canvas_file', 'write_canvas_file']);
    }
    // The lead can transfer; the specialists cannot. Each runs with its own staged _dad text.
    const lead = bodies.find((b) => sys(b).includes('[[ctlead]]'))!;
    expect((lead.tools ?? []).map((x) => x.function?.name)).toContain('transfer_task');
    expect(sys(lead)).toContain('Two specialists work for you');
    expect(sys(bodies.find((b) => sys(b).includes('[[ctback]]'))!)).toContain('You write the Python script of an app canvas');
    expect(sys(bodies.find((b) => sys(b).includes('[[ctfront]]'))!)).toContain('You write the interface of an app canvas');
    const root = bodies.find((b) => b.tools?.length && (b.messages ?? []).some((m) => m.role === 'user' && String(m.content).includes('[[ctbuild]]')))!;
    expect(sys(root)).toContain('transfer it to `canvas` with `transfer_task`');

    const dir = join(globalCanvasDir(h.home), 'files');
    expect(readdirSync(dir, { recursive: true }).map((p) => String(p).replace(/\\/g, '/')).sort()).toEqual(['CANVAS.md', 'app.openui', 'tools', 'tools/stats.py']);
    expect(readFileSync(join(dir, 'tools', 'stats.py'), 'utf8')).toBe(SCRIPT);
    expect(readdirSync(h.project).sort()).toEqual(before);
  }, 300_000);
});
