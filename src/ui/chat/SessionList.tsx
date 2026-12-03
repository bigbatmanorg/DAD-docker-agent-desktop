// Ported in spirit from apps/desktop/src/features/conversations/SessionSidebar.tsx (old project,
// MIT): the chats of this folder's sessions.db, newest first, with rename and delete. Export,
// favourites, tags and search are not ported.
import { Check, MessageSquare, Pencil, Trash2, X } from 'lucide-react';
import { useState } from 'react';
import type { SessionsResponse } from '../../sdk/index.ts';
import { useAgents } from '../../stores/agents.ts';
import { useConversations } from '../../stores/conversations.ts';
import { Button } from '../kit/button.tsx';
import { confirmAction } from '../kit/confirm.tsx';
import { Input } from '../kit/input.tsx';
import { cn, formatDate } from '../utils.ts';

function Row({ s }: { s: SessionsResponse }) {
  const selected = useConversations((x) => x.selected === s.id);
  const select = useConversations((x) => x.select);
  const agent = useConversations((x) => x.chatAgents[s.id]);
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
      <button className="flex min-w-0 flex-1 flex-col items-start px-2 py-1.5 text-left" aria-current={selected ? 'page' : undefined} onClick={() => { useAgents.getState().setView('chats'); select(s.id); }}>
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

export function SessionList() {
  const sessions = useConversations((s) => s.sessions);
  const error = useConversations((s) => s.sessionsError);
  return (
    <nav aria-label="Chats" className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto">
      {error ? (
        <div className="rounded bg-destructive/10 px-2 py-1 text-xs text-destructive" role="alert">
          {error}
        </div>
      ) : null}
      {sessions.length === 0 && !error ? <div className="px-2 py-4 text-center text-xs text-muted-foreground">No chats in this folder yet.</div> : null}
      {sessions.map((s) => (
        <Row key={s.id} s={s} />
      ))}
    </nav>
  );
}
