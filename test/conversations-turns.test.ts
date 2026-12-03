// @vitest-environment jsdom
// Roadmap 0.4 milestone 2: turns in the conversations store (review U10, U11).
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

// No native host in tests: every Neutralino call fails at once instead of waiting forever.
vi.mock('@neutralinojs/lib', () => {
  const fail = new Proxy({}, { get: () => async () => { throw new Error('no native host in tests'); } });
  return { filesystem: fail, os: fail, app: fail, events: fail, init: () => {}, window: fail, computer: fail, clipboard: fail };
});
import type { DockerAgentApi, RunHandle } from '../src/client/api.ts';
import { EventDecoder } from '../src/client/decode.ts';
import { AgentClientError } from '../src/client/errors/index.ts';
import { useConversations, type ConversationEntry } from '../src/stores/conversations.ts';
import { useRuntime } from '../src/stores/runtime.ts';

const dec = new EventDecoder();
const ev = (o: Record<string, unknown>) => dec.decode({ event: 'message', data: JSON.stringify({ timestamp: 't', ...o }), id: null, hasOwnId: false, retry: null });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function fakeApi(opts: { holdMs?: number; failRun?: boolean } = {}) {
  const runs: { model?: string }[] = [];
  const api = {
    async run(sid: string, o: { model?: string }): Promise<RunHandle> {
      runs.push({ ...(o.model ? { model: o.model } : {}) });
      if (opts.failRun) throw new AgentClientError({ category: 'unavailable', domain: 'transport', message: 'connection refused', operation: 'run' });
      let settle!: (v: Awaited<RunHandle['done']>) => void;
      const done = new Promise<Awaited<RunHandle['done']>>((r) => (settle = r));
      const events = (async function* () {
        yield ev({ type: 'stream_started', session_id: sid, agent_name: 'a' });
        await sleep(opts.holdMs ?? 0);
        yield ev({ type: 'stream_stopped', session_id: sid, agent_name: 'a' });
        settle({ end: { kind: 'eof' }, truncatedEvent: false, oversizeEvents: 0 });
      })();
      return { sessionId: sid, events, async cancel() {}, done };
    },
    async getStatus() {
      return { streaming: false };
    },
    async listSessions() {
      return [];
    },
    async getSession(id: string) {
      return { id, messages: [] };
    },
  };
  return { api: api as unknown as DockerAgentApi, runs };
}

const initial = useConversations.getState();
const entry = (p: Partial<ConversationEntry> = {}): ConversationEntry => ({
  sessionId: 's1', history: [], historyLoaded: true, historyError: null, session: null, turn: null,
  pastStates: [], version: 0, lastError: null, pending: [], resetModel: null, ...p,
});

function setup(api: DockerAgentApi, e: ConversationEntry = entry()) {
  useRuntime.setState({ api, agents: [{ name: 'a', description: '', source: 'built-in', path: '/agents/a.yaml' }], folder: '/f', projectDir: '/p' });
  useConversations.setState({ ...initial, open: { s1: e }, selected: 's1', chatAgents: { s1: 'a' }, chatModels: {} });
}
beforeEach(() => useConversations.setState({ ...initial }));
afterEach(() => useRuntime.setState({ api: null, agents: [] }));

describe('a turn from before reset() cannot come back (U10)', () => {
  test('the chat entry stays gone after the old turn ends', async () => {
    const { api } = fakeApi({ holdMs: 150 });
    setup(api);
    await useConversations.getState().send('s1', 'go');
    expect(useConversations.getState().open.s1?.turn?.active).toBe(true);
    useConversations.getState().reset();
    await sleep(400);
    expect(useConversations.getState().open.s1).toBeUndefined();
  });
});

describe('the Default model reset is kept until a run opens (U11)', () => {
  test('a failed run keeps resetModel; the next run sends it', async () => {
    const failing = fakeApi({ failRun: true });
    setup(failing.api, entry({ resetModel: 'endpoint/brain' }));
    await useConversations.getState().send('s1', 'one');
    expect(useConversations.getState().open.s1?.lastError).toMatch(/connection refused/);
    expect(useConversations.getState().open.s1?.resetModel).toBe('endpoint/brain');

    const ok = fakeApi();
    useRuntime.setState({ api: ok.api });
    useConversations.setState({ open: { s1: { ...useConversations.getState().open.s1!, turn: null } } });
    await useConversations.getState().send('s1', 'two');
    expect(ok.runs[0]?.model).toBe('endpoint/brain');
    expect(useConversations.getState().open.s1?.resetModel).toBeNull();
    await useConversations.getState().open.s1?.turn?.finished;
  });
});
