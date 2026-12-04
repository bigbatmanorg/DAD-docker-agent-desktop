// @vitest-environment jsdom
// Roadmap 0.5 milestone 12: the Skills panel of the Agents screen: list, read, edit, create.
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

const files = new Map<string, string>();
const written: { path: string; text: string }[] = [];
let listed: { name: string; description: string; forked: boolean; path?: string }[] = [];
vi.mock('../src/platform/fs.ts', async (orig) => ({
  ...(await orig<typeof import('../src/platform/fs.ts')>()),
  exists: async (p: string) => files.has(p) || p === '/h/engine/../x' || [...files.keys()].some((k) => k.startsWith(`${p}/`)) || p.endsWith('staged') || p.endsWith('.yaml'),
  fileSize: async (p: string) => files.get(p)?.length ?? 0,
  readText: async (p: string) => files.get(p) ?? '',
  mkdirp: async () => {},
  writeText: async (p: string, t: string) => void (files.set(p, t), written.push({ path: p, text: t })),
}));
vi.mock('../src/platform/env.ts', async (orig) => ({ ...(await orig<typeof import('../src/platform/env.ts')>()), getEnv: async () => '/home/u' }));
vi.mock('../src/runtime/agent-ops.ts', async (orig) => ({
  ...(await orig<typeof import('../src/runtime/agent-ops.ts')>()),
  engineRun: async () => ({ runtime: '/r', configDir: '/c', dataDir: '/d', cacheDir: '/k', envFile: '', env: {}, dir: '/f' }),
  listSkills: async () => JSON.stringify([{ agent: 'root', skills: listed }]),
}));
vi.mock('@neutralinojs/lib', () => {
  const fail = new Proxy({}, { get: () => async () => { throw new Error('no native host in tests'); } });
  return { filesystem: fail, os: fail, app: fail, events: fail, init: () => {}, window: fail, computer: fail, clipboard: fail };
});

import { SkillsPanel } from '../src/ui/agents/SkillsPanel.tsx';

const control = { home: '/h', folder: '/work/proj', projectDir: '/p', bridge: '/b', runtime: '/r', restart: async () => null } as never;
const DEPLOY = '/work/proj/.agents/skills/deploy/SKILL.md';
const REMOTE = '/h/engine/cache/skills/abc/review/SKILL.md';

beforeEach(() => {
  files.clear();
  written.length = 0;
  files.set(DEPLOY, '---\r\nname: deploy\r\ndescription: Ship it\r\nx-owner: ops\r\n---\r\n\r\n# Deploy\r\n\r\nRun **checks** first.\r\n');
  files.set(REMOTE, '---\nname: review\ndescription: Review code\n---\nBody\n');
  listed = [
    { name: 'deploy', description: 'Ship it', forked: false, path: DEPLOY },
    { name: 'review', description: 'Review code', forked: true, path: REMOTE },
  ];
  Object.assign(window, { NL_PID: '7', NL_OS: 'Linux' });
});
afterEach(cleanup);

const config = { agents: [{ Name: 'root', skills: true as const }] };

describe('Skills panel', () => {
  test('lists, shows frontmatter (unknown keys too) and Markdown; a remote copy is read-only', async () => {
    render(<SkillsPanel agent="mine" config={config} control={control} />);
    expect(screen.getByText(/skills from local folders/)).toBeTruthy();
    await act(async () => fireEvent.click(screen.getByRole('button', { name: /Show skills/ })));
    const list = await screen.findByRole('list', { name: 'Skills of root' });
    expect(list.textContent).toContain('this folder');
    expect(list.textContent).toContain('runs as a sub-agent');
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Skill deploy' })));
    const view = await screen.findByRole('group', { name: 'SKILL.md of deploy' });
    expect(view.textContent).toContain('x-owner');
    expect(view.querySelector('strong')?.textContent).toBe('checks');
    expect(screen.getByRole('button', { name: 'Edit SKILL.md' })).toBeTruthy();
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Skill review' })));
    await screen.findByRole('group', { name: 'SKILL.md of review' });
    expect(screen.queryByRole('button', { name: 'Edit SKILL.md' })).toBeNull();
    expect(screen.getByText(/cached copy of a remote skill/)).toBeTruthy();
  });
  test('edit keeps CRLF and lists again', async () => {
    render(<SkillsPanel agent="mine" config={config} control={control} />);
    await act(async () => fireEvent.click(screen.getByRole('button', { name: /Show skills/ })));
    await act(async () => fireEvent.click(await screen.findByRole('button', { name: 'Skill deploy' })));
    fireEvent.click(await screen.findByRole('button', { name: 'Edit SKILL.md' }));
    const area = screen.getByLabelText('SKILL.md text') as HTMLTextAreaElement;
    expect(area.value).not.toContain('\r');
    fireEvent.change(area, { target: { value: area.value.replace('Ship it', 'Ship it safely') } });
    await act(async () => fireEvent.click(screen.getByRole('button', { name: /Save skill/ })));
    await waitFor(() => expect(written).toHaveLength(1));
    expect(written[0]!.path).toBe(DEPLOY);
    expect(written[0]!.text).toContain('description: Ship it safely\r\n');
    expect(written[0]!.text).not.toMatch(/[^\r]\n/);
  });
  test('new skill in the folder; name checks', async () => {
    render(<SkillsPanel agent="mine" config={config} control={control} />);
    await act(async () => fireEvent.click(screen.getByRole('button', { name: /Show skills/ })));
    fireEvent.click(await screen.findByRole('button', { name: /New skill/ }));
    fireEvent.change(screen.getByLabelText('Skill name'), { target: { value: 'deploy' } });
    fireEvent.change(screen.getByLabelText('Skill description'), { target: { value: 'Notes' } });
    expect(screen.getByText(/already a skill named deploy/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Skill name'), { target: { value: 'notes' } });
    listed = [...listed, { name: 'notes', description: 'Notes', forked: false, path: '/work/proj/.agents/skills/notes/SKILL.md' }];
    await act(async () => fireEvent.click(screen.getByRole('button', { name: /Create skill/ })));
    await waitFor(() => expect(written).toHaveLength(1));
    expect(written[0]).toEqual({ path: '/work/proj/.agents/skills/notes/SKILL.md', text: '---\nname: notes\ndescription: Notes\n---\n\n# notes\n\nDescribe when and how the agent uses this skill.\n' });
    await screen.findByRole('group', { name: 'SKILL.md of notes' });
  });
  test('an agent without skills says so', () => {
    render(<SkillsPanel agent="mine" config={{ agents: [{ Name: 'root' }] }} control={control} />);
    expect(screen.getByText(/uses no skills/)).toBeTruthy();
  });
});
