// @vitest-environment jsdom
// Component tests (roadmap 0.3 milestone 1, item A6): Composer, ApprovalPanel, SessionList and the
// agent picker, with the store actions replaced by spies.
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { PendingApproval } from '../src/client/reducer.ts';
import type { SessionsResponse } from '../src/sdk/index.ts';
import { useConversations, type ConversationEntry } from '../src/stores/conversations.ts';
import { useRuntime } from '../src/stores/runtime.ts';
import { useSettings, DEFAULT_SETTINGS } from '../src/stores/settings.ts';
import { ChooseAgent, NewChatButton } from '../src/ui/chat/AgentPicker.tsx';
import { ApprovalPanel } from '../src/ui/chat/ApprovalPanel.tsx';
import { Composer } from '../src/ui/chat/Composer.tsx';
import { SessionList } from '../src/ui/chat/SessionList.tsx';
import { ConfirmHost } from '../src/ui/kit/confirm.tsx';

const initialConversations = useConversations.getState();

const F = '/f';
/** The one folder of these tests: its runtime state and its chats. */
const setAgents = (agents: unknown[]) => useRuntime.getState().setProject(F, { agents: agents as never });
const setApi = (api: unknown) => useRuntime.getState().setProject(F, { api: api as never });
const setFolderChats = (p: Record<string, unknown>) => useConversations.setState({ folders: { [F]: { sessions: [], sessionsError: null, chats: {}, changes: null, ...p } } as never });

function entry(turn: { active: boolean; status: string } | null = null): ConversationEntry {
  return {
    sessionId: 's1', folder: F, history: [], historyLoaded: true, historyError: null, session: null,
    turn: turn ? ({ active: turn.active, state: { status: turn.status } } as unknown as ConversationEntry['turn']) : null,
    pastStates: [], version: 0, lastError: null, pending: [], resetModel: null,
  };
}

const spies = () => ({
  send: vi.fn(async () => {}),
  cancel: vi.fn(async () => {}),
  approve: vi.fn(async () => {}),
  select: vi.fn(),
  rename: vi.fn(async () => {}),
  remove: vi.fn(async () => {}),
  createSession: vi.fn(async () => 'new'),
  setAgent: vi.fn(async () => {}),
  setPolicy: vi.fn(async () => {}),
  setModel: vi.fn(async () => {}),
});
let s: ReturnType<typeof spies>;

beforeEach(() => {
  s = spies();
  useConversations.setState({ ...initialConversations, ...s, folders: {}, open: {}, selected: null });
  useRuntime.setState({ folder: F, projects: { [F]: { state: 'running', api: null, agents: [], projectDir: '/p', stopped: null } } });
});
afterEach(cleanup);

