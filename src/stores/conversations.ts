// Ported from apps/desktop/src/stores/conversations.ts (old project, MIT), reduced to v0.2:
// list, select, create (with an agent), history, send, cancel, approve, answer, rename, remove.
// Native session storage is authoritative; this store caches what the runtime returned and the
// live RunState of turns started from this window. Re-renders are batched per animation frame.
import { create } from 'zustand';
import { AgentClientError } from '../client/errors/index.ts';
import { historyToItems } from '../client/history.ts';
import type { RunState, TimelineItem } from '../client/reducer.ts';
import { TurnController } from '../client/turn.ts';
import type { ResumeConfirmation } from '../client/api.ts';
import { log } from '../log.ts';
import { loadChats, setChatAgent, type ChatAgents } from '../runtime/chats.ts';
import type { SessionResponse, SessionsResponse } from '../sdk/index.ts';
import { useRuntime } from './runtime.ts';

export interface ConversationEntry {
  sessionId: string;
  history: TimelineItem[];
  historyLoaded: boolean;
  historyError: string | null;
  session: SessionResponse | null;
  /** Live turn (if any) started from this window. */
  turn: TurnController | null;
  /** Completed turns of this window, shown until the history is reloaded. */
  pastStates: RunState[];
  version: number;
  lastError: string | null;
}

interface ConversationsStore {
  sessions: SessionsResponse[];
  sessionsError: string | null;
  createError: string | null;
  selected: string | null;
  open: Record<string, ConversationEntry>;
  /** chats.json of this folder: session id -> agent name. */
  chatAgents: ChatAgents;
  refreshSessions(): Promise<void>;
  select(id: string | null): void;
  createSession(agent: string): Promise<string | null>;
  setAgent(id: string, agent: string): Promise<void>;
  loadHistory(id: string): Promise<void>;
  send(id: string, text: string): Promise<void>;
  cancel(id: string): Promise<void>;
  approve(id: string, confirmation: ResumeConfirmation, opts?: { reason?: string; toolName?: string; sessionId?: string }): Promise<void>;
  answerElicitation(id: string, key: string, action: 'accept' | 'decline' | 'cancel', content: Record<string, unknown> | null): Promise<void>;
  answerLimit(id: string, decision: 'continue' | 'stop'): Promise<void>;
  /** Flips auto-approve for the chat (POST /tools/toggle) and re-reads the session. */
  toggleAutoApprove(id: string): Promise<void>;
  rename(id: string, title: string): Promise<void>;
  remove(id: string): Promise<void>;
  /** Forget everything (runtime restarted on another folder or stopped). */
  reset(): void;
}

const emptyEntry = (sessionId: string): ConversationEntry => ({ sessionId, history: [], historyLoaded: false, historyError: null, session: null, turn: null, pastStates: [], version: 0, lastError: null });

export function errText(e: unknown): string {
  return e instanceof AgentClientError ? `${e.message}${e.status ? ` (HTTP ${e.status})` : ''}` : e instanceof Error ? e.message : String(e);
}

/** The agent recorded for a chat, if it still exists. */
export function chatAgent(id: string): string | null {
  const name = useConversations.getState().chatAgents[id];
  return name && useRuntime.getState().agents.some((a) => a.name === name) ? name : null;
}

