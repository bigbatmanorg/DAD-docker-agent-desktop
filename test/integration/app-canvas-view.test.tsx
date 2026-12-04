// @vitest-environment jsdom
// Roadmap 0.8 milestone 21: the app canvas of app-canvas.test.ts opened in AppView, with every
// tool call going through the real `dad-bridge canvas-call` and real uv scripts (no docker-agent:
// apps call DAD's own tools). Nothing runs before Allow; after Allow the table shows the script's
// output; the button's Mutation asks and then writes a file in the folder; an edited app.openui
// asks again before anything runs.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { APP, MAIN, SAVE_NOTE, WORD_COUNT } from './fixtures/app-canvas.ts';

vi.mock('../../src/platform/fs.ts', async (orig) => {
  const fs = await import('node:fs');
  return {
    ...(await orig<typeof import('../../src/platform/fs.ts')>()),
    readText: async (p: string) => fs.readFileSync(p, 'utf8'),
    writeText: async (p: string, t: string) => fs.writeFileSync(p, t),
    mkdirp: async (p: string) => void fs.mkdirSync(p, { recursive: true }),
    exists: async (p: string) => fs.existsSync(p),
  };
});
const helperCalls: string[] = [];
/** The JSON line of each helper call, to replay one (GUI finding F7). */
const helperReqs: string[] = [];
// Helper calls still running: a query's refetch can outlive the test, and on Windows its Python
// holds files the cleanup would delete.
const running = new Set<Promise<string>>();
vi.mock('../../src/runtime/agent-ops.ts', async (orig) => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const cp = await import('node:child_process');
  return {
    ...(await orig<typeof import('../../src/runtime/agent-ops.ts')>()),
    canvasRead: async (_b: string, root: string, p: string) => new Uint8Array(fs.readFileSync(path.join(root, ...p.split('/')))),
    // The real helper: one JSON line on stdin, events on stdout, as the app's spawnHelper uses it.
    canvasCall: async (_b: string, base: object, tool: string, args: object, cwd: string, canvasDir = "", scriptSha256 = "") => {
      helperCalls.push(tool);
      const line = JSON.stringify({ ...base, tool, args, cwd, canvasDir, scriptSha256 });
      helperReqs.push(line);
      const call = new Promise<string>((ok, fail) => {
        const p = cp.spawn(path.resolve(process.env.DAD_BRIDGE!), ['canvas-call']);
        let out = '';
        p.stdout.on('data', (d) => (out += d));
        p.on('error', fail);
        p.on('close', () => ok(out));
        p.stdin.end(line + "\n");
      });
      running.add(call);
      const r = await call.finally(() => running.delete(call));
      const ev = JSON.parse(r.trim().split('\n').pop()!) as { event: string; output?: string; message?: string };
      if (ev.event !== 'done') throw new Error(ev.message);
      return ev.output!;
    },
  };
});
vi.mock('../../src/log.ts', () => ({ log: async () => {} }));
vi.mock('@neutralinojs/lib', () => {
  const fail = new Proxy({}, { get: () => async () => { throw new Error('no native host in tests'); } });
  return { filesystem: fail, os: fail, app: fail, events: fail, init: () => {}, window: fail, computer: fail, clipboard: fail };
});

import { parseCanvasFront } from '../../src/runtime/canvas.ts';
import type { CanvasInfo } from '../../src/stores/canvas.ts';
import { AppView } from '../../src/ui/canvas/AppView.tsx';
import { ConfirmHost } from '../../src/ui/kit/confirm.tsx';

let uv = '';
try {
  uv = execFileSync(process.platform === 'win32' ? 'where' : 'which', ['uv'], { encoding: 'utf8' }).split(/\r?\n/)[0]!.trim();
} catch {
  uv = '';
}

