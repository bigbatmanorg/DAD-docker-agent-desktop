// @vitest-environment jsdom
// Roadmap 0.8 milestone 20: the Canvases screen — list, main page, a link to the second document,
// back, a refused link that leaves the canvas, an inline image, and Change with agent.
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

const files = new Map<string, string | Uint8Array>();
const dirsOf = () => {
  const d = new Set<string>();
  for (const f of files.keys()) {
    const parts = f.split('/');
    for (let i = 1; i < parts.length; i++) d.add(parts.slice(0, i).join('/'));
  }
  return d;
};
vi.mock('../src/platform/fs.ts', async (orig) => ({
  ...(await orig<typeof import('../src/platform/fs.ts')>()),
  modifiedAt: async () => 1,
  remove: async (p: string) => {
    for (const k of [...files.keys()]) if (k === p || k.startsWith(`${p}/`)) files.delete(k);
  },
  list: async (d: string) => {
    const all = dirsOf();
    const names = new Set([...files.keys(), ...all].filter((p) => p.startsWith(`${d}/`)).map((p) => p.slice(d.length + 1).split('/')[0]!));
    return [...names].map((n) => ({ name: n, path: `${d}/${n}`, isFile: files.has(`${d}/${n}`), isDirectory: all.has(`${d}/${n}`) }));
  },
}));
const reads: string[] = [];
vi.mock('../src/runtime/agent-ops.ts', async (orig) => ({
  ...(await orig<typeof import('../src/runtime/agent-ops.ts')>()),
  canvasRead: async (_b: string, root: string, path: string) => {
    reads.push(`${root}/${path}`);
    const v = files.get(`${root}/${path}`);
    if (v === undefined) throw new Error(`cannot read ${path}`);
    return typeof v === 'string' ? new TextEncoder().encode(v) : v;
  },
  openInFolder: vi.fn(async () => {}),
}));
vi.mock('../src/log.ts', () => ({ log: async () => {} }));
vi.mock('@neutralinojs/lib', () => {
  const fail = new Proxy({}, { get: () => async () => { throw new Error('no native host in tests'); } });
  return { filesystem: fail, os: fail, app: fail, events: fail, init: () => {}, window: fail, computer: fail, clipboard: fail };
});

import { useAgents } from '../src/stores/agents.ts';
import { useCanvasView } from '../src/stores/canvases.ts';
import { useConversations } from '../src/stores/conversations.ts';
import { useRuntime } from '../src/stores/runtime.ts';
import { CanvasesScreen } from '../src/ui/canvases/CanvasesScreen.tsx';
import { openCanvasHref } from '../src/ui/canvases/open.ts';
import { ConfirmHost } from '../src/ui/kit/confirm.tsx';

const MAIN = '---\ntitle: Onboarding\ndescription: How to start\n---\n# Onboarding\n\nRead [Setup](docs/setup.md), see ![arch](img/a.png), or [escape](../other/CANVAS.md).\n';

beforeEach(() => {
  files.clear();
  reads.length = 0;
  files.set('/h/canvases/onboarding/CANVAS.md', MAIN);
  files.set('/h/canvases/onboarding/docs/setup.md', '# Setup\r\n\r\nBack to [main](../CANVAS.md#onboarding).\r\n');
  files.set('/h/canvases/onboarding/img/a.png', new Uint8Array([0x89, 0x50, 0x4e, 0x47]));
  files.set('/f/.dad/canvases/notes/CANVAS.md', '# Notes');
  useRuntime.setState({ folder: '/f', projects: { '/f': { state: 'running', api: {} as never, agents: [{ name: 'assistant', source: 'built-in', path: 'a', description: '' }], projectDir: '/p', stopped: null } } });
  useAgents.setState({ view: 'canvases', folder: '/f', app: { bridge: 'b', home: '/h' } as never, controls: { '/f': { home: '/h', folder: '/f', projectDir: '/p', bridge: 'b', runtime: 'r', restart: async () => null } }, projectAgents: {} });
  useCanvasView.getState().close();
});
afterEach(cleanup);

