// Roadmap 0.8 milestone 18 and rule 9: the built-in agent files let only memory saving, web search,
// staging a rule (decided by the user on 2026-12-04) and the look-only browser and desktop tools
// run without asking, named one by one (no wildcard), and refuse
// the arguments that would make those tools fetch or write.
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { LOOK_ONLY_DENY, LOOK_ONLY_TOOLS } from '../src/runtime/computer-use.ts';
import { CANVAS_FILE_DENY } from '../src/runtime/canvas.ts';

function rules(file: string): { allow: string[]; deny: string[] } {
  const text = readFileSync(`resources/agents/${file}`, 'utf8');
  const block = text.slice(text.indexOf('\npermissions:\n'));
  const list = (key: string) => {
    const m = block.match(new RegExp(`\\n  ${key}:\\n((?: {4}- .*\\n)+)`));
    return m ? m[1]!.trim().split('\n').map((l) => l.replace(/^\s*- /, '').replace(/^"(.*)"$/, '$1')) : [];
  };
  return { allow: list('allow'), deny: list('deny') };
}

const NEVER = /click|fill|type|press|open|launch|close|clipboard|eval|cookie|storage|wait|scroll|select|set_value|batch|sandbox|tab_new|tab_switch/;

describe.each(['assistant.yaml', 'team.yaml'])('%s', (file) => {
  test('allows memory saving, web search, staging a rule and exactly the look-only tools', () => {
    const { allow } = rules(file);
    // check_canvas: milestone 25, decided by the user on 2026-12-04 (it runs only a canvas's own Query scripts).
    expect(allow).toEqual(['add_memory', 'update_memory', 'web_search', 'stage_instruction', 'check_canvas', ...LOOK_ONLY_TOOLS]);
    for (const name of allow) {
      expect(name).not.toMatch(/[*?[]/);
      expect(name).not.toMatch(NEVER);
    }
  });
  test('refuses the arguments that would fetch or write, and file-tool writes into a canvas (milestone 25)', () => {
    expect(rules(file).deny).toEqual([...LOOK_ONLY_DENY, ...CANVAS_FILE_DENY]);
  });
});

test.each([['assistant.yaml', 1], ['team.yaml', 2]])('%s: web search next to the agents that read the web (milestone 19)', (file, n) => {
  const text = readFileSync(`resources/agents/${file}`, 'utf8');
  expect(text.match(/- type: mcp\n {8}command: dad-mcp\n {8}args: \[web-search\]\n/g)).toHaveLength(n);
});

test('the builder file allows nothing of the browser or the desktop', () => {
  expect(readFileSync('resources/agents/builder.yaml', 'utf8')).not.toMatch(/agent_browser_|desktop_/);
});

test('the builder has the canvas tools (milestone 21); canvas writes and deletes still ask, check_canvas does not (milestone 25)', () => {
  const text = readFileSync('resources/agents/builder.yaml', 'utf8');
  expect(text).toMatch(/- type: mcp\n {8}command: dad-mcp\n {8}args: \[canvas-tools\]\n/);
  expect(rules('builder.yaml').allow.filter((t) => /canvas/.test(t))).toEqual(['check_canvas']);
});

describe.each(['assistant.yaml', 'team.yaml'])('%s browser and desktop entries', (file) => {
  test('run only the pinned copies and keep their tool names', () => {
    const text = readFileSync(`resources/agents/${file}`, 'utf8');
    const entries = [...text.matchAll(/- type: mcp\n((?: {8}.*\n)+)/g)].map((m) => m[1]!).filter((e) => /command: agent-(browser|desktop)/.test(e));
    expect(entries.length).toBeGreaterThan(0);
    for (const e of entries) {
      expect(e).toMatch(/version: "false"/); // docker-agent never downloads its own copy
      expect(e).not.toMatch(/^ {8}name:/m); // a toolset name would prefix every tool name
      expect(e).toMatch(/defer: true/);
    }
  });
});

// GUI finding F3 (milestone 25): the dev model wrote a canvas script with write_file into
// <folder>/.dad/canvas. The deny rules use docker-agent's glob (case-insensitive, "*" and "?" match
// path separators too; pkg/permissions matchGlob), here as the same anchored regular expression.
test('the canvas deny rules match canvas paths on both systems and leave other paths alone', () => {
  const glob = (g: string) => new RegExp(`^${g.replace(/[.+^${}()|\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`, 'is');
  const re = (tool: string, arg: string) => ({ test: (v: string) => CANVAS_FILE_DENY.filter((r) => r.startsWith(`${tool}:${arg}=`)).some((r) => glob(r.slice(`${tool}:${arg}=`.length)).test(v)) });
  // The second real run tested the script with shell inside the canvas folder ("cd …/.dad/canvas/… && python3 …").
  for (const [tool, arg] of [['write_file', 'path'], ['edit_file', 'path'], ['shell', 'cmd']] as const) {
    const r = re(tool, arg);
    for (const p of ['/home/u/proj/.dad/canvas/sysmon/tools/a.py', '.dad/canvas/x/app.openui', '/home/u/.dad/canvas/x/CANVAS.md', 'C:\\Users\\A B\\.dad\\canvas\\x\\tools\\a.py', '/P/.DAD/Canvas/x/a.py', 'cd /p/.dad/canvas/sysmon && python3 tools/a.py\n']) expect(r.test(p), `${tool} ${p}`).toBe(true);
    for (const p of ['/home/u/proj/src/canvas/draw.ts', '/home/u/proj/.dad/AGENTS.md', '/home/u/proj/canvas.md', 'npm run build']) expect(r.test(p), `${tool} ${p}`).toBe(false);
  }
  // Finding F8 (sixth real run): the model fixed a check_canvas problem with edit_file on
  // "global/system-monitor/app.openui", a path without .dad/canvas. app.openui is a canvas-only file.
  for (const tool of ['write_file', 'edit_file']) {
    for (const p of ['global/system-monitor/app.openui', 'C:\\x\\APP.OPENUI']) expect(re(tool, 'path').test(p), `${tool} ${p}`).toBe(true);
    expect(re(tool, 'path').test('/home/u/proj/app.openui.md')).toBe(false);
  }
});
