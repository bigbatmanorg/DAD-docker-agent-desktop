// Ported in spirit from apps/desktop/src/features/conversations/SessionSidebar.tsx (old project,
// MIT): the chats of this folder's sessions.db, newest first. Export, favourites, tags and search
// are not ported.
import { MessageSquare } from 'lucide-react';
import { useConversations } from '../../stores/conversations.ts';
import { cn, formatDate } from '../utils.ts';

export function SessionList() {
  const sessions = useConversations((s) => s.sessions);
  const selected = useConversations((s) => s.selected);
  const select = useConversations((s) => s.select);
  const agents = useConversations((s) => s.chatAgents);
  const error = useConversations((s) => s.sessionsError);
  return (
    <nav aria-label="Chats" className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto">
      {error ? <div className="rounded bg-destructive/10 px-2 py-1 text-xs text-destructive" role="alert">{error}</div> : null}
      {sessions.length === 0 && !error ? <div className="px-2 py-4 text-center text-xs text-muted-foreground">No chats in this folder yet.</div> : null}
      {sessions.map((s) => (
        <button
          key={s.id}
          className={cn('flex flex-col items-start rounded-md px-2 py-1.5 text-left hover:bg-accent', selected === s.id && 'bg-accent')}
          aria-current={selected === s.id ? 'page' : undefined}
          onClick={() => select(s.id)}
        >
          <span className="flex w-full items-center gap-1.5">
            <MessageSquare className="size-3.5 shrink-0 text-muted-foreground" />
            <span className="truncate text-[13px]">{s.title || 'Untitled chat'}</span>
          </span>
          <span className="truncate pl-5 text-[11px] text-muted-foreground">
            {agents[s.id] ?? 'no agent'} · {formatDate(s.created_at)}
          </span>
        </button>
      ))}
    </nav>
  );
}
