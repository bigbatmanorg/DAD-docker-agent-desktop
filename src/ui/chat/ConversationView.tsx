// Ported from apps/desktop/src/features/conversations/ConversationView.tsx (old project, MIT).
// Tabs and session actions removed; the composer is replaced by the agent picker while the chat
// has no (existing) agent recorded.
import { useVirtualizer } from '@tanstack/react-virtual';
import { AlertTriangle, Clock, Eraser, FolderClosed, MessagesSquare, PanelRight, RefreshCw, Sparkles } from 'lucide-react';
import { ActivityPanel } from './ActivityPanel.tsx';
import { basename } from '../../platform/paths.ts';
import { useRuntime } from '../../stores/runtime.ts';
import { workspaceActions } from '../../stores/workspace.ts';
import { shownAttachments } from '../../client/attachments.ts';
import { AttachmentChips } from './AttachmentChips.tsx';
import { useEffect, useMemo, useRef, useState } from 'react';
import { chatAgent, useConversations, visibleItems } from '../../stores/conversations.ts';
import { Badge } from '../kit/badge.tsx';
import { Button } from '../kit/button.tsx';
import { EmptyState, Spinner } from '../kit/misc.tsx';
import { ApprovalPanel } from './ApprovalPanel.tsx';
import { ChooseAgent } from './AgentPicker.tsx';
import { Composer } from './Composer.tsx';
import { TokenUsageLabel } from './ChatHeaderExtras.tsx';
import { ModelMenu, PolicyMenu } from './ChatMenus.tsx';
import { ChangedFiles, ExportButton } from './ChatTools.tsx';
import { TodoChip } from './TodoChip.tsx';
import { IterationLimitPanel } from './IterationLimitPanel.tsx';
import { groupDelegations, TimelineRow } from './TimelineItems.tsx';

const STATUS_LABEL: Record<string, { text: string; variant: 'default' | 'primary' | 'success' | 'warning' | 'destructive' | 'outline' }> = {
  idle: { text: 'idle', variant: 'outline' },
  starting: { text: 'starting', variant: 'primary' },
  running: { text: 'running', variant: 'primary' },
  'waiting-approval': { text: 'waiting for approval', variant: 'warning' },
  'waiting-input': { text: 'waiting for input', variant: 'warning' },
  cancelling: { text: 'stopping', variant: 'warning' },
  cancelled: { text: 'stopped', variant: 'outline' },
  finished: { text: 'finished', variant: 'success' },
  failed: { text: 'failed', variant: 'destructive' },
  disconnected: { text: 'disconnected', variant: 'destructive' },
  unknown: { text: 'state unknown', variant: 'warning' },
};

export function RunStatusBadge({ status }: { status: string }) {
  const s = STATUS_LABEL[status] ?? { text: status, variant: 'outline' as const };
  return <Badge variant={s.variant}>{s.text}</Badge>;
}