describe.skipIf(!process.env.DAD_BRIDGE || !uv)('app canvas: the app with the real helper and uv', () => {
  let root = '';
  let home = '';
  let folder = '';
  let canvas: CanvasInfo;

  beforeAll(() => {
    root = mkdtempSync(join(resolve('.work'), 'it-appview-'));
    home = join(root, 'home');
    folder = join(root, 'proj with space');
    const dir = join(home, 'canvas', 'words');
    mkdirSync(dir, { recursive: true });
    mkdirSync(join(home, 'tools', 'text'), { recursive: true });
    mkdirSync(folder);
    writeFileSync(join(dir, 'CANVAS.md'), MAIN);
    writeFileSync(join(dir, 'app.openui'), APP);
    writeFileSync(join(home, 'tools', 'text', 'word_count.py'), WORD_COUNT);
    writeFileSync(join(home, 'tools', 'text', 'save_note.py'), SAVE_NOTE);
    writeFileSync(join(home, '.env'), '');
    writeFileSync(join(folder, 'a b.md'), 'one two three\n');
    writeFileSync(join(folder, 'c.md'), 'four five\n');
    const front = parseCanvasFront(MAIN);
    canvas = { layer: 'global', name: 'words', dir, title: front.title, description: front.description, kind: front.kind, fields: front.fields, modified: 1, files: ['CANVAS.md', 'app.openui'] };
  });
  afterAll(async () => {
    cleanup();
    await Promise.allSettled([...running]);
    if (root) rmSync(root, { recursive: true, force: true });
  });

  // The pinned uv of the app lives in DAD_HOME; here the one on PATH stands in for it.
  const show = () => render(
    <>
      <AppView canvas={canvas} bridge="b" home={home} folder={folder} onChat={() => {}} />
      <ConfirmHost />
    </>,
  );

  it('asks for its tools, shows the script output, asks for the change, and asks again after an edit', async () => {
    const tools = await import('../../src/provision/tools.ts');
    vi.spyOn(tools, 'pinnedToolPath').mockReturnValue(uv);
    show();
    const card = await screen.findByRole('region', { name: 'Tool grant' });
    expect(screen.getByText('Files: 0')).toBeTruthy();
    expect(helperCalls).toEqual([]);
    fireEvent.click(within(card).getByRole('button', { name: 'Allow these tools for this canvas' }));
    await screen.findByText('Files: 2', undefined, { timeout: 120_000 });
    expect(screen.getByText('a b.md')).toBeTruthy();
    expect(screen.getByText('c.md')).toBeTruthy();
    expect(helperCalls).toEqual(['text/word_count']);
    expect(JSON.parse(readFileSync(join(home, 'canvas-grants.json'), 'utf8'))[canvas.dir].tools).toEqual(['text/word_count', 'text/save_note']);

    fireEvent.click(screen.getByRole('button', { name: 'Save note' }));
    const dlg = await screen.findByRole('dialog');
    expect(within(dlg).getByText('Run text/save_note?')).toBeTruthy();
    expect(existsSync(join(folder, 'note.txt'))).toBe(false);
    fireEvent.click(within(dlg).getByRole('button', { name: 'Run' }));
    await waitFor(() => expect(existsSync(join(folder, 'note.txt'))).toBe(true), { timeout: 120_000 });
    expect(readFileSync(join(folder, 'note.txt'), 'utf8')).toBe('counted');
    await waitFor(() => expect(helperCalls).toEqual(['text/word_count', 'text/save_note', 'text/word_count']), { timeout: 120_000 });
    cleanup();

    writeFileSync(join(canvas.dir, 'app.openui'), APP.replace('Files: ', 'Markdown files: '));
    helperCalls.length = 0;
    show();
    const again = await screen.findByRole('region', { name: 'Tool grant' });
    expect(within(again).getByText('This app changed since you allowed its tools')).toBeTruthy();
    expect(screen.getByText('Markdown files: 0')).toBeTruthy();
    await act(async () => {});
    expect(helperCalls).toEqual([]);
  }, 300_000);

  it('milestone 25: runs the canvas\'s own script from its tools/ folder, and an edited script asks again', async () => {
    const tools = await import('../../src/provision/tools.ts');
    vi.spyOn(tools, 'pinnedToolPath').mockReturnValue(uv);
    cleanup(); // the first test ends with its app still shown
    await Promise.allSettled([...running]);
    const dir = join(home, 'canvas', 'own');
    mkdirSync(join(dir, 'tools'), { recursive: true });
    const main = MAIN.replace('[text/word_count, text/save_note]', '[canvas/word_count]');
    writeFileSync(join(dir, 'CANVAS.md'), main);
    writeFileSync(join(dir, 'app.openui'), APP.replaceAll('text/word_count', 'canvas/word_count').replace(/\nsave = .*/, '').replace(', Button("Save note", Action([@Run(save), @Run(counts)]))', ''));
    writeFileSync(join(dir, 'tools', 'word_count.py'), WORD_COUNT);
    const front = parseCanvasFront(main);
    const own: CanvasInfo = { ...canvas, name: 'own', dir, fields: front.fields };
    const view = () => render(<><AppView canvas={own} bridge="b" home={home} folder={folder} onChat={() => {}} /><ConfirmHost /></>);
    helperCalls.length = 0;
    view();
    fireEvent.click(within(await screen.findByRole('region', { name: 'Tool grant' })).getByRole('button', { name: 'Allow these tools for this canvas' }));
    await screen.findByText('Files: 2', undefined, { timeout: 120_000 });
    expect(helperCalls).toEqual(['canvas/word_count']);
    cleanup();
    writeFileSync(join(dir, 'tools', 'word_count.py'), WORD_COUNT.replace('Words per', 'Word count per'));
    // GUI finding F7: the same call after the edit (an app left open) is refused by the helper, not run.
    const replay = spawnSync(resolve(process.env.DAD_BRIDGE!), ['canvas-call'], { input: `${helperReqs.at(-1)}\n`, encoding: 'utf8' });
    expect(JSON.parse(replay.stdout.trim().split('\n').pop()!)).toMatchObject({ event: 'error', message: 'canvas/word_count changed since the user allowed this app; open the app again to allow the new version' });
    helperCalls.length = 0;
    view();
    expect(within(await screen.findByRole('region', { name: 'Tool grant' })).getByText('This app changed since you allowed its tools')).toBeTruthy();
    await act(async () => {});
    expect(helperCalls).toEqual([]);
  }, 300_000);
});
