// Token usage of a chat when no live usage report arrived in this window (after reopening).
// docker-agent's session object has the session totals input_tokens and output_tokens, but no
// cost field (pkg/api/types.go SessionResponse); the stored messages carry a cost each.
import type { SessionResponse } from '../sdk/index.ts';

export interface StoredUsage { input_tokens: number; output_tokens: number; cost: number | null }

/** Totals from GET /api/sessions/:id; null when the chat has no usage yet. */
export function storedUsage(s: SessionResponse | null): StoredUsage | null {
  if (!s || (!s.input_tokens && !s.output_tokens)) return null;
  let cost: number | null = null;
  for (const m of s.messages ?? []) {
    if (typeof m.message?.cost === 'number') cost = (cost ?? 0) + m.message.cost;
  }
  return { input_tokens: s.input_tokens, output_tokens: s.output_tokens, cost };
}
