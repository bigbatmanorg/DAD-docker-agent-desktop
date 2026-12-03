// Chat header additions for v0.2: the auto-approve switch and token usage.
import { ShieldOff } from 'lucide-react';
import type { TokenUsage } from '../../sdk/index.ts';
import { useConversations, type ConversationEntry } from '../../stores/conversations.ts';
import { Tooltip } from '../kit/menu.tsx';
import { Switch } from '../kit/misc.tsx';
import { formatTokens } from '../utils.ts';

/** Latest token_usage of the root session seen in this window, or null ("unknown"). */
export function latestUsage(entry: ConversationEntry): TokenUsage | null {
  const states = [...entry.pastStates, ...(entry.turn ? [entry.turn.state] : [])];
  for (let i = states.length - 1; i >= 0; i--) {
    const u = states[i]!.usageSummary().root;
    if (u) return u;
  }
  return null;
}

export function TokenUsageLabel({ entry }: { entry: ConversationEntry }) {
  const u = latestUsage(entry);
  const text = u ? `In ${formatTokens(u.input_tokens)} · Out ${formatTokens(u.output_tokens)} · $${(u.cost ?? 0).toFixed(4)}` : 'Usage unknown';
  return (
    <Tooltip content={u ? 'Session totals from the latest usage report of this chat' : 'No usage report has arrived in this window yet'}>
      <span className="whitespace-nowrap font-mono text-[11px] text-muted-foreground" aria-label="Token usage">
        {text}
      </span>
    </Tooltip>
  );
}

export function AutoApproveSwitch({ entry }: { entry: ConversationEntry }) {
  const toggle = useConversations((s) => s.toggleAutoApprove);
  const on = !!entry.session?.tools_approved;
  return (
    <Tooltip
      content={
        on
          ? 'Every tool call in this chat runs without asking, including file writes and shell commands.'
          : 'Tool calls wait for your approval. Switch on to let every tool call in this chat run without asking.'
      }
    >
      <label className={`flex items-center gap-1.5 text-[11px] ${on ? 'font-semibold text-destructive' : 'text-muted-foreground'}`}>
        {on ? <ShieldOff className="size-3.5" /> : null}
        Auto-approve
        <Switch aria-label="Auto-approve tools" checked={on} disabled={!entry.session} onCheckedChange={() => void toggle(entry.sessionId)} />
      </label>
    </Tooltip>
  );
}
