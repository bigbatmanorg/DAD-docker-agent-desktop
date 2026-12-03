// projects/<key>/chats.json: the agent, model choice, title and last change of each chat
// (architecture section 4). docker-agent does not record the agent, and a chat keeps the agent of its
// first run, so DAD records it when the chat is created. Value shape: { "agent": "...", "model":
// "provider/name" | null, "title": "..." | null, "updated": "<ISO time>" | null }. The title and
// time let a folder list its chats while its runtime is stopped (0.4). v0.2 wrote the agent name as
// a plain string and 0.3 { agent, model }; both are still read.
import { exists, readText, withLock, writeText } from '../platform/fs.ts';
import { join } from '../platform/paths.ts';

export interface ChatInfo { agent: string; model: string | null; title?: string | null; updated?: string | null }
export type Chats = Record<string, ChatInfo>;
/** session id -> agent name */
export type ChatAgents = Record<string, string>;

export const chatsPath = (projectDir: string) => join(projectDir, 'chats.json');

export function parseChats(text: string | null): Chats {
  if (!text) return {};
  try {
    const v = JSON.parse(text) as unknown;
    if (!v || typeof v !== 'object' || Array.isArray(v)) return {};
    const out: Chats = {};
    for (const [id, e] of Object.entries(v as Record<string, unknown>)) {
      if (typeof e === 'string' && e) out[id] = { agent: e, model: null };
      else if (e && typeof e === 'object' && typeof (e as ChatInfo).agent === 'string' && (e as ChatInfo).agent) {
        const { model: m, title: t, updated: u } = e as ChatInfo;
        out[id] = {
          agent: (e as ChatInfo).agent,
          model: typeof m === 'string' && m ? m : null,
          ...(typeof t === 'string' ? { title: t } : {}),
          ...(typeof u === 'string' && !Number.isNaN(Date.parse(u)) ? { updated: u } : {}),
        };
      }
    }
    return out;
  } catch {
    return {};
  }
}

export const agentsOf = (chats: Chats): ChatAgents => Object.fromEntries(Object.entries(chats).map(([id, c]) => [id, c.agent]));
export const modelsOf = (chats: Chats): Record<string, string | null> => Object.fromEntries(Object.entries(chats).map(([id, c]) => [id, c.model]));

export async function loadChats(projectDir: string): Promise<Chats> {
  const p = chatsPath(projectDir);
  return parseChats((await exists(p)) ? await readText(p) : null);
}

/** Pure part of an update: patch (or remove with null) one chat's entry. */
export function patchChats(chats: Chats, sessionId: string, patch: Partial<ChatInfo> | null): Chats {
  const next = { ...chats };
  if (patch === null) {
    delete next[sessionId];
    return next;
  }
  const merged: ChatInfo = Object.assign({ agent: '', model: null }, next[sessionId], patch);
  if (merged.agent) next[sessionId] = merged;
  return next;
}

/**
 * Re-reads under the file lock so other windows' entries stay, then writes the patched map. A file
 * that is there but is not a JSON object fails the update and is left as it is (as for settings,
 * review B3), so a half-written file never erases every chat's agent.
 */
export function updateChat(projectDir: string, sessionId: string, patch: Partial<ChatInfo> | null): Promise<Chats> {
  return updateChats(projectDir, (chats) => patchChats(chats, sessionId, patch));
}

/** Read-modify-write of the whole map under the lock (several entries in one write). */
export function updateChats(projectDir: string, change: (chats: Chats) => Chats): Promise<Chats> {
  const path = chatsPath(projectDir);
  return withLock(path, async () => {
    const text = (await exists(path)) ? await readText(path) : null;
    if (text !== null && text.trim()) {
      let v: unknown;
      try {
        v = JSON.parse(text);
      } catch {
        v = null;
      }
      if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('chats.json could not be read; it was not changed.');
    }
    const chats = change(parseChats(text));
    await writeText(path, JSON.stringify(chats, null, 2) + '\n');
    return chats;
  });
}

/**
 * Titles docker-agent knows that chats.json does not have yet (chats from 0.3, or a title that
 * arrived later): the patches to write, or null when nothing changed.
 */
export function titleUpdates(chats: Chats, sessions: { id: string; title?: string; created_at?: string }[]): Record<string, Partial<ChatInfo>> | null {
  const out: Record<string, Partial<ChatInfo>> = {};
  for (const s of sessions) {
    const c = chats[s.id];
    if (!c) continue;
    if (s.title && c.title !== s.title) out[s.id] = { title: s.title };
    if (!c.updated && s.created_at && !Number.isNaN(Date.parse(s.created_at))) out[s.id] = { ...out[s.id], updated: new Date(Date.parse(s.created_at)).toISOString() };
  }
  return Object.keys(out).length ? out : null;
}

/** The chats of a folder from chats.json, newest first, for a list without a running runtime. */
export function cachedChatList(chats: Chats): { id: string; title: string | null; updated: string | null; agent: string }[] {
  return Object.entries(chats)
    .map(([id, c]) => ({ id, title: c.title ?? null, updated: c.updated ?? null, agent: c.agent }))
    .sort((a, b) => (Date.parse(b.updated ?? '') || 0) - (Date.parse(a.updated ?? '') || 0));
}
