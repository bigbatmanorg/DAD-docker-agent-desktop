// Roadmap 0.8 milestones 16 and 17: the builder agent with the real docker-agent and dad-mcp on
// PATH. A scripted model stages an agent with a local MCP server (checked by docker-agent and
// started before Apply), a key it needs, a skill and a script tool; none of these calls asks.
// Apply (src/runtime/builder.ts on Node's file system) writes the files; the new agent's
// MCP tools are then listed, the secret never appears in any output, the skill is found by
// docker-agent, and the published tool runs through `dad-mcp script-tools` (with uv when installed).
import { execFileSync, spawn } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { delimiter, dirname, join, resolve } from 'node:path';
import { buildSync } from 'esbuild';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TurnController } from '../../src/client/turn.ts';
import { applyItems, builderConfig, clearPending, readPending, type BuilderFs } from '../../src/runtime/builder.ts';
import { haveRuntime, startHarness, waitFor, type Harness } from './harness.ts';
import { startMockModelServer, type MockModelServer } from './mock-model-server.ts';

const nodeFs: BuilderFs = {
  exists: async (p) => existsSync(p),
  readText: async (p) => readFileSync(p, 'utf8'),
  writeText: async (p, t) => writeFileSync(p, t),
  mkdirp: async (p) => void mkdirSync(p, { recursive: true }),
  remove: async (p) => rmSync(p, { recursive: true, force: true }),
  isDirectory: async (p) => existsSync(p) && statSync(p).isDirectory(),
  list: async (p) => readdirSync(p, { withFileTypes: true }).map((e) => ({ name: e.name, path: join(p, e.name), isFile: e.isFile(), isDirectory: e.isDirectory() })),
};

const SECRET = 'builder-secret-value-0123456789';
let uv = '';
try {
  uv = execFileSync(process.platform === 'win32' ? 'where' : 'which', ['uv'], { encoding: 'utf8' }).split(/\r?\n/)[0]!.trim();
} catch {
  uv = '';
}

