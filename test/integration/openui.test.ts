// Roadmap milestone 14 (docs/GENERATIVE-UI.md): generative UI against the real docker-agent.
// Step 5 fact check: the built-in agents staged with their `_dad/` instruction files load, and the
// role text, the openui-lang reference and the presentation policy reach the model as one system
// message, in that order; with the instructions off the plain policy does. `check-agent` resolves
// `instruction_file` next to the checked file.
import { spawn } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TurnController } from '../../src/client/turn.ts';
import { PLAIN_POLICY } from '../../src/runtime/staging.ts';
import { haveRuntime, startHarness, waitFor, type Harness } from './harness.ts';

type Body = { messages?: { role: string; content?: unknown }[] };
const dad = (name: string) => readFileSync(resolve('resources/agents/_dad', name), 'utf8');

function checkAgent(file: string, home: string): Promise<{ event: string; message?: string }> {
  return new Promise((ok, fail) => {
    const p = spawn(resolve(process.env.DAD_BRIDGE!), ['check-agent'], { stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '';
    p.stdout!.on('data', (d) => (out += String(d)));
    p.on('error', fail);
    p.on('exit', () => {
      try {
        ok(JSON.parse(out.trim().split('\n').pop()!));
      } catch (e) {
        fail(new Error(`bad output ${out}: ${e}`));
      }
    });
    p.stdin!.end(JSON.stringify({
      runtime: resolve(process.env.DAD_RUNTIME!), file,
      configDir: join(home, 'engine', 'config'), dataDir: join(home, 'engine', 'data'), cacheDir: join(home, 'engine', 'cache'),
    }) + '\n');
  });
}

/** A folder staged like stageAgents does it: the built-in YAML files and `_dad/`. */
function stagedBuiltIns(dir: string, instructions: boolean): string {
  mkdirSync(join(dir, '_dad'), { recursive: true });
  for (const f of ['assistant.yaml', 'team.yaml']) cpSync(resolve('resources/agents', f), join(dir, f));
  for (const f of ['assistant.md', 'team-lead.md', 'openui-lang.md', 'presentation.md']) cpSync(resolve('resources/agents/_dad', f), join(dir, '_dad', f));
  if (!instructions) {
    writeFileSync(join(dir, '_dad', 'openui-lang.md'), '');
    writeFileSync(join(dir, '_dad', 'presentation.md'), PLAIN_POLICY);
  }
  return dir;
}

describe.skipIf(!haveRuntime)('OpenUI instructions of the built-in agents', () => {
  let work: string;
  let on: Harness;
  beforeAll(async () => {
    mkdirSync(resolve('.work'), { recursive: true });
    work = mkdtempSync(join(resolve('.work'), 'it-openui-'));
    const env = { DAD_MEMORY_DB: join(work, 'memory.db') };
    on = await startHarness({ name: 'openui-on', agentsFrom: stagedBuiltIns(join(work, 'on'), true), env });
  }, 60_000);
  afterAll(async () => {
    await on?.close();
    rmSync(work, { recursive: true, force: true });
  }, 30_000);

  async function systemPrompt(h: Harness, agentId: string): Promise<string> {
    const s = await h.api.createSession({ working_dir: h.project });
    const t = new TurnController(h.api, s.id!);
    const from = h.model.requests.length;
    await t.start({ agentId, messages: [{ role: 'user', content: 'hello' }] });
    await waitFor(() => !t.active, 30_000, 'turn end');
    await t.finished;
    expect(t.state.status).toBe('finished');
    const body = h.model.requests.slice(from).map((r) => r.body as Body)
      .find((b) => !JSON.stringify(b.messages).includes('generates concise, descriptive titles'));
    return (body?.messages ?? []).filter((m) => m.role === 'system').map((m) => String(m.content)).join('\n');
  }

  it('fact: the staged built-in agents load (sub-folder _dad/ is not an agent)', async () => {
    const names = (await on.api.listAgents()).map((a) => a.name).sort();
    expect(names).toEqual(['assistant', 'team']);
  });

  it('fact: role text, reference and policy reach the model in that order (assistant and team lead)', async () => {
    for (const [agent, role] of [['assistant', 'assistant.md'], ['team', 'team-lead.md']] as const) {
      const sys = await systemPrompt(on, agent);
      const joined = [dad(role), dad('openui-lang.md'), dad('presentation.md')].join('\n\n');
      expect(sys, agent).toContain(joined.trim());
      expect(sys.indexOf('openui-lang interfaces')).toBeGreaterThan(sys.indexOf(dad(role).split('\n')[0]!));
      expect(sys.indexOf('How to present your answers')).toBeGreaterThan(sys.indexOf('## Component Signatures'));
    }
  }, 90_000);

  it('fact: with the instructions off the plain policy reaches the model and no reference', async () => {
    const off = await startHarness({ name: 'openui-off', model: on.model, agentsFrom: stagedBuiltIns(join(work, 'off'), false), env: { DAD_MEMORY_DB: join(work, 'memory.db') } });
    try {
      const sys = await systemPrompt(off, 'assistant');
      expect(sys).toContain(dad('assistant.md').trim());
      expect(sys).toContain(PLAIN_POLICY.trim());
      expect(sys).not.toContain('Component Signatures');
    } finally {
      await off.close();
    }
  }, 90_000);

  it('fact: check-agent resolves instruction_file next to the checked file and fails without it', async () => {
    const dir = join(work, 'check');
    stagedBuiltIns(dir, true);
    expect(await checkAgent(join(dir, 'assistant.yaml'), on.home)).toEqual({ event: 'done' });
    const bare = join(work, 'check-bare');
    mkdirSync(bare, { recursive: true });
    cpSync(resolve('resources/agents/assistant.yaml'), join(bare, 'assistant.yaml'));
    const r = await checkAgent(join(bare, 'assistant.yaml'), on.home);
    expect(r.event).toBe('error');
    expect(r.message).toMatch(/instruction_file "_dad\/assistant.md"/);
  }, 30_000);
});
