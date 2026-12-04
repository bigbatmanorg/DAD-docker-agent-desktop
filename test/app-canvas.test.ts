// Roadmap milestone 21 step 3: the pure part of app canvas (src/runtime/app-canvas.ts).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { parseBlock } from '../src/client/openui-text.ts';
import { appHash, appToolProvider, appToolUse, grantFor, MIN_REFRESH_MS, parseGrants, parseToolList, toolResult } from '../src/runtime/app-canvas.ts';

const app = readFileSync(join(__dirname, 'fixtures', 'openui', 'app.openui'), 'utf8');

describe('tool list', () => {
  test('reads the frontmatter list, with quotes, without brackets, and reports bad entries', () => {
    expect(parseToolList('[text/word_count, "web/web_search"]')).toEqual({ tools: ['text/word_count', 'web/web_search'], problems: [] });
    expect(parseToolList("text/word_count, 'text/word_count'")).toEqual({ tools: ['text/word_count'], problems: [] });
    expect(parseToolList(undefined)).toEqual({ tools: [], problems: [] });
    const r = parseToolList('[word_count, ../x/y, Text/A]');
    expect(r.tools).toEqual([]);
    expect(r.problems).toHaveLength(3);
    expect(r.problems[0]).toContain('"word_count" is not a tool');
  });

  test('a program reads with Query tools and changes with Mutation tools; unlisted and computed names are problems', () => {
    expect(appToolUse(parseBlock(app), ['text/word_count', 'text/save_note'])).toEqual({ reads: ['text/word_count'], changes: ['text/save_note'], problems: [] });
    const both = parseBlock('a = Query("t/x", {}, {})\nb = Mutation("t/x", {})\nroot = Stack([])');
    expect(appToolUse(both, ['t/x'])).toEqual({ reads: [], changes: ['t/x'], problems: [] });
    const bad = parseBlock('$n = "t/x"\na = Query($n, {}, {})\nb = Mutation("t/y", {})\nroot = Stack([])');
    expect(appToolUse(bad, ['t/x']).problems).toEqual(['a: the tool name must be written as a string', 'b: "t/y" is not in this canvas\'s tools list']);
  });
});

describe('hash and grants', () => {
  test('the hash changes with the program and the tool list, not with the list order', async () => {
    const h = await appHash(['a/b', 'c/d'], app);
    expect(h).toMatch(/^[0-9a-f]{64}$/);
    expect(await appHash(['c/d', 'a/b'], app)).toBe(h);
    expect(await appHash(['a/b'], app)).not.toBe(h);
    expect(await appHash(['a/b', 'c/d'], app + ' ')).not.toBe(h);
  });

  test('milestone 25: the hash covers the canvas\'s own scripts; without any it is the 0.8.0 hash', async () => {
    const h = await appHash(['canvas/stats'], app, { stats: 'print(1)' });
    expect(await appHash(['canvas/stats'], app, { stats: 'print(2)' })).not.toBe(h);
    expect(await appHash(['canvas/stats'], app, { stats: 'print(1)' })).toBe(h);
    // Grants given by 0.8.0 stay valid for apps without canvas tools.
    expect(await appHash(['a/b'], app, {})).toBe(await appHash(['a/b'], app));
  });

  test('grants hold only for the same hash; a broken file is no grants', () => {
    const g = parseGrants(JSON.stringify({ '/c/a': { hash: 'h1', tools: ['a/b', 3], allowChanges: true, at: 't' }, '/c/b': { hash: 2 } }));
    expect(g).toEqual({ '/c/a': { hash: 'h1', tools: ['a/b'], allowChanges: true, at: 't' } });
    expect(grantFor(g, '/c/a', 'h1')?.allowChanges).toBe(true);
    expect(grantFor(g, '/c/a', 'h2')).toBeNull();
    expect(parseGrants('{nope')).toEqual({});
    expect(parseGrants('[]')).toEqual({});
  });

  test('tool output is JSON when it is JSON', () => {
    expect(toolResult('{"a":1}\n')).toEqual({ a: 1 });
    expect(toolResult('[1]')).toEqual([1]);
    expect(toolResult('{not json')).toBe('{not json');
    expect(toolResult('12 words')).toBe('12 words');
  });
});

describe('tool provider', () => {
  function setup(o: { allowChanges?: boolean; answer?: boolean } = {}) {
    let t = 1_000;
    const log: string[] = [];
    const p = appToolProvider({
      tools: ['t/read', 't/write'], changes: ['t/write'], allowChanges: o.allowChanges ?? false,
      call: async (tool, args) => (log.push(`call ${tool} ${JSON.stringify(args)}`), '{"ok":true}'),
      ask: async (tool) => (log.push(`ask ${tool}`), o.answer ?? true),
      now: () => t,
      wait: async (ms) => {
        log.push(`wait ${ms}`);
        t += ms;
      },
    });
    return { p, log, advance: (ms: number) => (t += ms) };
  }

  test('reads run without asking; the same read again within 10 s waits for the rest', async () => {
    const { p, log, advance } = setup();
    expect(await p['t/read']!({ a: 1 })).toEqual({ ok: true });
    advance(4_000);
    await p['t/read']!({ a: 1 });
    await p['t/read']!({ a: 2 });
    expect(log).toEqual(['wait 0', 'call t/read {"a":1}', `wait ${MIN_REFRESH_MS - 4_000}`, 'call t/read {"a":1}', 'wait 0', 'call t/read {"a":2}']);
  });

  test('a change asks first; refused, nothing runs; after a change the next read starts at once', async () => {
    const { p, log } = setup();
    await p['t/read']!({});
    await p['t/write']!({ x: 1 });
    await p['t/read']!({});
    expect(log).toEqual(['wait 0', 'call t/read {}', 'ask t/write', 'call t/write {"x":1}', 'wait 0', 'call t/read {}']);
    const no = setup({ answer: false });
    await expect(no.p['t/write']!({})).rejects.toThrow('You did not allow this change.');
    expect(no.log).toEqual(['ask t/write']);
  });

  test('with "allow changes" a change runs without asking; unlisted tools are not in the map', async () => {
    const { p, log } = setup({ allowChanges: true });
    await p['t/write']!({});
    expect(log).toEqual(['call t/write {}']);
    expect(Object.keys(p)).toEqual(['t/read', 't/write']);
  });
});
