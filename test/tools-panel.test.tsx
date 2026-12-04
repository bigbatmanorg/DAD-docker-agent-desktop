// @vitest-environment jsdom
// Roadmap 0.8 milestone 17: the Script tools section of the Agents screen.
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

const files = new Map<string, string>();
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
  exists: async (p: string) => files.has(p) || dirsOf().has(p),
  readText: async (p: string) => files.get(p) ?? '',
  writeText: async (p: string, t: string) => void files.set(p, t),
  mkdirp: async () => {},
  remove: async (p: string) => {
    for (const k of [...files.keys()]) if (k === p || k.startsWith(`${p}/`)) files.delete(k);
  },
  isDirectory: async (p: string) => dirsOf().has(p),
  list: async (d: string) => {
    const all = dirsOf();
    const names = new Set([...files.keys(), ...all].filter((p) => p.startsWith(`${d}/`)).map((p) => p.slice(d.length + 1).split('/')[0]!));
    return [...names].map((n) => ({ name: n, path: `${d}/${n}`, isFile: files.has(`${d}/${n}`), isDirectory: all.has(`${d}/${n}`) }));
  },
}));
vi.mock('../src/log.ts', () => ({ log: async () => {} }));
vi.mock('@neutralinojs/lib', () => {
  const fail = new Proxy({}, { get: () => async () => { throw new Error('no native host in tests'); } });
  return { filesystem: fail, os: fail, app: fail, events: fail, init: () => {}, window: fail, computer: fail, clipboard: fail };
});

import { useAgents } from '../src/stores/agents.ts';
import { useRuntime } from '../src/stores/runtime.ts';
import { ConfirmHost } from '../src/ui/kit/confirm.tsx';
import { ToolsPanel } from '../src/ui/agents/ToolsPanel.tsx';

const TOOL = '# /// script\n# dependencies = ["httpx"]\n# ///\n\n# /// dad-tool\n# {"description": "Count words", "parameters": {"type": "object"}}\n# ///\nprint(1)\n';

beforeEach(() => {
  files.clear();
  files.set('/h/tools/text/group.json', '{"description":"Text helpers"}');
  files.set('/h/tools/text/count.py', TOOL);
  const config = { agents: [{ Name: 'root', toolsets: [{ type: 'mcp', command: 'dad-mcp', args: ['script-tools', '--group', 'text'] }] }] };
  useRuntime.setState({ folder: '/f', projects: { '/f': { state: 'running', api: { getAgentConfig: async () => config } as never, agents: [{ name: 'assistant', source: 'built-in', path: 'a', description: '' }], projectDir: '/p', stopped: null } } });
  useAgents.setState({ folder: '/f', controls: { '/f': { home: '/h', folder: '/f', projectDir: '/p', bridge: 'b', runtime: 'r', restart: async () => null } }, projectAgents: {} });
});
afterEach(cleanup);

test('lists groups, tools, dependencies and users; shows the script; Delete asks', async () => {
  const prompts: string[] = [];
  render(<><ToolsPanel onBuilder={(p) => prompts.push(p)} /><ConfirmHost /></>);
  const group = await screen.findByRole('region', { name: 'Group text' });
  expect(group.textContent).toContain('Text helpers');
  await waitFor(() => expect(group.textContent).toContain('used by assistant'));
  expect(screen.getByLabelText('Tool count').textContent).toMatch(/Count words.*httpx/);
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'count' })));
  expect(screen.getByLabelText('Script of text/count').textContent).toContain('print(1)');
  fireEvent.click(screen.getByRole('button', { name: 'Change count with builder' }));
  expect(prompts).toEqual(['Change the script tool `count` in group `text`: ']);
  fireEvent.click(screen.getByRole('button', { name: 'Delete tool count' }));
  expect(files.has('/h/tools/text/count.py')).toBe(true);
  await act(async () => fireEvent.click(await screen.findByRole('button', { name: 'Delete' })));
  await waitFor(() => expect(files.has('/h/tools/text/count.py')).toBe(false));
  await waitFor(() => expect(screen.getByText('No tools in this group.')).toBeTruthy());
});

test('no groups: a hint to ask the builder', async () => {
  files.clear();
  render(<ToolsPanel onBuilder={() => {}} />);
  expect(await screen.findByText(/No script tools yet/)).toBeTruthy();
});

test('reads the tools again when the runtime restarts (after Apply)', async () => {
  files.clear();
  render(<ToolsPanel onBuilder={() => {}} />);
  await screen.findByText(/No script tools yet/);
  files.set('/h/tools/web/title.py', TOOL);
  const p = useRuntime.getState().projects['/f']!;
  act(() => useRuntime.setState({ projects: { '/f': { ...p, api: { getAgentConfig: async () => ({}) } as never } } }));
  expect(await screen.findByRole('region', { name: 'Group web' })).toBeTruthy();
});
