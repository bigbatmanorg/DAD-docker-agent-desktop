// Roadmap 0.8 milestone 20: canvases through the built-in `assistant` file with the real
// docker-agent and `dad-mcp canvas-tools`. The mock model lists the canvases (runs without asking),
// writes a two-document canvas (each write asks), and replies with a `canvas:` link. The files are
// on disk, the screen's listing finds the canvas, and the main page's link resolves to the second
// document. With the folder's own agents not allowed, a write to the project layer is refused.
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TurnController } from '../../src/client/turn.ts';
import { canvasEnv, globalCanvasDir, parseCanvasHref, resolveCanvasLink } from '../../src/runtime/canvases.ts';
import { listCanvases, type CanvasIo } from '../../src/stores/canvases.ts';
import { haveRuntime, startHarness, waitFor, type Harness } from './harness.ts';
import { startMockModelServer, type MockModelServer } from './mock-model-server.ts';

function builtInAgents(root: string): string {
  const agents = join(root, 'agents');
  mkdirSync(join(agents, '_dad'), { recursive: true });
  cpSync(resolve('resources/agents/assistant.yaml'), join(agents, 'assistant.yaml'));
  for (const f of readdirSync(resolve('resources/agents/_dad'))) cpSync(resolve('resources/agents/_dad', f), join(agents, '_dad', f));
  return agents;
}

const MAIN = '---\ntitle: Onboarding\ndescription: How to start here\n---\n# Onboarding\n\nRead [Setup](docs/setup.md) first.\n';
const SETUP = '# Setup\n\nRun `npm install`.\n';
type ToolRow = { name: string; status: string; response: string | null; isError: boolean };

