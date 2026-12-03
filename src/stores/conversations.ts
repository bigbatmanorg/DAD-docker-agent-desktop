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
import { agentsOf, loadChats, modelsOf, updateChat, type ChatAgents, type Chats } from '../runtime/chats.ts';
import type { APIMessage, MessagePart, SafetyPolicy, SessionResponse, SessionsResponse } from '../sdk/index.ts';
import type { PreparedAttachment } from '../client/attachments.ts';
import { useRuntime } from './runtime.ts';
import { useAgents } from './agents.ts';
import { gitChanges } from '../runtime/agent-ops.ts';
import { changedFiles, type ChangedFile } from '../runtime/git-changes.ts';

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
  /** Steering and follow-up messages sent during the running turn, shown until the turn picks them up. */
  pending: PendingMessage[];
  /** When the chat was last shown (chats not shown for a while are evicted, review U16). */
  lastViewed?: number;
  /**
   * The model to send once to undo an earlier override after the user chose "Default" (a model
   * override stays on the session in docker-agent; an empty model does not reset it).
   */
  resetModel: string | null;
}

export type ComposeMode = 'run' | 'steer' | 'queue';

/**
 * idle: docker-agent answered `queued_idle` (the turn had already ended); the message goes with
 * the next message the user sends (review U6).
 */
export interface PendingMessage { id: string; kind: 'steer' | 'queue'; text: string; parts: MessagePart[] | null; idle?: boolean }

/** Unsent text and attachments of a chat (review U7). */
export interface Draft { text: string; files: PreparedAttachment[] }

interface ConversationsStore {
  sessions: SessionsResponse[];
  sessionsError: string | null;
  createError: string | null;
  selected: string | null;
  open: Record<string, ConversationEntry>;
  /** chats.json of this folder: session id -> agent name. */
  chatAgents: ChatAgents;
  /** chats.json of this folder: session id -> model ref, null = Default. */
  chatModels: Record<string, string | null>;
  /** Unsent composer content per chat; a branched chat starts with its message. */
  drafts: Record<string, Draft>;
  /** Git changes in the open folder after the last turn; null outside a repository. */
  changes: ChangedFile[] | null;
  refreshChanges(): Promise<void>;
  /** New chat with the stored history before this user message; its text goes to the composer. */
  branch(id: string, item: { id?: string; text: string; userOrdinal?: number | null; messageId?: string | null }): Promise<void>;
  setDraft(id: string, draft: Draft | null): void;
  refreshSessions(): Promise<void>;
  select(id: string | null): void;
  createSession(agent: string): Promise<string | null>;
  setAgent(id: string, agent: string): Promise<void>;
  loadHistory(id: string): Promise<void>;
  /** run starts a turn; steer and queue go to the running turn (POST /steer, POST /followup). */
  send(id: string, text: string, opts?: { mode?: ComposeMode; parts?: MessagePart[] }): Promise<void>;
  /** Model for the next runs of the chat; null = Default (resetTo: the ref that undoes an override). */
  setModel(id: string, model: string | null, resetTo?: string | null): Promise<void>;
  /** PATCH /safety-policy and re-read the session. */
  setPolicy(id: string, policy: SafetyPolicy): Promise<void>;
  cancel(id: string): Promise<void>;
  approve(id: string, confirmation: ResumeConfirmation, opts?: { reason?: string; toolName?: string; sessionId?: string }): Promise<void>;
  answerElicitation(id: string, key: string, action: 'accept' | 'decline' | 'cancel', content: Record<string, unknown> | null): Promise<void>;
  answerLimit(id: string, decision: 'continue' | 'stop'): Promise<void>;
  /** Asks the runtime again about a turn whose state is unknown. */
  recheck(id: string): Promise<void>;
  rename(id: string, title: string): Promise<void>;
  remove(id: string): Promise<void>;
  /** Forget everything (runtime restarted on another folder or stopped). */
  reset(): void;
}

const emptyEntry = (sessionId: string): ConversationEntry => ({ sessionId, history: [], historyLoaded: false, historyError: null, session: null, turn: null, pastStates: [], version: 0, lastError: null, pending: [], resetModel: null });

/** Live states of earlier turns kept per chat before the history is reloaded instead (U16). */
export const MAX_PAST_STATES = 10;
/** Chats not shown for this long are evicted from memory (their history reloads when opened). */
export const EVICT_AFTER_MS = 30 * 60_000;

/** Drops chats not shown for a while, except the ones listed and those with a running turn. */
export function evict(open: Record<string, ConversationEntry>, keep: (string | null)[], now: number): Record<string, ConversationEntry> {
  let changed = false;
  const out: Record<string, ConversationEntry> = {};
  for (const [id, e] of Object.entries(open)) {
    if (keep.includes(id) || e.turn?.active || now - (e.lastViewed ?? now) < EVICT_AFTER_MS) out[id] = e;
    else {
      e.turn?.dispose();
      changed = true;
    }
  }
  return changed ? out : open;
}

