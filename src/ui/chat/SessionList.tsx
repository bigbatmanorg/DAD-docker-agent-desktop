// Ported in spirit from apps/desktop/src/features/conversations/SessionSidebar.tsx (old project,
// MIT): the chats of this folder's sessions.db, newest first, with rename and delete. Export,
// favourites, tags and search are not ported.
import { Check, MessageSquare, Pencil, Search, Trash2, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { matchesQuery, MESSAGE_SEARCH_CAP, sessionText } from '../../client/search.ts';
import { useCurrentFolder, useFolderApi } from '../../stores/runtime.ts';
import type { SessionsResponse } from '../../sdk/index.ts';
import { useAgents } from '../../stores/agents.ts';
import { useConversations, useFolderChats } from '../../stores/conversations.ts';
import { Button } from '../kit/button.tsx';
import { confirmAction } from '../kit/confirm.tsx';
import { Input } from '../kit/input.tsx';
import { cn, formatDate } from '../utils.ts';

function Row({ s, folder }: { s: SessionsResponse; folder: string }) {
  const selected = useConversations((x) => x.selected?.sessionId === s.id);
  const select = useConversations((x) => x.select);
  const agent = useConversations((x) => x.folders[folder]?.chats[s.id]?.agent);
  const rename = useConversations((x) => x.rename);
  const remove = useConversations((x) => x.remove);
  const busy = useConversations((x) => !!x.open[s.id]?.turn?.active);
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(s.title);
  const title0 = s.title || 'Untitled chat';

  const save = () => {
    const t = title.trim();
    setEditing(false);
    if (t && t !== s.title) void rename(s.id, t);
  };
  const del = async () => {
    const ok = await confirmAction({
      title: 'Delete this chat?',
      body: `“${title0}” and its history are deleted from this folder. This cannot be undone.`,
      confirmLabel: 'Delete',
      destructive: true,
    });
    if (ok) await remove(s.id);
  };

  if (editing) {
    return (
      <form
        className="flex items-center gap-1 rounded-md bg-accent px-1 py-1"
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <Input
          aria-label="Chat title"
          className="h-7 flex-1"
          value={title}
          autoFocus
          onChange={(e) => setTitle(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.preventDefault();
              setEditing(false);
            }
          }}
        />
        <Button type="submit" size="icon-sm" variant="ghost" aria-label="Save title">
          <Check />
        </Button>
        <Button size="icon-sm" variant="ghost" aria-label="Cancel rename" onClick={() => setEditing(false)}>
          <X />
        </Button>
      </form>
    );
  }
  return (
    <div className={cn('group flex items-center rounded-md hover:bg-accent', selected && 'bg-accent')}>
      <button className="flex min-w-0 flex-1 flex-col items-start px-2 py-1.5 text-left" aria-current={selected ? 'page' : undefined} onClick={() => { useAgents.getState().setView('chats'); select({ folder, sessionId: s.id }); }}>
        <span className="flex w-full items-center gap-1.5">
          <MessageSquare className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="truncate text-[13px]">{title0}</span>
        </span>
        <span className="truncate pl-5 text-[11px] text-muted-foreground">
          {agent ?? 'no agent'} · {formatDate(s.created_at)}
        </span>
      </button>
      <div className="flex shrink-0 pr-1 opacity-0 focus-within:opacity-100 group-hover:opacity-100">
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label={`Rename ${title0}`}
          onClick={() => {
            setTitle(s.title);
            setEditing(true);
          }}
        >
          <Pencil />
        </Button>
        <Button size="icon-sm" variant="ghost" aria-label={`Delete ${title0}`} disabled={busy} onClick={() => void del()}>
          <Trash2 />
        </Button>
      </div>
    </div>
  );
}

/**
 * Text of stored sessions already loaded for a message search: id -> message count and text, per
 * runtime connection, so a restart drops it (review U16).
 */