describe.skipIf(!haveRuntime)('canvases', () => {
  let model: MockModelServer;
  let h: Harness;
  let fixtures = '';

  beforeAll(async () => {
    model = await startMockModelServer({
      scenarios: {
        canvas: { steps: [
          { kind: 'tools', calls: [{ name: 'list_canvases', args: {} }] },
          { kind: 'tools', calls: [{ name: 'write_canvas_file', args: { canvas: 'onboarding', layer: 'global', path: 'CANVAS.md', text: MAIN } }] },
          { kind: 'tools', calls: [{ name: 'write_canvas_file', args: { canvas: 'onboarding', layer: 'global', path: 'docs/setup.md', text: SETUP } }] },
          { kind: 'text', chunks: ['Done: [Onboarding](canvas:global/onboarding).'] },
        ] },
        parallel: { steps: [
          { kind: 'tools', calls: ['a', 'b', 'c'].map((n) => ({ name: 'write_canvas_file', args: { canvas: 'three', layer: 'global', path: `${n}.md`, text: `# ${n}\n\n${'long line '.repeat(200)}\n` } })) },
          { kind: 'text', chunks: ['Three written.'] },
        ] },
        projectoff: { steps: [
          { kind: 'tools', calls: [{ name: 'write_canvas_file', args: { canvas: 'x', layer: 'project', path: 'CANVAS.md', text: '# x' } }] },
          { kind: 'text', chunks: ['Could not.'] },
        ] },
      },
    });
    fixtures = mkdtempSync(join(resolve('.work'), 'it-canvas-fixture-'));
    const agents = builtInAgents(fixtures);
    const mcpDir = join(fixtures, 'mcp');
    mkdirSync(mcpDir);
    execFileSync(resolve(process.env.DAD_BRIDGE!), ['copy-self', '--out', join(mcpDir, process.platform === 'win32' ? 'dad-mcp.exe' : 'dad-mcp')]);
    h = await startHarness({
      name: 'canvas', model, agentsFrom: agents, envText: '',
      prepare: (p) => ({ ...canvasEnv(p.home, p.project, null), DAD_MCP_DIR: mcpDir, DAD_MEMORY_DB: join(p.home, 'memory', 'memory.db') }),
    });
  }, 300_000);

  afterAll(async () => {
    await h?.close();
    await model?.close();
    if (fixtures) rmSync(fixtures, { recursive: true, force: true });
  });

  async function turn(text: string, decide: 'approve' | 'reject'): Promise<{ rows: ToolRow[]; asked: string[]; reply: string }> {
    const s = await h.api.createSession({ working_dir: h.project });
    const t = new TurnController(h.api, s.id!);
    await t.start({ agentId: 'assistant', messages: [{ role: 'user', content: text }] });
    const asked: string[] = [];
    while (t.active) {
      await waitFor(() => t.state.status === 'waiting-approval' || !t.active, 120_000, 'approval or end');
      if (!t.active) break;
      const [sessionId, pending] = [...t.state.approvals.entries()][0]!;
      asked.push(pending.toolName);
      await t.approve(decide, { sessionId });
      await waitFor(() => t.state.status !== 'waiting-approval' || !t.active, 60_000, 'resumed');
    }
    await t.finished;
    const items = t.state.items as unknown as { kind: string; text?: string }[];
    return { rows: items.filter((i) => i.kind === 'tool') as unknown as ToolRow[], asked, reply: items.filter((i) => i.kind === 'assistant').map((i) => i.text).join('\n') };
  }

  it('writes a two-document canvas after approval, links it, and the screen finds both documents', async () => {
    const { rows, asked, reply } = await turn('[[canvas]] write an onboarding guide as a canvas', 'approve');
    expect(rows.map((r) => r.name)).toEqual(['list_canvases', 'write_canvas_file', 'write_canvas_file']);
    expect(asked).toEqual(['write_canvas_file', 'write_canvas_file']); // listing runs without asking
    expect(rows.every((r) => !r.isError)).toBe(true);
    const dir = join(globalCanvasDir(h.home), 'onboarding');
    expect(readFileSync(join(dir, 'CANVAS.md'), 'utf8')).toBe(MAIN);
    expect(readFileSync(join(dir, 'docs', 'setup.md'), 'utf8')).toBe(SETUP);
    // The reply's link and the screen's listing.
    const href = /\((canvas:[^)]+)\)/.exec(reply)![1]!;
    expect(parseCanvasHref(href)).toEqual({ layer: 'global', name: 'onboarding', path: null });
    const io: CanvasIo = {
      list: async (d) => readdirSync(d, { withFileTypes: true }).map((e) => ({ name: e.name, isFile: e.isFile(), isDirectory: e.isDirectory() })),
      modifiedAt: async (p) => statSync(p).mtimeMs,
      readText: async (d, p) => readFileSync(join(d, ...p.split('/')), 'utf8'),
    };
    const [c] = await listCanvases(io, 'global', globalCanvasDir(h.home));
    expect(c).toMatchObject({ name: 'onboarding', title: 'Onboarding', description: 'How to start here', files: ['CANVAS.md', 'docs/setup.md'] });
    // The main page's link opens the second document.
    expect(resolveCanvasLink('CANVAS.md', 'docs/setup.md')).toEqual({ kind: 'doc', path: 'docs/setup.md', anchor: null });
  }, 180_000);

  it('parallel writes: one row per call, and each approval carries the whole text', async () => {
    const s = await h.api.createSession({ working_dir: h.project });
    const t = new TurnController(h.api, s.id!);
    await t.start({ agentId: 'assistant', messages: [{ role: 'user', content: '[[parallel]] three files' }] });
    const texts: unknown[] = [];
    while (t.active) {
      await waitFor(() => t.state.status === 'waiting-approval' || !t.active, 120_000, 'approval or end');
      if (!t.active) break;
      const [sessionId, pending] = [...t.state.approvals.entries()][0]!;
      texts.push((pending.args as { text?: unknown } | undefined)?.text);
      await t.approve('approve', { sessionId });
      // The next parallel call's approval may arrive before the status leaves waiting-approval:
      // wait for this call's approval to go, not for the status.
      await waitFor(() => t.state.approvals.get(sessionId)?.toolCallId !== pending.toolCallId || !t.active, 60_000, 'resumed');
    }
    await t.finished;
    const rows = t.state.items.filter((i) => i.kind === 'tool') as unknown as (ToolRow & { args: { path?: string } })[];
    expect(rows.map((r) => r.args.path)).toEqual(['a.md', 'b.md', 'c.md']);
    expect(texts).toHaveLength(3);
    for (const x of texts) expect(String(x)).toMatch(/^# [abc]\n\n(long line ){200}/);
  }, 180_000);

  it('a rejected write leaves nothing, and the project layer is refused while the folder is not allowed', async () => {
    const { rows, asked } = await turn('[[projectoff]] write a project canvas', 'approve');
    expect(asked).toEqual(['write_canvas_file']);
    expect(rows[0]!.isError).toBe(true);
    expect(rows[0]!.response).toContain('canvases are off');
    expect(existsSync(join(h.project, '.dad'))).toBe(false);
    const rejected = await turn('[[projectoff]] again', 'reject');
    expect(rejected.asked).toEqual(['write_canvas_file']);
    expect(existsSync(join(h.project, '.dad'))).toBe(false);
  }, 180_000);
});
