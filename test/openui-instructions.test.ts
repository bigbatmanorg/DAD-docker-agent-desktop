// Roadmap milestone 14 step 5: the generated openui-lang reference, the presentation policy and the
// staging of the built-in agents' `_dad/` instruction files (docs/GENERATIVE-UI.md section 8).
// Numbers are the roadmap's acceptance list.
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterAll, describe, expect, test, vi } from 'vitest';

vi.mock('@neutralinojs/lib', () => {
  const fail = new Proxy({}, { get: () => async () => { throw new Error('no native host in tests'); } });
  return { filesystem: fail, os: fail, app: fail, events: fail, init: () => {}, window: fail, computer: fail, clipboard: fail };
});

import { builtinCalls, parseBlock } from '../src/client/openui-text.ts';
import { splitResponse } from '../src/client/openui-split.ts';
import { estimateTokens, EXAMPLES, openuiAppsPrompt, openuiPrompt } from '../src/openui/prompt.ts';
import { ACTIONS, COMPONENT_NAMES, componentTable } from '../src/openui/registry.ts';
import { DAD_FILES, PLAIN_POLICY, stageAgents, type StageOps } from '../src/runtime/staging.ts';
import { sourceProblems } from '../src/runtime/app-canvas.ts';

const dad = (name: string) => readFileSync(resolve('resources/agents/_dad', name), 'utf8');