describe.skipIf(!haveRuntime)('builder agent', () => {
  let model: MockModelServer;
  let h: Harness;
  let fixtures: string;
  let server: string;
  let cfgPath: string;
  let paths: { root: string; home: string; project: string; agentsDir: string };

  const mcpYaml = () => [
    'agents:',
    '  root:',
    '    model: auto',
    '    description: Takes notes through the fixture server',
    '    instruction: Use the fixture tools.',
    '    toolsets:',
    '      - type: mcp',
    `        command: ${JSON.stringify(process.execPath)}`,
    `        args: [${JSON.stringify(server)}]`,
    '        env:',
    '          FIXTURE_TOKEN: ${env.FIXTURE_TOKEN}',
    '      - type: mcp',
    '        command: dad-mcp',
    '        args: [script-tools, --group, text]',
    '        defer: true',
    '',
  ].join('\n');
  const TOOL = [
    '# /// script', '# requires-python = ">=3.9"', '# dependencies = []', '# ///', '',
    '# /// dad-tool',
    '# {"description": "Count the words of a text", "parameters": {"type": "object", "properties": {"text": {"type": "string"}}, "required": ["text"]}}',
    '# ///',
    'import json, sys', 'print(len(json.load(sys.stdin)["text"].split()))', '',
  ].join('\n');
  const SKILL = '---\nname: release-notes\ndescription: Writes release notes in the house style\n---\nUse short lines.\n';

  beforeAll(async () => {
    fixtures = mkdtempSync(join(resolve('.work'), 'it-builder-fixture-'));
    server = join(fixtures, 'mcp server.mjs');
    buildSync({ entryPoints: [resolve('test/integration/mcp-server.ts')], bundle: true, platform: 'node', format: 'esm', outfile: server, logLevel: 'silent' });
    const agents = join(fixtures, 'agents');
    mkdirSync(join(agents, '_dad'), { recursive: true });
    cpSync(resolve('resources/agents/builder.yaml'), join(agents, 'builder.yaml'));
    cpSync(resolve('resources/agents/_dad/builder.md'), join(agents, '_dad', 'builder.md'));
    // An agent that already names the group the builder publishes into (deferred).
    writeFileSync(join(agents, 'counter.yaml'), 'agents:\n  root:\n    model: auto\n    description: Counts\n    instruction: Count.\n    toolsets:\n      - type: mcp\n        command: dad-mcp\n        args: [script-tools, --group, text]\n        defer: true\n');
    // dad-mcp: a copy of the helper, as the app makes it.
    const mcpDir = join(fixtures, 'mcp');
    execFileSync(resolve(process.env.DAD_BRIDGE!), ['copy-self', '--out', join(mcpDir, process.platform === 'win32' ? 'dad-mcp.exe' : 'dad-mcp')]);
    model = await startMockModelServer({
      scenarios: {
        'buildmcp': {
          steps: [
            { kind: 'tools', calls: [{ name: 'list_agents', args: {} }] },
            { kind: 'tools', calls: [{ name: 'stage_agent', args: { name: 'notetaker', layer: 'global', yaml: mcpYaml(), summary: 'New agent with the notes server' } }] },
            { kind: 'tools', calls: [{ name: 'need_secret', args: { name: 'FIXTURE_TOKEN', purpose: 'Token of the notes server' } }] },
            { kind: 'tools', calls: [{ name: 'need_secret', args: { name: 'NOTES_API_KEY', purpose: 'Key of the notes service' } }] },
            { kind: 'tools', calls: [{ name: 'list_toolsets', args: { name: 'notetaker', staged: true } }] },
            { kind: 'tools', calls: [{ name: 'stage_skill', args: { name: 'release-notes', location: 'folder', text: SKILL, summary: 'skill' } }] },
            { kind: 'tools', calls: [{ name: 'stage_group', args: { group: 'text', description: 'Text helpers' } }] },
            { kind: 'tools', calls: [{ name: 'stage_tool', args: { group: 'text', name: 'word_count', text: TOOL, summary: 'Counts words' } }] },
            { kind: 'tools', calls: [{ name: 'list_chats', args: {} }] },
            { kind: 'text', chunks: ['Staged: the notetaker agent, a skill and a tool. Click Apply.'] },
          ],
        },
        'trytool': {
          steps: [
            { kind: 'tools', calls: [{ name: 'try_tool', args: { group: 'text', name: 'word_count', args: { text: 'one two three' } } }] },
            { kind: 'text', chunks: ['Tried.'] },
          ],
        },
        'usetool': {
          steps: [
            { kind: 'tools', calls: [{ name: 'search_tool', args: { query: 'words' } }] },
            { kind: 'tools', calls: [{ name: 'add_tool', args: { name: 'word_count' } }] },
            { kind: 'tools', calls: [{ name: 'word_count', args: { text: 'one two three four five' } }] },
            { kind: 'text', chunks: ['Counted.'] },
          ],
        },
        'badagent': {
          steps: [
            { kind: 'tools', calls: [{ name: 'stage_agent', args: { name: 'broken', layer: 'global', yaml: 'agents:\n  root:\n    sub_agents: [nobody]\n', summary: 'x' } }] },
            { kind: 'text', chunks: ['Fixed later.'] },
          ],
        },
      },
    });
    h = await startHarness({
      name: 'builder', model, agentsFrom: agents, envText: `FIXTURE_TOKEN=${SECRET}\n`,
      prepare: (p) => {
        paths = p;
        cfgPath = join(p.root, 'builder-1', 'config.json');
        mkdirSync(dirname(cfgPath), { recursive: true });
        const cfg = builderConfig({
          home: p.home, folder: p.project, projectDir: join(p.home, 'projects', 'proj'), agentsDir: p.agentsDir, dir: join(p.root, 'builder-1'),
          userHome: join(p.root, 'user'), projectAgents: null, staged: [{ name: 'builder', source: 'built-in', path: '/agents/builder.yaml' }],
          runtime: resolve(process.env.DAD_RUNTIME!), envFile: join(p.home, '.env'), env: { DOCKER_AGENT_DEFAULT_MODEL: 'endpoint/mock-model' }, uv,
        });
        writeFileSync(cfgPath, JSON.stringify(cfg));
        return {
          DAD_MCP_DIR: mcpDir, DAD_BUILDER_CONFIG: cfgPath, DAD_TOOLS_DIR: join(p.home, 'tools'), DAD_UV: uv, DAD_ENV_FILE: join(p.home, '.env'),
          DAD_UV_CACHE: join(p.home, 'engine', 'uv-cache'), DAD_UV_PYTHON: join(p.home, 'engine', 'uv-python'),
        };
      },
    });
  }, 90_000);
  afterAll(async () => {
    await h?.close();
    await model?.close();
    if (fixtures) rmSync(fixtures, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }, 60_000);

  async function turn(text: string) {
    const s = await h.api.createSession({ working_dir: h.project });
    const t = new TurnController(h.api, s.id!);
    let asked = false;
    await t.start({ agentId: 'builder', messages: [{ role: 'user', content: text }] });
    await waitFor(() => t.state.status === 'waiting-approval' || !t.active, 60_000, 'approval or end');
    if (t.active) {
      asked = true;
      await t.approve('approve', { sessionId: [...t.state.approvals.keys()][0]! });
    }
    await t.finished;
    const responses = t.state.items.filter((i) => i.kind === 'tool').map((i) => i as unknown as { name: string; response: string | null });
    return { t, asked, responses };
  }

  const pendingDir = () => join(paths.root, 'builder-1', 'pending');
  const places = () => ({ home: paths.home, folder: paths.project, userHome: join(paths.root, 'user'), staged: [] });

  it('stages an agent with an MCP server, a key, a skill and a tool without asking', async () => {
    const r = await turn('[[buildmcp]] add the notes server');
    expect(r.asked).toBe(false);
    expect(r.t.state.status).toBe('finished');
    const by = (n: string) => r.responses.find((x) => x.name === n)?.response ?? '';
    expect(by('list_agents')).toContain('builder (built-in)');
    expect(by('stage_agent')).toContain('staged notetaker');
    expect(by('list_toolsets')).toContain('write_note');
    expect(by('list_chats')).toMatch(/\[\[buildmcp\]\]|\(untitled\)|- /);
    const state = await readPending(pendingDir(), places(), nodeFs);
    expect(state.problems).toEqual([]);
    expect(state.items.map((i) => `${i.change.kind}:${i.change.name}`).sort()).toEqual(['agent:notetaker', 'group:text', 'skill:release-notes', 'tool:word_count']);
    // FIXTURE_TOKEN is saved already: only the new key is asked for; no tool output carries a key.
    expect(by('need_secret')).toContain('already saved');
    expect(state.secrets).toEqual([{ name: 'NOTES_API_KEY', purpose: 'Key of the notes service' }]);
    expect(JSON.stringify(r.responses)).not.toContain(SECRET);
    // Nothing is written before Apply.
    expect(existsSync(join(paths.home, 'agents', 'notetaker.yaml'))).toBe(false);
  }, 180_000);

  it('a file docker-agent rejects is not staged and the model gets the reason', async () => {
    const r = await turn('[[badagent]] make a broken one');
    expect(r.asked).toBe(false);
    expect(r.responses.find((x) => x.name === 'stage_agent')?.response ?? '').toMatch(/rejected/);
    const state = await readPending(pendingDir(), places(), nodeFs);
    expect(state.items.some((i) => i.change.name === 'broken')).toBe(false);
  }, 120_000);

  it.skipIf(!uv)('try_tool asks first and runs the staged tool with uv', async () => {
    const r = await turn('[[trytool]]');
    expect(r.asked).toBe(true);
    expect((r.responses.find((x) => x.name === 'try_tool')?.response ?? '').trim()).toBe('3');
  }, 300_000);

  it('Apply writes the files; the agent lists its MCP tools, the key stays out of every output', async () => {
    const state = await readPending(pendingDir(), places(), nodeFs);
    await applyItems(state.items, nodeFs);
    await clearPending(pendingDir(), nodeFs);
    const agentFile = join(paths.home, 'agents', 'notetaker.yaml');
    expect(readFileSync(agentFile, 'utf8')).toBe(mcpYaml());
    expect(readFileSync(join(paths.project, '.agents', 'skills', 'release-notes', 'SKILL.md'), 'utf8')).toBe(SKILL);
    expect(JSON.parse(readFileSync(join(paths.home, 'tools', 'text', 'group.json'), 'utf8'))).toEqual({ description: 'Text helpers' });
    expect(readFileSync(join(paths.home, 'tools', 'text', 'word_count.py'), 'utf8')).toBe(TOOL);
    expect(existsSync(pendingDir())).toBe(false);

    const engine = {
      runtime: resolve(process.env.DAD_RUNTIME!), configDir: join(paths.home, 'engine', 'config'), dataDir: join(paths.home, 'engine', 'data'),
      cacheDir: join(paths.home, 'engine', 'cache'), envFile: join(paths.home, '.env'), dir: paths.project,
      env: { DOCKER_AGENT_DEFAULT_MODEL: 'endpoint/mock-model', DAD_MCP_DIR: join(fixtures, 'mcp'), DAD_TOOLS_DIR: join(paths.home, 'tools'), DAD_UV: uv },
    };
    const out = await new Promise<string>((ok) => {
      const p = spawn(resolve(process.env.DAD_BRIDGE!), ['toolsets'], { stdio: ['pipe', 'pipe', 'pipe'] });
      let s = '';
      p.stdout!.on('data', (d) => (s += String(d)));
      p.on('exit', () => ok(s));
      p.stdin!.end(JSON.stringify({ ...engine, file: agentFile }) + '\n');
    });
    expect(out).toContain('write_note');
    expect(out).toContain('search_tool'); // the deferred script tool group
    expect(out).not.toContain(SECRET);
    // docker-agent finds the skill in the folder.
    const skills = execFileSync(resolve(process.env.DAD_RUNTIME!), ['debug', 'skills', '--json', '--config-dir', engine.configDir, '--data-dir', engine.dataDir, '--cache-dir', engine.cacheDir, '--', resolve('resources/agents/assistant.yaml')], { cwd: paths.project, encoding: 'utf8', env: { ...process.env, TELEMETRY_ENABLED: 'false', DOCKER_AGENT_DEFAULT_MODEL: 'endpoint/mock-model' } });
    expect(skills).toContain('release-notes');
  }, 180_000);

  it.skipIf(!uv)('the published tool runs through dad-mcp script-tools', async () => {
    const out = await new Promise<string>((ok) => {
      const p = spawn(join(fixtures, 'mcp', process.platform === 'win32' ? 'dad-mcp.exe' : 'dad-mcp'), ['script-tools', '--group', 'text'], {
        cwd: paths.project, stdio: ['pipe', 'pipe', 'pipe'],
        env: { ...process.env, DAD_TOOLS_DIR: join(paths.home, 'tools'), DAD_UV: uv, DAD_UV_CACHE: join(paths.home, 'engine', 'uv-cache'), PATH: `${dirname(uv)}${delimiter}${process.env.PATH}` },
      });
      let s = '';
      p.stdout!.on('data', (d) => (s += String(d)));
      p.on('exit', () => ok(s));
      p.stdin!.end([
        '{"jsonrpc":"2.0","id":1,"method":"tools/list"}',
        '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"word_count","arguments":{"text":"a b c d"}}}',
      ].join('\n') + '\n');
    });
    expect(out).toContain('"name":"word_count"');
    // Python prints CRLF on Windows.
    expect(out).toMatch(/"text":"4(\\r)?\\n"/);
  }, 300_000);

  it.skipIf(!uv)('a new chat on an agent with the deferred group finds, adds and runs the tool after approval', async () => {
    const s = await h.api.createSession({ working_dir: h.project });
    const t = new TurnController(h.api, s.id!);
    const before = model.requests.length;
    await t.start({ agentId: 'counter', messages: [{ role: 'user', content: '[[usetool]] count' }] });
    let approvals = 0;
    while (t.active) {
      await waitFor(() => t.state.status === 'waiting-approval' || !t.active, 240_000, 'approval or end');
      if (!t.active) break;
      approvals++;
      await t.approve('approve', { sessionId: [...t.state.approvals.keys()][0]! });
      await waitFor(() => t.state.status !== 'waiting-approval' || !t.active, 30_000, 'resumed');
    }
    await t.finished;
    const tools = t.state.items.filter((i) => i.kind === 'tool').map((i) => i as unknown as { name: string; response: string | null });
    expect(tools.map((x) => x.name)).toEqual(['search_tool', 'add_tool', 'word_count']);
    expect(tools[2]!.response).toContain('5');
    expect(approvals).toBeGreaterThanOrEqual(1);
    // The first request with tools (the title request has none) offers only the deferred ones.
    const withTools = model.requests.slice(before).map((r) => (r.body as { tools?: { function?: { name?: string } }[] }).tools).find((x) => x?.length);
    const first = JSON.stringify(withTools!.map((x) => x.function?.name));
    expect(first).toContain('search_tool');
    expect(first).not.toContain('word_count');
  }, 300_000);
});
