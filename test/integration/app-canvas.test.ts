// Roadmap 0.8 milestone 21: the assistant builds an app canvas through the real docker-agent and
// `dad-mcp canvas-tools`. The mock model reads `app_canvas_guide` (runs without a card), then
// writes CANVAS.md and app.openui (each write asks); the Canvases screen's listing finds an app
// canvas with the two files. app-canvas-view.test.ts opens the same app with the real helper.
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TurnController } from '../../src/client/turn.ts';
import { parseToolList } from '../../src/runtime/app-canvas.ts';
import { canvasEnv, globalCanvasDir } from '../../src/runtime/canvases.ts';
import { listCanvases, type CanvasIo } from '../../src/stores/canvases.ts';
import { APP, MAIN } from './fixtures/app-canvas.ts';
import { haveRuntime, startHarness, waitFor, type Harness } from './harness.ts';
import { startMockModelServer, type MockModelServer } from './mock-model-server.ts';

describe.skipIf(!haveRuntime)('app canvases: built by the assistant', () => {
  let model: MockModelServer;
  let h: Harness;
  let fixtures = '';

  beforeAll(async () => {
    model = await startMockModelServer({
      scenarios: {
        app: { steps: [
          { kind: 'tools', calls: [{ name: 'app_canvas_guide', args: {} }] },
          { kind: 'tools', calls: [{ name: 'write_canvas_file', args: { canvas: 'words', layer: 'global', path: 'CANVAS.md', text: MAIN } }] },
          { kind: 'tools', calls: [{ name: 'write_canvas_file', args: { canvas: 'words', layer: 'global', path: 'app.openui', text: APP } }] },
          { kind: 'text', chunks: ['Open [Word counts](canvas:global/words).'] },
        ] },
      },
    });
    fixtures = mkdtempSync(join(resolve('.work'), 'it-appcanvas-fixture-'));
    const agents = join(fixtures, 'agents');
    mkdirSync(join(agents, '_dad'), { recursive: true });
    cpSync(resolve('resources/agents/assistant.yaml'), join(agents, 'assistant.yaml'));
    for (const f of readdirSync(resolve('resources/agents/_dad'))) cpSync(resolve('resources/agents/_dad', f), join(agents, '_dad', f));
    const mcpDir = join(fixtures, 'mcp');
    mkdirSync(mcpDir);
    execFileSync(resolve(process.env.DAD_BRIDGE!), ['copy-self', '--out', join(mcpDir, process.platform === 'win32' ? 'dad-mcp.exe' : 'dad-mcp')]);
    h = await startHarness({
      name: 'appcanvas', model, agentsFrom: agents, envText: '',
      prepare: (p) => ({ ...canvasEnv(p.home, p.project, null), DAD_MCP_DIR: mcpDir, DAD_MEMORY_DB: join(p.home, 'memory', 'memory.db') }),
    });
  }, 300_000);

  afterAll(async () => {
    await h?.close();
    await model?.close();
    if (fixtures) rmSync(fixtures, { recursive: true, force: true });
  });

  it('reads the guide without a card, writes both files after approval, and the listing finds an app canvas', async () => {
    const s = await h.api.createSession({ working_dir: h.project });
    const t = new TurnController(h.api, s.id!);
    await t.start({ agentId: 'assistant', messages: [{ role: 'user', content: '[[app]] make a canvas with the word counts' }] });
    const asked: { name: string; path: unknown }[] = [];
    while (t.active) {
      await waitFor(() => t.state.status === 'waiting-approval' || !t.active, 120_000, 'approval or end');
      if (!t.active) break;
      const [sessionId, pending] = [...t.state.approvals.entries()][0]!;
      asked.push({ name: pending.toolName, path: (pending.args as { path?: unknown } | undefined)?.path });
      await t.approve('approve', { sessionId });
      await waitFor(() => t.state.approvals.get(sessionId)?.toolCallId !== pending.toolCallId || !t.active, 60_000, 'resumed');
    }
    await t.finished;
    const rows = (t.state.items as unknown as { kind: string; name?: string; isError?: boolean; response?: string | null }[]).filter((i) => i.kind === 'tool');
    expect(rows.map((r) => r.name)).toEqual(['app_canvas_guide', 'write_canvas_file', 'write_canvas_file']);
    expect(rows.every((r) => !r.isError)).toBe(true);
    expect(rows[0]!.response).toContain('## Query — Live Data Fetching');
    expect(asked).toEqual([{ name: 'write_canvas_file', path: 'CANVAS.md' }, { name: 'write_canvas_file', path: 'app.openui' }]);

    const dir = join(globalCanvasDir(h.home), 'words');
    expect(readFileSync(join(dir, 'CANVAS.md'), 'utf8')).toBe(MAIN);
    expect(readFileSync(join(dir, 'app.openui'), 'utf8')).toBe(APP);
    const io: CanvasIo = {
      list: async (d) => readdirSync(d, { withFileTypes: true }).map((e) => ({ name: e.name, isFile: e.isFile(), isDirectory: e.isDirectory() })),
      modifiedAt: async (p) => statSync(p).mtimeMs,
      readText: async (d, p) => readFileSync(join(d, ...p.split('/')), 'utf8'),
    };
    const [c] = await listCanvases(io, 'global', globalCanvasDir(h.home));
    expect(c).toMatchObject({ name: 'words', kind: 'app', files: ['CANVAS.md', 'app.openui'] });
    expect(parseToolList(c!.fields.tools)).toEqual({ tools: ['text/word_count', 'text/save_note'], problems: [] });
  }, 300_000);
});
