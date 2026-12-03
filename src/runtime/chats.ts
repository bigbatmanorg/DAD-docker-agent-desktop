// projects/<key>/chats.json: the agent and the model choice of each chat (architecture section 5).
// docker-agent does not record the agent, and a chat keeps the agent of its first run, so DAD
// records it when the chat is created. Value shape: { "agent": "...", "model": "provider/name" }
// with model null for "Default"; v0.2 wrote the agent name as a plain string, which is still read.
import { exists, readText, withLock, writeText } from '../platform/fs.ts';
import { join } from '../platform/paths.ts';

export interface ChatInfo { agent: string; model: string | null }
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
        const m = (e as ChatInfo).model;
        out[id] = { agent: (e as ChatInfo).agent, model: typeof m === 'string' && m ? m : null };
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

/** Re-reads under the file lock so other windows' entries stay, then writes the patched map. */
export function updateChat(projectDir: string, sessionId: string, patch: Partial<ChatInfo> | null): Promise<Chats> {
  const path = chatsPath(projectDir);
  return withLock(path, async () => {
    const chats = patchChats(await loadChats(projectDir), sessionId, patch);
    await writeText(path, JSON.stringify(chats, null, 2) + '\n');
    return chats;
  });
}
