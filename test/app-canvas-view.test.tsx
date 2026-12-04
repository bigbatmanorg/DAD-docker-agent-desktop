// @vitest-environment jsdom
// Roadmap 0.8 milestone 21 step 3/4: the app of an app canvas — the grant card, data after Allow,
// a change that asks, a changed program that asks again, problems with "Fix with agent", kept state.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

const files = new Map<string, string>();
vi.mock('../src/platform/fs.ts', async (orig) => ({
  ...(await orig<typeof import('../src/platform/fs.ts')>()),
  readText: async (p: string) => {
    const v = files.get(p);
    if (v === undefined) throw new Error('missing');
    return v;
  },
  writeText: async (p: string, t: string) => void files.set(p, t),
  exists: async (p: string) => [...files.keys()].some((k) => k === p || k.startsWith(`${p}/`)),
  mkdirp: async () => {},
}));
const calls: string[] = [];
vi.mock('../src/runtime/agent-ops.ts', async (orig) => ({
  ...(await orig<typeof import('../src/runtime/agent-ops.ts')>()),
  canvasRead: async (_b: string, root: string, path: string) => {
    const v = files.get(`${root}/${path}`);
    if (v === undefined) throw new Error(`cannot read ${path}`);
    return new TextEncoder().encode(v);
  },
  canvasCall: async (_b: string, base: { toolsDir: string }, tool: string, args: Record<string, unknown>, cwd: string, canvasDir?: string, scriptSha256?: string) => {
    calls.push(`${tool} ${JSON.stringify(args)} in ${cwd} tools ${base.toolsDir}${tool.startsWith('canvas/') ? ` canvas ${canvasDir} sha ${scriptSha256}` : ''}`);
    if (tool === 'text/word_count' || tool === 'canvas/stats') return JSON.stringify({ files: [{ path: 'a.md', words: 3 }, { path: 'b.md', words: 5 }] });
    return 'saved';
  },
}));
vi.mock('../src/log.ts', () => ({ log: async () => {} }));
vi.mock('@neutralinojs/lib', () => {
  const fail = new Proxy({}, { get: () => async () => { throw new Error('no native host in tests'); } });
  return { filesystem: fail, os: fail, app: fail, events: fail, init: () => {}, window: fail, computer: fail, clipboard: fail };
});

import type { CanvasInfo } from '../src/stores/canvas.ts';
import { AppView } from '../src/ui/canvas/AppView.tsx';
import { ConfirmHost } from '../src/ui/kit/confirm.tsx';

const app = readFileSync(join(__dirname, 'fixtures', 'openui', 'app.openui'), 'utf8').replace(', 1)', ')');
const DIR = '/h/canvas/words';
const canvas = (tools = '[text/word_count, text/save_note]', modified = 1): CanvasInfo => ({
  layer: 'global', name: 'words', dir: DIR, title: 'Word counts', description: '', kind: 'app', fields: { kind: 'app', tools }, modified, files: ['CANVAS.md', 'app.openui'],
});

function Show({ c = canvas(), onChat = () => {} }: { c?: CanvasInfo; onChat?: (t: string) => void }) {
  return (
    <>
      <AppView canvas={c} bridge="b" home="/h" folder="/f" onChat={onChat} />
      <ConfirmHost />
    </>
  );
}

beforeEach(() => {
  files.clear();
  calls.length = 0;
  files.set(`${DIR}/app.openui`, app);
});
afterEach(cleanup);

test('nothing runs before Allow; after Allow the query runs and the grant is stored', async () => {
  render(<Show />);
  const card = await screen.findByRole('region', { name: 'Tool grant' });
  expect(within(card).getByText('text/word_count').nextSibling?.textContent).toBe('reads data');
  expect(within(card).getByText('text/save_note').nextSibling?.textContent).toBe('changes things: asks each time');
  expect(screen.getByText('Files: 0')).toBeTruthy();
  expect(calls).toEqual([]);
  fireEvent.click(within(card).getByRole('button', { name: 'Allow these tools for this canvas' }));
  await screen.findByText('Files: 2');
  expect(screen.getByText('b.md')).toBeTruthy();
  expect(calls).toEqual(['text/word_count {"glob":"*.md"} in /f tools /h/tools']);
  expect(screen.queryByRole('region', { name: 'Tool grant' })).toBeNull();
  const grants = JSON.parse(files.get('/h/canvas-grants.json')!);
  expect(grants[DIR]).toMatchObject({ tools: ['text/word_count', 'text/save_note'], allowChanges: false });
  // Opened again: the grant holds, the query runs without a card.
  cleanup();
  calls.length = 0;
  render(<Show />);
  await screen.findByText('Files: 2');
  expect(screen.queryByRole('region', { name: 'Tool grant' })).toBeNull();
});