describe('Composer', () => {
  test('Send is disabled while the box is empty; Enter sends the trimmed text and clears the box', () => {
    render(<Composer entry={entry()} />);
    const box = screen.getByLabelText('Message') as HTMLTextAreaElement;
    expect((screen.getByLabelText('Send') as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(box, { target: { value: '  hello  ' } });
    expect((screen.getByLabelText('Send') as HTMLButtonElement).disabled).toBe(false);
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(s.send).toHaveBeenCalledWith('s1', 'hello', { mode: 'run', parts: [] });
    expect(box.value).toBe('');
  });
  test('Shift+Enter does not send; the Send button does', () => {
    render(<Composer entry={entry()} />);
    const box = screen.getByLabelText('Message');
    fireEvent.change(box, { target: { value: 'two' } });
    fireEvent.keyDown(box, { key: 'Enter', shiftKey: true });
    expect(s.send).not.toHaveBeenCalled();
    fireEvent.click(screen.getByLabelText('Send'));
    expect(s.send).toHaveBeenCalledWith('s1', 'two', { mode: 'run', parts: [] });
  });
  test('while a turn runs: the box stays usable, Enter queues, Steer steers, Esc and Stop cancel', () => {
    render(<Composer entry={entry({ active: true, status: 'streaming' })} />);
    expect(screen.queryByLabelText('Send')).toBeNull();
    const box = screen.getByLabelText('Message') as HTMLTextAreaElement;
    expect(box.disabled).toBe(false);
    expect((screen.getByLabelText('Steer') as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(box, { target: { value: 'later' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(s.send).toHaveBeenLastCalledWith('s1', 'later', { mode: 'queue', parts: [] });
    fireEvent.change(box, { target: { value: 'go left' } });
    fireEvent.click(screen.getByLabelText('Steer'));
    expect(s.send).toHaveBeenLastCalledWith('s1', 'go left', { mode: 'steer', parts: [] });
    fireEvent.change(box, { target: { value: 'third' } });
    fireEvent.click(screen.getByLabelText('Queue'));
    expect(s.send).toHaveBeenLastCalledWith('s1', 'third', { mode: 'queue', parts: [] });
    fireEvent.keyDown(box, { key: 'Escape' });
    fireEvent.click(screen.getByLabelText('Stop'));
    expect(s.cancel).toHaveBeenCalledTimes(2);
  });
  test('a pasted image becomes an attachment that is sent with the message and can be removed', async () => {
    render(<Composer entry={entry()} />);
    const png = Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64'));
    const file = new File([png], 'image.png', { type: 'image/png' });
    const box = screen.getByLabelText('Message');
    fireEvent.paste(box, { clipboardData: { items: [{ kind: 'file', type: 'image/png', getAsFile: () => file }] } });
    await screen.findByText('pasted-image.png');
    expect(screen.getByText(/Images reach the model only/)).toBeTruthy();
    fireEvent.click(screen.getByLabelText('Send'));
    const [, text, opts] = s.send.mock.calls.at(-1) as unknown as [string, string, { parts: { type: string }[] }];
    expect(text).toBe('');
    expect(opts.parts.map((p) => p.type)).toEqual(['image_url']);
    expect(screen.queryByText('pasted-image.png')).toBeNull();
  });
  test('Stop is disabled while cancelling', () => {
    render(<Composer entry={entry({ active: true, status: 'cancelling' })} />);
    expect((screen.getByLabelText('Stop') as HTMLButtonElement).disabled).toBe(true);
  });
});

describe('ApprovalPanel', () => {
  const approval = { toolName: 'write_file', sessionId: 's1', args: { path: 'a.txt' }, argsText: '{"path":"a.txt"}', agent: 'root' } as unknown as PendingApproval;

  test('Approve once, Always allow this tool, Reject with a reason', async () => {
    render(<ApprovalPanel sessionId="s1" approval={approval} />);
    expect(screen.getByRole('alertdialog').getAttribute('aria-label')).toBe('Approve tool call write_file');
    fireEvent.click(screen.getByText('Approve once'));
    await waitFor(() => expect(s.approve).toHaveBeenCalledWith('s1', 'approve', { sessionId: 's1' }));
    await waitFor(() => expect((screen.getByText('Always allow this tool') as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByText('Always allow this tool'));
    await waitFor(() => expect(s.approve).toHaveBeenCalledWith('s1', 'approve-tool', { toolName: 'write_file', sessionId: 's1' }));
    await waitFor(() => expect((screen.getByText(/^Reject/) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByText(/^Reject/));
    fireEvent.change(screen.getByLabelText('Rejection reason'), { target: { value: ' not now ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Reject' }));
    await waitFor(() => expect(s.approve).toHaveBeenCalledWith('s1', 'reject', { reason: 'not now', sessionId: 's1' }));
  });
  test('Alt+Y approves, Alt+N opens the rejection form', async () => {
    render(<ApprovalPanel sessionId="s1" approval={approval} />);
    fireEvent.keyDown(window, { key: 'n', altKey: true });
    expect(screen.getByLabelText('Rejection reason')).toBeTruthy();
    fireEvent.click(screen.getByText('Back'));
    fireEvent.keyDown(window, { key: 'y', altKey: true });
    await waitFor(() => expect(s.approve).toHaveBeenCalledWith('s1', 'approve', { sessionId: 's1' }));
    fireEvent.keyDown(window, { key: 'y' }); // without Alt: nothing
    await waitFor(() => expect(s.approve).toHaveBeenCalledTimes(1));
  });
});

describe('SessionList', () => {
  const sessions = [
    { id: 'a', title: 'First chat', created_at: '2026-12-01T10:00:00Z', num_messages: 2 },
    { id: 'b', title: '', created_at: '2026-12-02T10:00:00Z', num_messages: 0 },
  ] as unknown as SessionsResponse[];

  test('lists chats with their agent, selects on click', () => {
    setFolderChats({ sessions, chats: { a: { agent: 'assistant', model: null } } });
    render(<SessionList />);
    expect(screen.getByText('First chat')).toBeTruthy();
    expect(screen.getByText('Untitled chat')).toBeTruthy();
    expect(screen.getByText(/^assistant ·/)).toBeTruthy();
    expect(screen.getByText(/^no agent ·/)).toBeTruthy();
    fireEvent.click(screen.getByText('First chat'));
    expect(s.select).toHaveBeenCalledWith({ folder: F, sessionId: 'a' });
  });
  test('rename: Enter saves a changed title, Escape cancels', () => {
    setFolderChats({ sessions });
    render(<SessionList />);
    fireEvent.click(screen.getByLabelText('Rename First chat'));
    fireEvent.change(screen.getByLabelText('Chat title'), { target: { value: 'Renamed' } });
    fireEvent.submit(screen.getByLabelText('Chat title').closest('form')!);
    expect(s.rename).toHaveBeenCalledWith('a', 'Renamed');
    fireEvent.click(screen.getByLabelText('Rename First chat'));
    fireEvent.change(screen.getByLabelText('Chat title'), { target: { value: 'Other' } });
    fireEvent.keyDown(screen.getByLabelText('Chat title'), { key: 'Escape' });
    expect(s.rename).toHaveBeenCalledTimes(1);
  });
  test('delete asks first: Cancel keeps the chat, Delete removes it', async () => {
    setFolderChats({ sessions });
    render(<><SessionList /><ConfirmHost /></>);
    fireEvent.click(screen.getByLabelText('Delete First chat'));
    await screen.findByText('Delete this chat?');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByText('Delete this chat?')).toBeNull());
    expect(s.remove).not.toHaveBeenCalled();
    fireEvent.click(screen.getByLabelText('Delete First chat'));
    await screen.findByText('Delete this chat?');
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Delete' })));
    await waitFor(() => expect(s.remove).toHaveBeenCalledWith('a'));
  });
  test('delete is disabled while the chat has a running turn', () => {
    setFolderChats({ sessions });
    useConversations.setState({ open: { a: { ...entry({ active: true, status: 'streaming' }), sessionId: 'a' } } });
    render(<SessionList />);
    expect((screen.getByLabelText('Delete First chat') as HTMLButtonElement).disabled).toBe(true);
  });
});

describe('agent picker', () => {
  beforeEach(() => {
    setAgents([
        { name: 'team', description: 'A team', source: 'built-in', path: '/agents/team.yaml' },
        { name: 'assistant', description: 'The default', source: 'built-in', path: '/agents/assistant.yaml' },
        { name: 'mine', description: 'Project agent', source: 'project', path: '/p/.dad/agents/mine.yaml' },
      ]);
    useSettings.setState({ settings: { ...DEFAULT_SETTINGS, defaultAgent: 'assistant' } });
  });
  test('New chat lists the default agent first and creates a chat with the chosen one', () => {
    render(<NewChatButton />);
    fireEvent.click(screen.getByText('New chat'));
    const names = screen.getAllByRole('button').slice(1).map((b) => b.textContent ?? '');
    expect(names[0]).toMatch(/^assistant/);
    expect(names[0]).toMatch(/default/);
    fireEvent.click(screen.getByText('mine'));
    expect(s.createSession).toHaveBeenCalledWith(F, 'mine');
    expect(screen.queryByText('Choose the agent for the new chat')).toBeNull();
  });
  test('New chat is disabled without agents', () => {
    setAgents([]);
    render(<NewChatButton />);
    expect((screen.getByText('New chat').closest('button') as HTMLButtonElement).disabled).toBe(true);
  });
  test('a chat whose agent is gone says so and records the choice', async () => {
    setFolderChats({ chats: { s1: { agent: 'deleted-agent', model: null } } });
    render(<ChooseAgent sessionId="s1" folder={F} />);
    expect(screen.getByText(/“deleted-agent” of this chat no longer exists/)).toBeTruthy();
    fireEvent.click(screen.getByText('team'));
    await waitFor(() => expect(s.setAgent).toHaveBeenCalledWith('s1', 'team'));
  });
});

describe('token usage label (A5)', () => {
  test('a reopened chat shows the totals stored with the session', async () => {
    const { TokenUsageLabel } = await import('../src/ui/chat/ChatHeaderExtras.tsx');
    const { TooltipProvider } = await import("@radix-ui/react-tooltip");
    const e = entry();
    render(<TooltipProvider><TokenUsageLabel entry={e} /></TooltipProvider>);
    expect(screen.getByLabelText('Token usage').textContent).toBe('Usage unknown');
    cleanup();
    e.session = {
      id: 's1', title: 't', created_at: '', tools_approved: false, input_tokens: 1200, output_tokens: 34,
      messages: [{ agent_name: 'root', message: { role: 'assistant', content: 'x', cost: 0.0125 } }],
    } as unknown as ConversationEntry['session'];
    render(<TooltipProvider><TokenUsageLabel entry={e} /></TooltipProvider>);
    expect(screen.getByLabelText('Token usage').textContent).toMatch(/^In 1200 · Out 34 · \$0\.0125$/);
  });
});

describe('chat header menus (milestone 2)', () => {
  test('the permission menu shows the current mode and sets another', async () => {
    const { PolicyMenu } = await import('../src/ui/chat/ChatMenus.tsx');
    const e = entry();
    e.session = { id: 's1', title: '', created_at: '', tools_approved: false, input_tokens: 0, output_tokens: 0 } as ConversationEntry['session'];
    render(<PolicyMenu entry={e} />);
    expect(screen.getByLabelText('Permission mode').textContent).toContain('Ask before changes');
    fireEvent.click(screen.getByLabelText('Permission mode'));
    expect(screen.getByText('Ask for everything')).toBeTruthy();
    fireEvent.click(screen.getByText('Ask for everything'));
    expect(s.setPolicy).toHaveBeenCalledWith('s1', 'strict');
  });
  test('the model menu offers Default and a typed model with the provider prefix', async () => {
    const { ModelMenu } = await import('../src/ui/chat/ChatMenus.tsx');
    useSettings.setState({ settings: { ...DEFAULT_SETTINGS, provider: { kind: 'custom', baseUrl: 'http://h/v1', model: 'brain', hasKey: false } } });
    setApi({ getSessionModels: async () => { throw new Error('404'); } });
    render(<ModelMenu entry={entry()} />);
    expect(screen.getByLabelText('Model').textContent).toContain('Default (brain)');
    fireEvent.click(screen.getByLabelText('Model'));
    await screen.findByText(/lists models after the first message/);
    fireEvent.change(screen.getByLabelText('Search or type a model'), { target: { value: 'evilbrain' } });
    fireEvent.click(screen.getByText('Use endpoint/evilbrain'));
    expect(s.setModel).toHaveBeenCalledWith('s1', 'endpoint/evilbrain', null);
  });
  test('back to Default after an override sends the default once', async () => {
    const { ModelMenu } = await import('../src/ui/chat/ChatMenus.tsx');
    useSettings.setState({ settings: { ...DEFAULT_SETTINGS, provider: { kind: 'custom', baseUrl: 'http://h/v1', model: 'brain', hasKey: false } } });
    setApi({ getSessionModels: async () => ({ agent: 'root', current_model_ref: 'endpoint/evilbrain', models: [{ name: 'endpoint/evilbrain', ref: 'endpoint/evilbrain', is_current: true }] }) });
    setFolderChats({ chats: { s1: { agent: 'assistant', model: 'endpoint/evilbrain' } } });
    render(<ModelMenu entry={entry()} />);
    expect(screen.getByLabelText('Model').textContent).toContain('evilbrain');
    fireEvent.click(screen.getByLabelText('Model'));
    await screen.findByText('endpoint/evilbrain');
    fireEvent.click(screen.getByText('Default (brain)'));
    expect(s.setModel).toHaveBeenCalledWith('s1', null, 'endpoint/brain');
  });
});

describe('focus after an approval (regression found in the 0.3 M6 pass)', () => {
  test('when the approval panel goes away, typing continues in the message box', () => {
    const approval = { toolName: 'read_file', sessionId: 's1', args: {}, argsText: '{}', agent: 'root' } as unknown as PendingApproval;
    const view = render(<><Composer entry={entry()} /><ApprovalPanel sessionId="s1" approval={approval} /></>);
    expect(document.activeElement?.getAttribute('role')).toBe('alertdialog');
    view.rerender(<><Composer entry={entry()} /></>);
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Message');
  });
});
