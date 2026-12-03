// projects/<key>/chats.json: which agent each chat uses, { "<session id>": "<agent name>" }
// (architecture section 5). docker-agent does not record it, and a chat keeps the agent of its
// first run, so DAD records it when the chat is created.
import { exists, readText, withLock, writeText } from '../platform/fs.ts';
import { join } from '../platform/paths.ts';

export type ChatAgents = Record<string, string>;

export const chatsPath = (projectDir: string) => join(projectDir, 'chats.json');

export function parseChats(text: string | null): ChatAgents {
  if (!text) return {};
  try {
    const v = JSON.parse(text) as unknown;
    if (!v || typeof v !== 'object' || Array.isArray(v)) return {};
    return Object.fromEntries(Object.entries(v as Record<string, unknown>).filter((e): e is [string, string] => typeof e[1] === 'string'));
  } catch {
    return {};
  }
}

export async function loadChats(projectDir: string): Promise<ChatAgents> {
  const p = chatsPath(projectDir);
  return parseChats((await exists(p)) ? await readText(p) : null);
}

/**
 * Sets (agent) or removes (null) the entry of one chat; re-reads under the file lock so other
 * windows' entries stay.
 */
export function setChatAgent(projectDir: string, sessionId: string, agent: string | null): Promise<ChatAgents> {
  const path = chatsPath(projectDir);
  return withLock(path, async () => {
    const chats = await loadChats(projectDir);
    if (agent) chats[sessionId] = agent;
    else delete chats[sessionId];
    await writeText(path, JSON.stringify(chats, null, 2) + '\n');
    return chats;
  });
}