export function ConversationView({ sessionId }: { sessionId: string }) {
  const entry = useConversations((s) => s.open[sessionId]);
  const loadHistory = useConversations((s) => s.loadHistory);
  const all = useMemo(() => (entry ? visibleItems(entry) : []), [entry]);
  const { top: items, children } = useMemo(() => groupDelegations(all), [all]);
  const parentRef = useRef<HTMLDivElement>(null);
  const [follow, setFollow] = useState(true);
  const v = useVirtualizer({ count: items.length, getScrollElement: () => parentRef.current, estimateSize: () => 80, overscan: 8, getItemKey: (i) => items[i]!.id });
  useEffect(() => {
    if (follow && items.length) v.scrollToIndex(items.length - 1, { align: 'end' });
  }, [items, follow, v]);
  // Subscribing to chatAgents re-renders when the agent is chosen. All hooks run before the early
  // return below (review U9).
  useConversations((s) => (entry ? s.folders[entry.folder]?.chats[sessionId]?.agent : undefined));
  const recheck = useConversations((s) => s.recheck);
  const regenerateTitle = useConversations((s) => s.regenerateTitle);
  const clear = useConversations((s) => s.clear);
  const titleBusy = useConversations((s) => !!s.titleBusy[sessionId]);
  const [activity, setActivity] = useState(false);
  const stopped = useRuntime((s) => (entry ? s.projects[entry.folder]?.stopped : null) ?? null);
  if (!entry) return null;
  const state = entry.turn?.state;
  // Approval, step-limit and question panels only while the turn runs (review U2).
  const live = !!entry.turn?.active;
  const approvals = state && live ? [...state.approvals.values()] : [];
  const title = state?.title ?? entry.session?.title ?? 'Untitled chat';
  const agent = chatAgent(sessionId);
  return (
    <div className="relative flex h-full min-h-0">
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 border-b px-3 py-2">
          <MessagesSquare className="size-4 text-muted-foreground" />
          <h2 className="min-w-24 flex-1 truncate text-[13px] font-semibold" title={title}>
            {title || 'Untitled chat'}
          </h2>
          <Badge variant="outline" title={entry.folder}>
            <FolderClosed className="mr-1 size-3" />
            {basename(entry.folder) || entry.folder}
          </Badge>
          {agent ? <Badge variant="outline">{agent}</Badge> : null}
          <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
            <ChangedFiles folder={entry.folder} />
            <TodoChip items={all} />
            <TokenUsageLabel entry={entry} />
            <ModelMenu entry={entry} />
            <PolicyMenu entry={entry} />
            {state ? <RunStatusBadge status={state.status} /> : null}
            {state?.status === 'unknown' && !live ? (
              <Button size="sm" variant="outline" onClick={() => void recheck(sessionId)} title="Ask the runtime whether this turn still runs">
                Check again
              </Button>
            ) : null}
            {state && state.transport === 'error' ? <Badge variant="destructive">transport error</Badge> : null}
            <ExportButton entry={entry} title={title || 'Untitled chat'} />
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label="Regenerate title"
              title={titleBusy ? 'Making a title…' : 'Regenerate the title with the chat\'s model'}
              onClick={() => void regenerateTitle(sessionId)}
              disabled={live || titleBusy || !agent || !all.some((i) => i.kind === 'user')}
            >
              {titleBusy ? <Spinner /> : <Sparkles />}
            </Button>
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label="Clear"
              title="Clear: a new empty chat with the same folder, agent, model and permission mode (this chat stays in the list)"
              onClick={() => void clear(sessionId)}
              disabled={!agent}
            >
              <Eraser />
            </Button>
            <Button size="icon-sm" variant={activity ? 'secondary' : 'ghost'} aria-label="Activity" aria-pressed={activity} title="Usage, agents, queue and events of this chat" onClick={() => setActivity(!activity)}>
              <PanelRight />
            </Button>
            <Button size="icon-sm" variant="ghost" aria-label="Reload history from the runtime" title="Reload history from the runtime" onClick={() => void loadHistory(sessionId)} disabled={!!entry.turn?.active}>
              <RefreshCw />
            </Button>
          </div>
        </div>
        {stopped ? (
          <div className="flex items-center gap-2 border-b border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive" role="alert">
            <AlertTriangle className="size-4 shrink-0" />
            <span className="min-w-0 flex-1">
              <span className="font-semibold">The runtime of {basename(entry.folder) || entry.folder} stopped.</span> {stopped}
            </span>
            <Button size="sm" onClick={() => void workspaceActions().reloadAgents(entry.folder)}>
              <RefreshCw /> Restart
            </Button>
          </div>
        ) : null}
        {entry.historyError ? (
          <div className="m-3 flex items-center gap-2 rounded-md bg-destructive/10 px-3 py-2 text-xs text-destructive" role="alert">
            <AlertTriangle className="size-4" /> Could not load history: {entry.historyError}
            <Button size="sm" variant="outline" className="ml-auto" onClick={() => void loadHistory(sessionId)}>
              Retry
            </Button>
          </div>
        ) : null}
        <div
          ref={parentRef}
          className="min-h-0 flex-1 overflow-y-auto"
          onScroll={(e) => {
            const el = e.currentTarget;
            setFollow(el.scrollHeight - el.scrollTop - el.clientHeight < 60);
          }}
          role="log"
          aria-label="Conversation"
          aria-live="polite"
        >
          {!entry.historyLoaded ? (
            <div className="flex h-full items-center justify-center">
              <Spinner />
            </div>
          ) : items.length === 0 ? (
            <EmptyState icon={<MessagesSquare />} title="No messages yet">
              Write a message below to start a turn{agent ? ` with ${agent}` : ''}.
            </EmptyState>
          ) : (
            <div style={{ height: v.getTotalSize(), position: 'relative' }} className="mx-auto max-w-4xl">
              {v.getVirtualItems().map((vi) => (
                <div key={vi.key} data-index={vi.index} ref={v.measureElement} className="absolute left-0 right-0 px-3 py-1.5" style={{ transform: `translateY(${vi.start}px)` }}>
                  <TimelineRow item={items[vi.index]!} sessionId={sessionId} groups={children} />
                </div>
              ))}
            </div>
          )}
          {entry.pending.length ? (
            <div className="mx-auto flex max-w-4xl flex-col gap-1 px-3 pb-2" aria-label="Pending messages">
              {entry.pending.map((p) => (
                <div key={p.id} className="rounded-lg border border-dashed px-3 py-1.5 text-[13px]">
                  <div className="mb-0.5 flex items-center gap-1.5 text-[11px] text-muted-foreground">
                    <Clock className="size-3" />
                    {p.kind === 'steer' ? 'Steering — the agent reads this at its next step' : p.idle ? 'Queued — the turn had already ended; goes with your next message' : 'Queued — runs after this turn'}
                  </div>
                  <div className="whitespace-pre-wrap break-words">{p.text}</div>
                  {p.parts ? <div className="mt-1"><AttachmentChips items={shownAttachments(p.parts)} /></div> : null}
                </div>
              ))}
            </div>
          ) : null}
        </div>
        {!follow ? (
          <div className="flex justify-center">
            <Button size="sm" variant="secondary" className="-mt-10 shadow" onClick={() => setFollow(true)}>
              Jump to latest
            </Button>
          </div>
        ) : null}
        {entry.lastError ? (
          <div className="mx-3 mb-2 flex items-start gap-2 rounded-md bg-destructive/10 px-3 py-2 text-xs text-destructive" role="alert">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" /> <span className="min-w-0 break-words">{entry.lastError}</span>
          </div>
        ) : null}
        {live && state?.iterationLimit ? <IterationLimitPanel sessionId={sessionId} max={state.iterationLimit.max} /> : null}
        {approvals.map((a) => (
          <ApprovalPanel key={`${a.sessionId}|${a.toolCallId}`} sessionId={sessionId} approval={a} />
        ))}
        {agent ? <Composer entry={entry} /> : <ChooseAgent sessionId={sessionId} folder={entry.folder} />}
      </div>
      {activity ? <ActivityPanel entry={entry} onClose={() => setActivity(false)} /> : null}
    </div>
  );
}