test('a change asks with its arguments; Cancel runs nothing, Run runs it and refetches', async () => {
  render(<Show />);
  fireEvent.click(await screen.findByRole('button', { name: 'Allow these tools for this canvas' }));
  await screen.findByText('Files: 2');
  fireEvent.click(screen.getByRole('button', { name: 'Save note' }));
  const dlg = await screen.findByRole('dialog');
  expect(within(dlg).getByText('Run text/save_note?')).toBeTruthy();
  expect(within(dlg).getByLabelText('Arguments').textContent).toContain('"text": "hello"');
  fireEvent.click(within(dlg).getByRole('button', { name: 'Cancel' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(calls.some((c) => c.startsWith('text/save_note'))).toBe(false);
  fireEvent.click(screen.getByRole('button', { name: 'Save note' }));
  fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Run' }));
  await waitFor(() => expect(calls).toContain('text/save_note {"text":"hello"} in /f tools /h/tools'));
  // @Run(counts) after the change reads again at once (no 10 s wait).
  await waitFor(() => expect(calls.filter((c) => c.startsWith('text/word_count')).length).toBe(2));
});

test('with "allow changes" a change runs without a dialog', async () => {
  render(<Show />);
  fireEvent.click(await screen.findByLabelText('Also run changes without asking'));
  fireEvent.click(screen.getByRole('button', { name: 'Allow these tools for this canvas' }));
  await screen.findByText('Files: 2');
  fireEvent.click(screen.getByRole('button', { name: 'Save note' }));
  await waitFor(() => expect(calls).toContain('text/save_note {"text":"hello"} in /f tools /h/tools'));
  expect(screen.queryByRole('dialog')).toBeNull();
});

test('an edited program or tool list asks again', async () => {
  render(<Show />);
  fireEvent.click(await screen.findByRole('button', { name: 'Allow these tools for this canvas' }));
  await screen.findByText('Files: 2');
  cleanup();
  calls.length = 0;
  files.set(`${DIR}/app.openui`, app.replace('Files: ', 'Markdown files: '));
  render(<Show />);
  const card = await screen.findByRole('region', { name: 'Tool grant' });
  expect(within(card).getByText('This app changed since you allowed its tools')).toBeTruthy();
  expect(calls).toEqual([]);
  cleanup();
  files.set(`${DIR}/app.openui`, app);
  render(<Show c={canvas('[text/word_count, text/save_note, web/web_search]')} />);
  expect(await screen.findByRole('region', { name: 'Tool grant' })).toBeTruthy();
});

test('milestone 25: a canvas tool runs from the canvas folder, and an edited script asks again', async () => {
  const own = app.replaceAll('text/word_count', 'canvas/stats');
  files.set(`${DIR}/app.openui`, own);
  files.set(`${DIR}/tools/stats.py`, 'print(1)\n');
  render(<Show c={canvas('[canvas/stats, text/save_note]')} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Allow these tools for this canvas' }));
  await screen.findByText('Files: 2');
  // GUI finding F7: the call carries the hash of the script the user allowed (the helper refuses another file).
  expect(calls).toEqual([`canvas/stats {"glob":"*.md"} in /f tools /h/tools canvas ${DIR} sha ${createHash('sha256').update('print(1)\n').digest('hex')}`]);
  cleanup();
  calls.length = 0;
  files.set(`${DIR}/tools/stats.py`, 'print(2)\n');
  render(<Show c={canvas('[canvas/stats, text/save_note]')} />);
  const card = await screen.findByRole('region', { name: 'Tool grant' });
  expect(within(card).getByText('This app changed since you allowed its tools')).toBeTruthy();
  expect(calls).toEqual([]);
});

test('an unlisted tool and a parse problem are listed; Fix with agent opens a chat with them', async () => {
  const onChat = vi.fn();
  render(<Show c={canvas('[text/word_count]')} onChat={onChat} />);
  const note = await screen.findByRole('note');
  expect(note.textContent).toContain('save: "text/save_note" is not in this canvas\'s tools list');
  // GUI finding: only an unlisted tool changes things, so there is no "run changes" choice to offer.
  expect(screen.queryByLabelText('Also run changes without asking')).toBeNull();
  fireEvent.click(within(note).getByRole('button', { name: /Fix with agent/ }));
  expect(onChat.mock.calls[0]![0]).toMatch(/^Ask `canvas` to fix the app canvas `words` \(global layer\)\. DAD reports:\n- save: "text\/save_note" is not in/);
  cleanup();
  files.set(`${DIR}/app.openui`, 'this is not openui');
  render(<Show />);
  expect((await screen.findByRole('note')).textContent).toContain('This app could not be shown');
});

test('the approval card of an app.openui write lists what keeps it from showing; a good program lists nothing', async () => {
  const { ToolArgs } = await import('../src/ui/chat/TimelineItems.tsx');
  const args = { canvas: 'words', layer: 'global', path: 'app.openui', text: 'x = TextContent("no root")' };
  render(<ToolArgs item={{ name: 'write_canvas_file', args, argsText: '', argsValid: true }} pending />);
  expect(screen.getByLabelText('Problems in the app').textContent).toContain('app.openui has no root = Stack(...) that DAD can show');
  cleanup();
  render(<ToolArgs item={{ name: 'write_canvas_file', args: { ...args, text: app }, argsText: '', argsValid: true }} pending />);
  expect(screen.queryByLabelText('Problems in the app')).toBeNull();
});

test('Save as canvas on a chat block writes an app canvas without tools and opens it; a taken name is refused', async () => {
  const { ResponseText } = await import('../src/ui/chat/ResponseText.tsx');
  const { ReplyContext } = await import('../src/openui/Renderer.tsx');
  const { TooltipProvider } = await import('../src/ui/kit/menu.tsx');
  const { useAgents } = await import('../src/stores/agents.ts');
  const { useCanvasView } = await import('../src/stores/canvas.ts');
  const { useConversations } = await import('../src/stores/conversations.ts');
  useAgents.setState({ view: 'chats', app: { bridge: 'b', home: '/h' } as never, projectAgents: {} });
  useConversations.setState({ open: { chat1: { folder: '/f' } as never } });
  const block = 'root = Stack([TextContent("Hello")])';
  const item = { id: 'a1', sessionId: 'chat1', attribution: 'explicit', agent: 'root', receivedAt: 1, kind: 'assistant', messageId: 'm1', text: `Here:\n\`\`\`openui-lang\n${block}\n\`\`\`\n`, reasoning: '', done: true } as never;
  render(
    <TooltipProvider>
      <ReplyContext.Provider value={{ chatId: 'chat1', latestReply: 'm:m1', turnActive: false }}>
        <ResponseText item={item} />
      </ReplyContext.Provider>
    </TooltipProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Save as canvas' }));
  const dlg = await screen.findByRole('dialog');
  expect((within(dlg).getByRole('radio', { name: 'This folder' }) as HTMLInputElement).disabled).toBe(true);
  fireEvent.change(within(dlg).getByLabelText('Title'), { target: { value: 'My Hello App' } });
  fireEvent.click(within(dlg).getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(files.get('/h/canvas/my-hello-app/app.openui')).toBe(`${block}\n`));
  expect(files.get('/h/canvas/my-hello-app/CANVAS.md')).toContain('kind: app\ntools: []\n');
  expect(useAgents.getState().view).toBe('canvas');
  expect(useCanvasView.getState().place).toMatchObject({ layer: 'global', name: 'my-hello-app' });
  // Again with the same title: refused, nothing overwritten.
  files.set('/h/canvas/my-hello-app/app.openui', 'kept');
  fireEvent.click(screen.getByRole('button', { name: 'Save as canvas' }));
  const again = await screen.findByRole('dialog');
  fireEvent.change(within(again).getByLabelText('Title'), { target: { value: 'My Hello App' } });
  fireEvent.click(within(again).getByRole('button', { name: 'Save' }));
  expect((await within(again).findByRole('alert')).textContent).toContain('There is already a canvas named “my-hello-app” there.');
  expect(files.get('/h/canvas/my-hello-app/app.openui')).toBe('kept');
});

test('form and $state values are kept per canvas and come back as the initial state', async () => {
  files.set(`${DIR}/app.openui`, '$name = "x"\nroot = Stack([Input("name", "Your name", "text", null, $name), TextContent("Hello " + $name)])');
  render(<Show c={canvas('[]')} />);
  await screen.findByText('Hello x');
  const input = screen.getByPlaceholderText('Your name');
  fireEvent.change(input, { target: { value: 'Ada' } });
  await screen.findByText('Hello Ada');
  await waitFor(() => expect([...files.keys()].some((k) => k.startsWith('/h/engine/canvas-state/'))).toBe(true), { timeout: 2000 });
  cleanup();
  render(<Show c={canvas('[]')} />);
  await screen.findByText('Hello Ada');
  await act(async () => {});
});
