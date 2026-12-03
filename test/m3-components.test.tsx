// @vitest-environment jsdom
// Roadmap 0.4 milestone 3: drafts per chat (U7), the New-agent form (U14), confirmations (U15).
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, test, vi } from 'vitest';

vi.mock('../src/runtime/agent-ops.ts', () => ({
  checkAgentText: async () => {
    throw new Error('the helper could not be started');
  },
  openWithSystem: async () => {},
  saveFolderDefault: async () => {},
  saveProjectAgents: async () => {},
}));
vi.mock('../src/platform/fs.ts', () => ({ exists: async () => false, readText: async () => '', remove: async () => {}, writeText: async () => {}, withLock: async (_p: string, fn: () => Promise<unknown>) => fn(), isDirectory: async () => false, list: async () => [], mkdirp: async () => {}, copyFile: async () => {}, move: async () => {}, readBytes: async () => new Uint8Array() }));
vi.mock('../src/log.ts', () => ({ log: async () => {} }));

import { useConversations, type ConversationEntry } from '../src/stores/conversations.ts';
import { useAgents } from '../src/stores/agents.ts';
import { useRuntime } from '../src/stores/runtime.ts';
import { useToasts } from '../src/stores/toasts.ts';
import { AgentsScreen } from '../src/ui/agents/AgentsScreen.tsx';
import { Composer } from '../src/ui/chat/Composer.tsx';
import { confirmAction, ConfirmHost } from '../src/ui/kit/confirm.tsx';

afterEach(cleanup);
const entry = (id: string): ConversationEntry => ({ sessionId: id, folder: '/f', history: [], historyLoaded: true, historyError: null, session: null, turn: null, pastStates: [], version: 0, lastError: null, pending: [], resetModel: null });

describe('drafts per chat (U7)', () => {
  test('unsent text survives a switch to another chat and back', async () => {
    const user = userEvent.setup();
    const view = render(<Composer key="a" entry={entry('a')} />);
    await user.type(screen.getByLabelText('Message'), 'half a thought');
    view.rerender(<Composer key="b" entry={entry('b')} />);
    expect((screen.getByLabelText('Message') as HTMLTextAreaElement).value).toBe('');
    view.rerender(<Composer key="a" entry={entry('a')} />);
    expect((screen.getByLabelText('Message') as HTMLTextAreaElement).value).toBe('half a thought');
  });
});

describe('New agent form (U14)', () => {
  test('leaves the busy state when the check fails, and reports no restart', async () => {
    const user = userEvent.setup();
    useToasts.setState({ toasts: [] } as never);
    useRuntime.setState({ folder: '/f', projects: { '/f': { state: 'running', api: null, agents: [], projectDir: '/p', stopped: null } } });
    const restart = vi.fn(async () => 'busy' as const);
    useAgents.setState({ folder: '/f', controls: { '/f': { home: '/h', folder: '/f', projectDir: '/p', bridge: 'b', runtime: 'r', restart } }, projectAgents: {} });
    render(<><AgentsScreen /><ConfirmHost /></>);
    await user.click(screen.getByText('New agent'));
    await user.type(screen.getByLabelText(/Name/), 'helper');
    await user.click(screen.getByLabelText('All folders'));
    await user.click(screen.getByRole('button', { name: /Create/ }));
    await screen.findByText(/could not be started/);
    expect((screen.getByRole('button', { name: /Create/ }) as HTMLButtonElement).disabled).toBe(false);
    expect(restart).not.toHaveBeenCalled();
    expect(JSON.stringify(useToasts.getState())).not.toMatch(/Runtime restarted/);
  });
});

describe('confirmations (U15)', () => {
  test('a second confirmation settles the first as cancelled', async () => {
    render(<ConfirmHost />);
    let first: Promise<boolean>;
    await act(async () => {
      first = confirmAction({ title: 'One', body: '', confirmLabel: 'OK' });
    });
    await act(async () => {
      void confirmAction({ title: 'Two', body: '', confirmLabel: 'OK' });
    });
    await expect(first!).resolves.toBe(false);
    await waitFor(() => expect(screen.getByText('Two')).toBeTruthy());
  });
});
