// Ported from apps/desktop/src/features/conversations/ApprovalPanel.tsx (old project, MIT).
// Tool approval with the upstream resume verbs kept in v0.2: approve | approve-tool(+tool_name) |
// reject(+reason). Never auto-approves. Keyboard: Alt+Y approve once, Alt+N reject.
import { ShieldAlert } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { PendingApproval } from '../../client/reducer.ts';
import { useConversations } from '../../stores/conversations.ts';
import { Badge, Kbd } from '../kit/badge.tsx';
import { Button } from '../kit/button.tsx';
import { Input } from '../kit/input.tsx';
import { ToolArgs } from './TimelineItems.tsx';

export function ApprovalPanel({ sessionId, approval }: { sessionId: string; approval: PendingApproval }) {
  const approve = useConversations((s) => s.approve);
  const [busy, setBusy] = useState(false);
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState('');
  const ref = useRef<HTMLDivElement>(null);
  const act = async (c: Parameters<typeof approve>[1], opts?: { reason?: string; toolName?: string }) => {
    setBusy(true);
    await approve(sessionId, c, { ...opts, sessionId: approval.sessionId });
    setBusy(false);
  };
  useEffect(() => {
    ref.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (!e.altKey || busy) return;
      if (e.key.toLowerCase() === 'y') {
        e.preventDefault();
        void act('approve');
      } else if (e.key.toLowerCase() === 'n') {
        e.preventDefault();
        setRejecting(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });
  // When the panel goes away (answered), typing continues in the message box.
  useEffect(() => () => (document.querySelector('textarea[aria-label="Message"]') as HTMLTextAreaElement | null)?.focus(), []);
  const ann = approval.definition?.annotations;
  const safety = approval.metadata?.safety_label;
  return (
    <div ref={ref} tabIndex={-1} role="alertdialog" aria-label={`Approve tool call ${approval.toolName}`} className="mx-3 mb-2 max-h-[50vh] shrink-0 overflow-auto rounded-lg border-2 border-warning bg-card p-3 shadow-sm outline-none">
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <ShieldAlert className="size-4 text-warning" />
        <span className="text-[13px] font-semibold">
          {approval.agent ?? 'The agent'} wants to run <span className="font-mono">{approval.toolName}</span>
        </span>
        {approval.definition?.category ? <Badge variant="outline">{approval.definition.category}</Badge> : null}
        {ann?.readOnlyHint ? <Badge variant="success">read-only hint</Badge> : null}
        {ann?.destructiveHint ? <Badge variant="destructive">destructive hint</Badge> : null}
        {safety ? <Badge variant="outline">safety: {safety}</Badge> : null}
        {approval.sessionId !== sessionId ? <Badge variant="primary">sub-agent session</Badge> : null}
      </div>
      {approval.definition?.description ? <div className="mb-2 text-xs text-muted-foreground">{approval.definition.description}</div> : null}
      <div className="mb-3 max-h-64 overflow-auto">
        <ToolArgs item={{ name: approval.toolName, args: approval.args, argsText: approval.argsText, argsValid: approval.args !== undefined }} />
      </div>
      {rejecting ? (
        <form
          className="flex items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void act('reject', reason.trim() ? { reason: reason.trim() } : {});
          }}
        >
          <Input autoFocus placeholder="Optional reason sent to the agent" value={reason} onChange={(e) => setReason(e.target.value)} aria-label="Rejection reason" />
          <Button type="submit" variant="destructive" disabled={busy}>
            Reject
          </Button>
          <Button variant="ghost" onClick={() => setRejecting(false)}>
            Back
          </Button>
        </form>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="success" disabled={busy} onClick={() => void act('approve')}>
            Approve once <Kbd className="bg-transparent text-current">Alt+Y</Kbd>
          </Button>
          <Button variant="outline" disabled={busy} onClick={() => setRejecting(true)}>
            Reject… <Kbd>Alt+N</Kbd>
          </Button>
          <Button variant="outline" disabled={busy} onClick={() => void act('approve-tool', { toolName: approval.toolName })}>
            Always allow this tool
          </Button>
        </div>
      )}
    </div>
  );
}