const newId = () => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`);

export function errText(e: unknown): string {
  return e instanceof AgentClientError ? `${e.message}${e.status ? ` (HTTP ${e.status})` : ''}` : e instanceof Error ? e.message : String(e);
}

/** The agent recorded for a chat, if it still exists. */
export function chatAgent(id: string): string | null {
  const name = useConversations.getState().chatAgents[id];
  return name && useRuntime.getState().agents.some((a) => a.name === name) ? name : null;
}

const chatMaps = (chats: Chats) => ({ chatAgents: agentsOf(chats), chatModels: modelsOf(chats) });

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
    chatModels: {},
    drafts: {},
    changes: null,
    async refreshChanges() {
      const control = useAgents.getState().control;
      if (!control) return;
      try {
        const r = await gitChanges(control.bridge, control.folder);
        set({ changes: r ? changedFiles(r.status, r.numstat) : null });
      } catch (e) {
        await log(`git: ${errText(e)}`);
      }
    },
    async branch(id, item) {
      try {
        let ordinal = item.userOrdinal;
        if (ordinal === undefined || ordinal === null) {
          // A message of a turn from this window: find the same message in the stored history, by
          // message id, else by its position among the user messages (review U8), never by text alone.
          const stored = historyToItems(id, (await api().getSession(id)).messages).filter((i): i is Extract<TimelineItem, { kind: 'user' }> => i.kind === 'user');
          let match = item.messageId ? stored.find((u) => u.messageId === item.messageId) : undefined;
          const entry = get().open[id];
          if (!match && entry && item.id) {
            const shown = visibleItems(entry).filter((i) => i.kind === 'user' && i.sessionId === id);
            const k = shown.findIndex((u) => u.id === item.id);
            const at = k >= 0 ? stored[k] : undefined;
            if (at && at.text === item.text) match = at;
          }
          ordinal = match?.userOrdinal ?? null;
        }
        if (ordinal === null || ordinal === undefined) throw new Error('This message is not in the stored history yet.');
        const forked = await api().forkSession(id, ordinal);
        set(chatMaps(await updateChat(projectDir(), forked.id, { agent: get().chatAgents[id] ?? '', model: get().chatModels[id] ?? null })));
        set({ drafts: { ...get().drafts, [forked.id]: { text: item.text, files: [] } } });
        await log(`chat: branched session=${id} at=${ordinal} new=${forked.id}`);
        await get().refreshSessions();
        get().select(forked.id);
      } catch (e) {
        patch(id, { lastError: `Could not branch: ${errText(e)}` });
      }
    },
    setDraft(id, draft) {
      const drafts = { ...get().drafts };
      if (draft && (draft.text || draft.files.length)) drafts[id] = draft;
      else if (drafts[id]) delete drafts[id];
      else return;
      set({ drafts });
    },
    async refreshSessions() {
      if (!useRuntime.getState().api) return; // the runtime-stopped banner explains it
      try {
        const [sessions, chats] = await Promise.all([api().listSessions(), loadChats(projectDir())]);
        sessions.sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
        set({ sessions, ...chatMaps(chats), sessionsError: null });
      } catch (e) {
        set({ sessionsError: errText(e) });
      }
    },
    select(id) {
      const prev = get().selected;
      set({ selected: id, open: evict(get().open, [id, prev], Date.now()) });
      if (prev && get().open[prev]) patch(prev, { lastViewed: Date.now() });
      if (id && !get().open[id]) {
        patch(id, { lastViewed: Date.now() });
        void get().loadHistory(id);
      } else if (id) patch(id, { lastViewed: Date.now() });
    },
    async createSession(agent) {
      set({ createError: null });
      try {
        const folder = useRuntime.getState().folder!;
        const s = await api().createSession({ working_dir: folder });
        set(chatMaps(await updateChat(projectDir(), s.id!, { agent, model: null })));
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
      set(chatMaps(await updateChat(projectDir(), id, { agent })));
    },
    async setModel(id, model, resetTo) {
      try {
        set(chatMaps(await updateChat(projectDir(), id, { model })));
        patch(id, { resetModel: model === null ? resetTo ?? null : null });
        await log(`chat: model ${model ?? 'default'} session=${id}`);
      } catch (e) {
        patch(id, { lastError: errText(e) });
      }
    },
    async setPolicy(id, policy) {
      try {
        await api().updateSafetyPolicy(id, policy);
        patch(id, { session: await api().getSession(id) });
        await log(`chat: safety policy ${policy || 'default'} session=${id}`);
      } catch (e) {
        patch(id, { lastError: errText(e) });
      }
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
    async send(id, text, opts = {}) {
      const entry = get().open[id] ?? emptyEntry(id);
      const mode = opts.mode ?? 'run';
      const parts = opts.parts?.length ? [...(text ? [{ type: 'text' as const, text }] : []), ...opts.parts] : null;
      const message: APIMessage = { role: 'user', content: text, ...(parts ? { multi_content: parts } : {}) };
      patch(id, { lastError: null });
      try {
        if (mode !== 'run') {
          if (!entry.turn?.active) throw new AgentClientError({ category: 'conflict', domain: 'application', message: 'No turn is running in this chat.', operation: 'send' });
          let idle = false;
          if (mode === 'steer') await api().steer(id, [message]);
          else idle = (await api().followUp(id, [message], newId()))?.status === 'queued_idle';
          const cur = get().open[id] ?? entry;
          patch(id, { pending: [...cur.pending, { id: newId(), kind: mode, text, parts: opts.parts?.length ? opts.parts : null, ...(idle ? { idle: true } : {}) }] });
          await log(`chat: ${mode === 'steer' ? 'steering message sent' : 'follow-up queued'} session=${id}`);
          return;
        }
        const agent = chatAgent(id);
        // Never fall back to a default agent silently: the UI shows the agent picker instead.
        if (!agent) throw new AgentClientError({ category: 'validation', domain: 'application', message: 'Choose the agent for this chat first.', operation: 'send' });
        if (entry.turn?.active) throw new AgentClientError({ category: 'conflict', domain: 'application', message: 'A turn is already running in this chat.', operation: 'send' });
        const prev = entry.turn;
        let lastTitle: string | null = null;
        const askedFor = new Set<string>();
        // This turn may outlive its chat entry (reset() after a restart, remove()): its callbacks
        // touch the store only while the entry still holds this turn (review U10).
        const mine = () => get().open[id]?.turn === turn;
        const turn: TurnController = new TurnController(api(), id, () => {
          if (!mine()) return;
          bump(id);
          // A steering or follow-up message is picked up when its user_message arrives in the stream.
          const cur = get().open[id];
          if (cur?.pending.length) {
            const seen = new Set(turn.state.items.filter((i) => i.kind === 'user').slice(1).map((i) => (i as { text: string }).text));
            const left = cur.pending.filter((p) => !seen.has(p.text));
            if (left.length !== cur.pending.length) patch(id, { pending: left });
          }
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
        const model = get().chatModels[id] ?? entry.resetModel ?? undefined;
        prev?.dispose();
        // A follow-up queued while idle rides with this message: it is no longer waiting (U6).
        const carried = entry.pending.filter((p) => p.idle).map((p) => ({ ...p, idle: false }));
        patch(id, { turn, pastStates: prev ? [...entry.pastStates, prev.state] : entry.pastStates, pending: carried });
        await log(`chat: turn started session=${id} agent=${agent}${model ? ` model=${model}` : ''}${parts ? ` attachments=${opts.parts!.length}` : ''}`);
        // start() replaces `finished` synchronously, so the handler below sees this turn's end.
        const started = turn.start({ agentId: agent, messages: [message], ...(model ? { model } : {}) });
        void turn.finished.then(async () => {
          // The raw event log is only for a live inspector; it can hold large tool output (U16).
          turn.state.releaseLog();
          await log(`chat: turn ended status=${turn.state.status}`);
          if (!mine()) return;
          // Messages this turn did not pick up are gone, except a follow-up queued while idle (U6).
          patch(id, { pending: (get().open[id]?.pending ?? []).filter((p) => p.idle) });
          void get().refreshChanges();
          bump(id);
          await get().refreshSessions();
          // After many turns the timeline comes from the runtime again instead of keeping every
          // turn's live state (U16).
          if ((get().open[id]?.pastStates.length ?? 0) >= MAX_PAST_STATES && !get().open[id]?.turn?.active) await get().loadHistory(id);
        });
        await started;
        // The override reset reached docker-agent only once the run is open (review U11).
        if (entry.resetModel && mine() && turn.state.transport !== 'error') patch(id, { resetModel: null });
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
    async recheck(id) {
      const t = get().open[id]?.turn;
      if (!t) return;
      await t.recheck();
      bump(id);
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
        set(chatMaps(await updateChat(projectDir(), id, null)));
        const open = { ...get().open };
        open[id]?.turn?.dispose();
        delete open[id];
        set({ open, selected: get().selected === id ? null : get().selected });
        await get().refreshSessions();
      } catch (e) {
        set({ sessionsError: errText(e) });
      }
    },
    reset() {
      for (const e of Object.values(get().open)) e.turn?.dispose();
      set({ sessions: [], sessionsError: null, createError: null, selected: null, open: {}, chatAgents: {}, chatModels: {}, changes: null });
    },
  };
});

/** Whether a turn runs in any chat of this window (asked before restarts, updates and closing). */
export function anyTurnRunning(): boolean {
  return Object.values(useConversations.getState().open).some((e) => e.turn?.active);
}

/** Items to render: native history plus live items of turns started in this window. */
export function visibleItems(entry: ConversationEntry): TimelineItem[] {
  const live = [...entry.pastStates, ...(entry.turn ? [entry.turn.state] : [])];
  if (!live.length) return entry.history;
  return [...entry.history, ...live.flatMap((s) => s.items)];
}