describe('openui-lang.md', () => {
  test('(22) equals a fresh generation (run npm run gen:openui) and fits the budget with the policy', () => {
    expect(dad('openui-lang.md'), 'resources/agents/_dad/openui-lang.md is stale: run npm run gen:openui').toBe(openuiPrompt());
    expect(estimateTokens(dad('openui-lang.md') + dad('presentation.md'))).toBeLessThanOrEqual(4000);
  });

  test('the app canvas guide (bridge/canvasapp.md, milestone 21) equals a fresh generation and has only the tool sections', () => {
    const guide = readFileSync(resolve('bridge/canvasapp.md'), 'utf8');
    expect(guide, 'bridge/canvasapp.md is stale: run npm run gen:openui').toBe(openuiAppsPrompt());
    // Milestone 25: the glue rule, the steps and one complete example come before OpenUI's tool sections.
    expect(guide.split('\n').filter((l) => l.startsWith('## '))).toEqual([
      '## The one rule', '## Steps', '## Complete example (canvas `folder-files`)', '## Tools',
      '## Built-in Functions', '## Query — Live Data Fetching', '## Mutation — Write Operations', '## Action — Button Behavior',
    ]);
    expect(estimateTokens(guide)).toBeLessThanOrEqual(2500);
  });

  test('milestone 25 (GUI finding F6): check_canvas\'s component table equals a fresh generation from the registry', () => {
    const table = JSON.parse(readFileSync(resolve('bridge/openui-components.json'), 'utf8')) as Record<string, [string, string[]][]>;
    expect(table, 'bridge/openui-components.json is stale: run npm run gen:openui').toEqual(componentTable());
    expect(Object.keys(table)).toEqual(COMPONENT_NAMES);
    expect(table.Card![1]).toEqual(['variant', ['card', 'sunk', 'clear']]);
  });

  test('milestone 26 (GUI finding G2): check_canvas\'s list of @functions equals the ones the parser evaluates', () => {
    const calls = JSON.parse(readFileSync(resolve('bridge/openui-calls.json'), 'utf8')) as string[];
    expect(calls, 'bridge/openui-calls.json is stale: run npm run gen:openui').toEqual(builtinCalls());
    expect(calls).toEqual(expect.arrayContaining(['Round', 'Each', 'Run', 'Count', 'Sum', 'Set', 'ToAssistant']));
    expect(calls).not.toContain('String');
    expect(calls).not.toContain('Query');
  });

  test('milestone 25: the guide\'s example program parses with no problems and reads only keys its script prints', () => {
    const guide = readFileSync(resolve('bridge/canvasapp.md'), 'utf8');
    const blocks = [...guide.matchAll(/```(\w*)\n([\s\S]*?)```/g)].map((m) => m[2]!);
    const script = blocks.find((b) => b.includes('# /// dad-tool'))!;
    const program = blocks.find((b) => b.startsWith('root = '))!;
    const parsed = parseBlock(program);
    expect(sourceProblems(parsed)).toEqual([]);
    const printed = /json\.dumps\(\{(.*)\}\)\)/.exec(script)![1]!.match(/"(\w+)":/g)!.map((k) => k.slice(1, -2));
    const read = [...program.matchAll(/\bfiles\.(\w+)/g)].map((m) => m[1]!);
    for (const k of read) expect(printed, k).toContain(k);
    expect(guide).toContain('tools: [canvas/files]');
    // GUI finding F1: the dev model tested its script with shell at a guessed path.
    expect(guide).toContain('Do not run or test the script yourself (no shell, no python command): `check_canvas` runs it and shows its real output.');
  });

  test.each(['assistant.md', 'team-lead.md'])('%s sends live data to an app canvas, built by the canvas team (milestones 21 and 26)', (file) => {
    // The dev model typed the counts into a document canvas (milestone 21); since milestone 26 the
    // canvas team builds it (test/canvas-team.test.ts pins the transfer).
    expect(dad(file)).toContain('do not compute the data; the app fetches it when the user opens it');
    // GUI finding F2 (milestone 25): "make me an app I can refresh" became a local web app.
    expect(dad(file)).toContain('When the user asks for an app, artifact, dashboard, monitor or widget they can open and refresh (not code for the project in this folder), or when a canvas should show live data');
  });

  test('(23) names every registered component and action, and no other', () => {
    const text = dad('openui-lang.md');
    for (const name of COMPONENT_NAMES) expect(text, name).toMatch(new RegExp(`(^|\\n)${name}\\(`));
    const called = new Set([...text.matchAll(/(?<![@\w])([A-Z][A-Za-z]*)\(/g)].map((m) => m[1]!));
    // Syntax, not components: Action([...]) groups steps; TypeName and SomeComp are the syntax rules' placeholders.
    for (const s of ['Action', 'TypeName', 'SomeComp']) called.delete(s);
    expect([...called].filter((c) => !COMPONENT_NAMES.includes(c as never))).toEqual([]);
    const steps = new Set([...text.matchAll(/@([A-Za-z]+)\(/g)].map((m) => m[1]!));
    expect([...steps].sort()).toEqual(['OpenUrl', 'ToAssistant']);
    expect(ACTIONS).toEqual(['continue_conversation', 'open_url']);
  });

  test("DAD's examples are fenced the way the splitter reads them and parse without errors", () => {
    for (const ex of EXAMPLES) {
      const blocks = splitResponse(ex).filter((s) => s.kind === 'openui');
      expect(blocks).toHaveLength(1);
      const b = blocks[0]!;
      if (b.kind !== 'openui') throw new Error('not a block');
      expect(b.closed).toBe(true);
      const r = parseBlock(b.source);
      expect(r.root?.typeName).toBe('Stack');
      expect(r.meta.errors).toEqual([]);
      expect(r.meta.unresolved ?? []).toEqual([]);
    }
  });
});

describe('built-in agent files', () => {
  test('the user-facing roots read their role text, the reference and the policy, in that order; specialists read their own files without OpenUI text', () => {
    const a = readFileSync(resolve('resources/agents/assistant.yaml'), 'utf8');
    const t = readFileSync(resolve('resources/agents/team.yaml'), 'utf8');
    expect(a).toContain('instruction_file: [_dad/assistant.md, _dad/computer-use.md, _dad/openui-lang.md, _dad/presentation.md]');
    expect(t).toContain('instruction_file: [_dad/team-lead.md, _dad/openui-lang.md, _dad/presentation.md]');
    expect(a).not.toMatch(/^\s+instruction:/m);
    // coder, reviewer, researcher: their own files (milestone 18 moved the text out), no OpenUI text;
    // docker-agent refuses `instruction` next to `instruction_file`.
    expect(t).not.toMatch(/^\s+instruction:/m);
    expect(t).toContain('instruction_file: [_dad/coder.md, _dad/computer-use.md]');
    expect(t).toContain('instruction_file: [_dad/reviewer.md]');
    expect(t).toContain('instruction_file: [_dad/researcher.md, _dad/computer-use.md]');
    expect(dad('assistant.md')).toMatch(/^You are a capable, concise assistant/);
    expect(dad('team-lead.md')).toMatch(/^You lead a small team/);
    for (const f of DAD_FILES) expect(existsSync(resolve('resources/agents/_dad', f)), f).toBe(true);
  });
});

// Staging on real folders under .work/, with Node's file system in place of the platform's.
const root = (() => {
  mkdirSync(resolve('.work'), { recursive: true });
  return mkdtempSync(join(resolve('.work'), 'stage-test-'));
})();
afterAll(() => rmSync(root, { recursive: true, force: true }));

const nodeOps: StageOps = {
  async remove(p) { rmSync(p, { recursive: true, force: true }); },
  async move(a, b) { renameSync(a, b); },
  async sleep() {},
  async isDirectory(p) { return existsSync(p) && statSync(p).isDirectory(); },
  async list(d) { return readdirSync(d, { withFileTypes: true }).map((e) => ({ name: e.name, path: join(d, e.name), isFile: e.isFile() })); },
  async mkdirp(p) { mkdirSync(p, { recursive: true }); },
  async writeText(p, t) { writeFileSync(p, t); },
  async copyFile(a, b) { copyFileSync(a, b); },
  async fetchText(p) { return readFileSync(join(resolve('resources'), p), 'utf8'); },
};

function folders(name: string) {
  const base = join(root, name);
  const g = join(base, 'global');
  const p = join(base, 'project');
  mkdirSync(g, { recursive: true });
  mkdirSync(p, { recursive: true });
  return { stage: join(base, 'staged'), g, p };
}

describe('stageAgents', () => {
  test('(23) a start stages the built-in YAML with instruction_file and the _dad/ files', async () => {
    const f = folders('builtin');
    const staged = await stageAgents(f.stage, f.g, f.p, { ops: nodeOps });
    expect(staged.map((s) => `${s.name}:${s.source}`)).toEqual(['assistant:built-in', 'builder:built-in', 'team:built-in']);
    expect(readdirSync(f.stage).sort()).toEqual(['_dad', 'assistant.yaml', 'builder.yaml', 'team.yaml']);
    expect(readFileSync(join(f.stage, 'assistant.yaml'), 'utf8')).toBe(readFileSync(resolve('resources/agents/assistant.yaml'), 'utf8'));
    for (const n of DAD_FILES) expect(readFileSync(join(f.stage, '_dad', n), 'utf8'), n).toBe(dad(n));
  });

  test('(24) global and project agent files are staged byte-identical; _dad/ is staged anyway', async () => {
    const f = folders('custom');
    const own = 'agents:\n  root:\n    model: auto\n    instruction: "Mine."\r\n';
    writeFileSync(join(f.g, 'helper.yaml'), own);
    writeFileSync(join(f.p, 'local.yml'), own + '# project\n');
    await stageAgents(f.stage, f.g, f.p, { ops: nodeOps });
    expect(readFileSync(join(f.stage, 'helper.yaml'), 'utf8')).toBe(own);
    expect(readFileSync(join(f.stage, 'local.yaml'), 'utf8')).toBe(own + '# project\n');
    expect(readdirSync(join(f.stage, '_dad')).sort()).toEqual([...DAD_FILES].sort());
  });

  test('(25) a global assistant.yaml with its own instruction replaces the built-in one byte-identical and names no OpenUI text', async () => {
    const f = folders('replaced');
    const own = 'agents:\n  root:\n    model: auto\n    instruction: |\n      Only my words.\n';
    writeFileSync(join(f.g, 'assistant.yaml'), own);
    const staged = await stageAgents(f.stage, f.g, f.p, { ops: nodeOps });
    expect(staged.find((s) => s.name === 'assistant')?.source).toBe('global');
    expect(readFileSync(join(f.stage, 'assistant.yaml'), 'utf8')).toBe(own);
  });

  test('instructions off: the reference is empty and the policy asks for plain Markdown; the role files stay', async () => {
    const f = folders('off');
    await stageAgents(f.stage, f.g, f.p, { ops: nodeOps, instructions: false });
    expect(readFileSync(join(f.stage, '_dad', 'openui-lang.md'), 'utf8')).toBe('');
    expect(readFileSync(join(f.stage, '_dad', 'presentation.md'), 'utf8')).toBe(PLAIN_POLICY);
    expect(PLAIN_POLICY.trim().split('\n')).toHaveLength(2);
    expect(readFileSync(join(f.stage, '_dad', 'assistant.md'), 'utf8')).toBe(dad('assistant.md'));
    // Staging again with them on replaces the folder.
    await stageAgents(f.stage, f.g, f.p, { ops: nodeOps });
    expect(readFileSync(join(f.stage, '_dad', 'openui-lang.md'), 'utf8')).toBe(dad('openui-lang.md'));
  });

  test('a missing shipped file fails the staging and leaves no partial folder', async () => {
    const f = folders('broken');
    const ops = { ...nodeOps, fetchText: async (p: string) => (p.includes('_dad') ? Promise.reject(new Error('HTTP 404')) : nodeOps.fetchText(p)) };
    await expect(stageAgents(f.stage, f.g, f.p, { ops })).rejects.toThrow(/HTTP 404/);
    expect(readdirSync(join(root, 'broken'))).not.toContain(expect.stringMatching(/staged/));
  });
});