export const useConversations = create<ConversationsStore>((set, get) => {
  const pending = new Set<string>();
  let raf = 0;
  const bump = (id: string) => {
    pending.add(id);
    if (raf) return;
    raf = requestAnimationFrame(() => {
      raf = 0;
      const open = { ...get().open };
      for (const sid of pending) if (open[sid]) open[sid] = { ...open[sid]!, version: open[sid]!.version + 1 };
      pending.clear();
      set({ open });
    });
  };
  const patch = (id: string, p: Partial<ConversationEntry>) => set({ open: { ...get().open, [id]: { ...(get().open[id] ?? emptyEntry(id)), ...p } } });
  const api = () => {
    const a = useRuntime.getState().api;
    if (!a) throw new AgentClientError({ category: 'unavailable', domain: 'runtime', message: 'The runtime is not running.', operation: 'ui' });
    return a;
  };
  const projectDir = () => {
    const p = useRuntime.getState().projectDir;
    if (!p) throw new Error('no folder is open');
    return p;
  };

  return {
    sessions: [],
    sessionsError: null,
    createError: null,
    selected: null,
    open: {},
    chatAgents: {},
    async refreshSessions() {
      if (!useRuntime.getState().api) return; // the runtime-stopped banner explains it
      try {
        const [sessions, chatAgents] = await Promise.all([api().listSessions(), loadChats(projectDir())]);
        sessions.sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
        set({ sessions, chatAgents, sessionsError: null });
      } catch (e) {
        set({ sessionsError: errText(e) });
      }
    },
    select(id) {
      set({ selected: id });
      if (id && !get().open[id]) {
        patch(id, {});
        void get().loadHistory(id);
      }
    },
    async createSession(agent) {
      set({ createError: null });
      try {
        const folder = useRuntime.getState().folder!;
        const s = await api().createSession({ working_dir: folder });
        const chatAgents = await setChatAgent(projectDir(), s.id!, agent);
        set({ chatAgents });
        await log(`chat: created session=${s.id} agent=${agent}`);
        await get().refreshSessions();
        get().select(s.id!);
        return s.id!;
      } catch (e) {
        set({ createError: errText(e) });
        return null;
      }
    },
    async setAgent(id, agent) {
      set({ chatAgents: await setChatAgent(projectDir(), id, agent) });
    },
    async loadHistory(id) {
      try {
        const session = await api().getSession(id);
        const turn = get().open[id]?.turn;
        patch(id, { session, history: historyToItems(id, session.messages), historyLoaded: true, historyError: null, pastStates: [], turn: turn?.active ? turn : null });
      } catch (e) {
        patch(id, { historyLoaded: true, historyError: errText(e) });
      }
    },
    async send(id, text) {
      const entry = get().open[id] ?? emptyEntry(id);
      patch(id, { lastError: null });
      try {
        const agent = chatAgent(id);
        // Never fall back to a default agent silently: the UI shows the agent picker instead.
        if (!agent) throw new AgentClientError({ category: 'validation', domain: 'application', message: 'Choose the agent for this chat first.', operation: 'send' });
        if (entry.turn?.active) throw new AgentClientError({ category: 'conflict', domain: 'application', message: 'A turn is already running in this chat.', operation: 'send' });
        const prev = entry.turn;
        let lastTitle: string | null = null;
        const askedFor = new Set<string>();
        const turn: TurnController = new TurnController(api(), id, () => {
          bump(id);
          const t = turn.state.title;
          if (t && t !== lastTitle) {
            lastTitle = t;
            void get().refreshSessions();
          }
          for (const a of turn.state.approvals.values()) {
            if (!askedFor.has(a.toolCallId)) {
              askedFor.add(a.toolCallId);
              void log(`chat: approval requested tool=${a.toolName}`);
            }
          }
        });
        patch(id, { turn, pastStates: prev ? [...entry.pastStates, prev.state] : entry.pastStates });
        await log(`chat: turn started session=${id} agent=${agent}`);
        // start() replaces `finished` synchronously, so the handler below sees this turn's end.
        const started = turn.start({ agentId: agent, messages: [{ role: 'user', content: text }] });
        void turn.finished.then(async () => {
          await log(`chat: turn ended status=${turn.state.status}`);
          bump(id);
          await get().refreshSessions();
        });
        await started;
      } catch (e) {
        patch(id, { lastError: errText(e) });
      }
    },
    async cancel(id) {
      const t = get().open[id]?.turn;
      if (!t) return;
      try {
        await t.cancel();
      } catch (e) {
        patch(id, { lastError: errText(e) });
      }
      bump(id);
    },
    async approve(id, confirmation, opts) {
      const t = get().open[id]?.turn;
      if (!t) return;
      try {
        await t.approve(confirmation, opts ?? {});
      } catch (e) {
        patch(id, { lastError: errText(e) });
      }
      bump(id);
    },
    async answerElicitation(id, key, action, content) {
      const t = get().open[id]?.turn;
      if (!t) return;
      try {
        await t.answerElicitation(key, action, content);
      } catch (e) {
        patch(id, { lastError: errText(e) });
      }
      bump(id);
    },
    async answerLimit(id, decision) {
      const t = get().open[id]?.turn;
      if (!t) return;
      try {
        await t.answerIterationLimit(decision);
      } catch (e) {
        patch(id, { lastError: errText(e) });
      }
      bump(id);
    },
    async toggleAutoApprove(id) {
      try {
        await api().toggleToolsApproved(id);
        const session = await api().getSession(id);
        patch(id, { session });
        await log(`chat: auto-approve ${session.tools_approved ? 'on' : 'off'} session=${id}`);
      } catch (e) {
        patch(id, { lastError: errText(e) });
      }
    },
    async rename(id, title) {
      try {
        await api().updateTitle(id, title);
        await log(`chat: renamed session=${id}`);
        const e = get().open[id];
        if (e) for (const st of [...e.pastStates, ...(e.turn ? [e.turn.state] : [])]) st.title = title;
        await get().refreshSessions();
        // Refresh only the session data: reloading the history would drop this window's live items.
        if (get().open[id]) patch(id, { session: await api().getSession(id) });
      } catch (e) {
        set({ sessionsError: errText(e) });
      }
    },
    async remove(id) {
      try {
        await api().deleteSession(id, { wait: true, timeout: '10s' });
        await log(`chat: deleted session=${id}`);
        set({ chatAgents: await setChatAgent(projectDir(), id, null) });
        const open = { ...get().open };
        delete open[id];
        set({ open, selected: get().selected === id ? null : get().selected });
        await get().refreshSessions();
      } catch (e) {
        set({ sessionsError: errText(e) });
      }
    },
    reset() {
      set({ sessions: [], sessionsError: null, createError: null, selected: null, open: {}, chatAgents: {} });
    },
  };
});

/** Items to render: native history plus live items of turns started in this window. */
export function visibleItems(entry: ConversationEntry): TimelineItem[] {
  const live = [...entry.pastStates, ...(entry.turn ? [entry.turn.state] : [])];
  if (!live.length) return entry.history;
  return [...entry.history, ...live.flatMap((s) => s.items)];
}