test('lists both layers, opens a canvas, follows a link, goes back, refuses a link out, shows the image', async () => {
  render(<><CanvasesScreen /><ConfirmHost /></>);
  const list = await screen.findByRole('navigation', { name: 'Canvas list' });
  await waitFor(() => expect(within(list).getAllByRole('button')).toHaveLength(2));
  expect(list.textContent).toMatch(/notes.*this folder/);
  expect(list.textContent).toMatch(/Onboarding.*global.*How to start/);
  fireEvent.click(within(list).getByRole('button', { name: 'Canvas Onboarding' }));
  const doc = await screen.findByLabelText('Document CANVAS.md');
  expect(doc.querySelector('h1')!.id).toBe('canvas-onboarding');
  expect(doc.textContent).not.toContain('description:'); // frontmatter is not shown
  await waitFor(() => expect(doc.querySelector('img')?.getAttribute('src')).toBe('data:image/png;base64,iVBORw=='));
  // The tree lists the documents.
  expect(screen.getByRole('navigation', { name: 'Canvas documents' }).textContent).toMatch(/docs.*setup\.md.*img.*a\.png.*Main page/s);

  fireEvent.click(screen.getByText('Setup'));
  const second = await screen.findByLabelText('Document docs/setup.md');
  expect(second.textContent).toContain('Back to main');
  expect(screen.getByRole('navigation', { name: 'Breadcrumb' }).textContent).toMatch(/Onboarding.*docs.*setup\.md/);
  fireEvent.click(screen.getByRole('button', { name: 'Back' }));
  const main = await screen.findByLabelText('Document CANVAS.md');
  fireEvent.click(within(main).getByText('escape'));
  expect((await screen.findByRole('alert')).textContent).toContain('leaves the canvas folder');
  expect(reads.some((r) => r.includes('other'))).toBe(false);
  fireEvent.click(screen.getByRole('button', { name: 'Forward' }));
  await screen.findByLabelText('Document docs/setup.md');
});

test('a link written as canvas:<name>/<doc> (no layer, no extension) opens that document', async () => {
  files.set('/h/canvases/onboarding/CANVAS.md', '# Onboarding\n\nSee [setup](canvas:onboarding/docs/setup).\n');
  useCanvasView.getState().go({ layer: null, name: 'onboarding', path: 'CANVAS.md', anchor: null }, true);
  render(<CanvasesScreen />);
  const main = await screen.findByLabelText('Document CANVAS.md');
  fireEvent.click(within(main).getByText('setup'));
  await screen.findByLabelText('Document docs/setup.md');
  expect(useCanvasView.getState().place).toMatchObject({ layer: 'global', name: 'onboarding', path: 'docs/setup.md' });
  expect(screen.getByRole('navigation', { name: 'Breadcrumb' }).textContent).toMatch(/^onboarding.*docs.*setup\.md.*global$/);
});

test('a canvas: link from a chat opens the screen there; Change with agent starts a chat with one line', async () => {
  const createSession = vi.fn(async () => 'chat-1');
  const setDraft = vi.fn();
  useConversations.setState({ createSession, setDraft } as never);
  useAgents.setState({ view: 'chats' });
  expect(openCanvasHref('canvas:global/onboarding/docs/setup.md')).toBe(true);
  expect(useAgents.getState().view).toBe('canvases');
  render(<CanvasesScreen />);
  await screen.findByLabelText('Document docs/setup.md');
  fireEvent.click(screen.getByRole('button', { name: /Change with agent/ }));
  await waitFor(() => expect(setDraft).toHaveBeenCalledWith('chat-1', { text: 'Change canvas `onboarding` (global layer): ', files: [] }));
  expect(createSession).toHaveBeenCalledWith('/f', 'assistant');
  expect(useAgents.getState().view).toBe('chats');
  expect(openCanvasHref('canvas:global/../x')).toBe(false);
});

test('the approval card of a canvas write shows where and the diff against the current file', async () => {
  const { ToolArgs } = await import('../src/ui/chat/TimelineItems.tsx');
  const args = { canvas: 'onboarding', layer: 'global', path: 'docs/setup.md', text: '# Setup\n\nBack to [the start](../CANVAS.md#onboarding).\n' };
  render(<ToolArgs item={{ name: 'write_canvas_file', args, argsText: '', argsValid: true }} pending />);
  const changes = await screen.findByLabelText('Changes');
  expect(screen.getByText('global / onboarding / docs/setup.md')).toBeTruthy();
  expect(changes.textContent).toContain('- Back to [main](../CANVAS.md#onboarding).');
  expect(changes.textContent).toContain('+ Back to [the start](../CANVAS.md#onboarding).');
  expect(changes.textContent).toContain('  # Setup');
  cleanup();
  render(<ToolArgs item={{ name: 'write_canvas_file', args: { ...args, path: 'new.md' }, argsText: '', argsValid: true }} pending />);
  expect(await screen.findByText('New file.')).toBeTruthy();
  cleanup();
  // A model that sends `content` instead of `text` (seen with the dev model): the card says so.
  render(<ToolArgs item={{ name: 'write_canvas_file', args: { canvas: 'onboarding', layer: 'global', path: 'x.md', content: 'x' }, argsText: '', argsValid: true }} pending />);
  expect(screen.getByText('This call has no text, so it will fail.')).toBeTruthy();
  expect(screen.queryByLabelText('Changes')).toBeNull();
});
