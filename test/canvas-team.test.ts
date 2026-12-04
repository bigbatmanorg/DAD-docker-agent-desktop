// Roadmap milestone 26: the canvas agent team. The three agents are one generated block in both
// built-in files (`npm run gen:agents`), `assistant` and the `team` lead name `canvas` as a
// sub-agent, and the canvas agents have the canvas tools only (no filesystem, no shell).
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { CANVAS_TEAM, canvasTeamBlock } from '../src/runtime/canvas-team.ts';
import { DAD_FILES } from '../src/runtime/staging.ts';

const file = (f: string) => readFileSync(`resources/agents/${f}`, 'utf8');

/** The lines of one agent entry (`  <name>:` up to the next entry or the end of `agents:`). */
function entry(text: string, name: string): string {
  const lines = text.split('\n');
  const start = lines.indexOf(`  ${name}:`);
  expect(start, name).toBeGreaterThan(0);
  const end = lines.findIndex((l, i) => i > start && (/^ {2}[a-z][\w-]*:$/.test(l) || /^\S/.test(l)));
  return lines.slice(start, end < 0 ? undefined : end).join('\n');
}

describe.each([['assistant.yaml', ['canvas']], ['team.yaml', ['coder', 'reviewer', 'researcher', 'canvas']]] as const)('%s', (f, subs) => {
  test('holds the generated canvas team block unchanged (npm run gen:agents)', () => {
    expect(file(f), `${f} is stale: run npm run gen:agents`).toContain(canvasTeamBlock());
  });
  test('the root names its sub-agents, canvas among them', () => {
    const root = entry(file(f), 'root');
    expect(root).toContain(`    sub_agents:\n${subs.map((s) => `      - ${s}\n`).join('')}`);
  });
  test.each(CANVAS_TEAM.map((a) => a.name))('%s has the canvas tools only', (name) => {
    const e = entry(file(f), name);
    expect([...e.matchAll(/- type: (\w+)/g)].map((m) => m[1])).toEqual(['mcp']);
    expect(e).toContain('args: [canvas-tools]');
    expect(e).not.toMatch(/type: (filesystem|shell|fetch|memory)/);
  });
});

test('the lead hands work to the two specialists; their texts are staged', () => {
  expect(entry(file('assistant.yaml'), 'canvas')).toContain('    sub_agents:\n      - canvas-backend\n      - canvas-frontend\n');
  for (const a of CANVAS_TEAM) {
    for (const f of a.instructions) {
      expect(DAD_FILES as readonly string[], f).toContain(f);
      // The mock model picks a sub-agent's scenario by [[name]] in its system text.
      expect(readFileSync(`resources/agents/_dad/${f}`, 'utf8')).not.toContain('[[');
    }
  }
});

test.each(['assistant.md', 'team-lead.md'])('%s transfers app canvases to canvas instead of building them', (f) => {
  const t = readFileSync(`resources/agents/_dad/${f}`, 'utf8');
  expect(t).toContain('When the user asks for an app, artifact, dashboard, monitor or widget they can open and refresh (not code for the project in this folder)');
  expect(t).toContain('transfer it to `canvas` with `transfer_task`');
  expect(t).toContain('Do not build the app yourself');
  expect(t).not.toContain('first call the `app_canvas_guide` tool');
});