const textCaches = new WeakMap<object, Map<string, { n: number; text: string }>>();
function textCacheFor(api: object): Map<string, { n: number; text: string }> {
  let c = textCaches.get(api);
  if (!c) textCaches.set(api, (c = new Map()));
  return c;
}

/**
 * Chat search: titles as you type; with "Messages" on, also the message text, loaded from the
 * runtime one chat at a time (the 200 most recent chats at most) with progress.
 */
function useSearch(sessions: SessionsResponse[], folder: string | null) {
  const api = useFolderApi(folder);
  const [query, setQuery] = useState('');
  const [inMessages, setInMessages] = useState(false);
  const [hits, setHits] = useState<Set<string> | null>(null);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const q = query.trim();
  useEffect(() => {
    setHits(null);
    setProgress(null);
    if (!q || !inMessages || !api) return;
    let stop = false;
    const timer = setTimeout(async () => {
      const list = sessions.slice(0, MESSAGE_SEARCH_CAP);
      const found = new Set<string>();
      const textCache = textCacheFor(api);
      for (let i = 0; i < list.length && !stop; i++) {
        const s = list[i]!;
        let c = textCache.get(s.id);
        if (!c || c.n !== s.num_messages) {
          try {
            c = { n: s.num_messages, text: sessionText(await api.getSession(s.id)) };
            textCache.set(s.id, c);
          } catch {
            c = { n: -1, text: '' };
          }
        }
        if (matchesQuery(c.text, q)) found.add(s.id);
        if (!stop && (i % 5 === 4 || i === list.length - 1)) {
          setHits(new Set(found));
          setProgress({ done: i + 1, total: list.length });
        }
      }
    }, 300);
    return () => {
      stop = true;
      clearTimeout(timer);
    };
  }, [q, inMessages, api, sessions]);
  const visible = !q ? sessions : sessions.filter((s) => matchesQuery((s.title || 'Untitled chat').toLowerCase(), q) || (inMessages && hits?.has(s.id)));
  return { query, setQuery, inMessages, setInMessages, visible, progress, capped: inMessages && sessions.length > MESSAGE_SEARCH_CAP };
}

export function SessionList() {
  const folder = useCurrentFolder();
  const { sessions, sessionsError: error } = useFolderChats(folder);
  const search = useSearch(sessions, folder);
  return (
    <>
    {sessions.length ? (
      <div className="flex flex-col gap-1">
        <div className="flex items-center gap-1">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-2 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input aria-label="Search chats" placeholder="Search chats" className="h-7 pl-7 text-[12px]" value={search.query} onChange={(e) => search.setQuery(e.target.value)} />
          </div>
          <Button size="sm" variant={search.inMessages ? 'secondary' : 'ghost'} className="h-7 px-2 text-[11px]" aria-pressed={search.inMessages} aria-label="Search message text"
            title="Also search the text of the messages (the 200 most recent chats)" onClick={() => search.setInMessages(!search.inMessages)}>
            Messages
          </Button>
        </div>
        {search.query.trim() ? (
          <div className="px-1 text-[11px] text-muted-foreground" role="status">
            {search.inMessages && search.progress && search.progress.done < search.progress.total
              ? `Searching ${search.progress.done} of ${search.progress.total} chats…`
              : `${search.visible.length} of ${sessions.length} chats`}
            {search.capped ? ' (message text: the 200 most recent)' : ''}
          </div>
        ) : null}
      </div>
    ) : null}
    <nav aria-label="Chats" className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto">
      {error ? (
        <div className="rounded bg-destructive/10 px-2 py-1 text-xs text-destructive" role="alert">
          {error}
        </div>
      ) : null}
      {sessions.length === 0 && !error ? <div className="px-2 py-4 text-center text-xs text-muted-foreground">No chats in this folder yet.</div> : null}
      {search.visible.map((s) => (
        <Row key={s.id} s={s} folder={folder!} />
      ))}
    </nav>
    </>
  );
}
