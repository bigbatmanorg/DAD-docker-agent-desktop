// Ported from packages/agent-client/src/controller/turn.ts (old project, MIT).
// One conversation turn against a session: streams events into a RunState,
// handles approvals/elicitations, cancellation and post-transport
// reconciliation. UI-agnostic; the desktop wraps it in a store.

import type { APIMessage } from '../sdk/index.ts';
import type { DockerAgentApi, ElicitationAction, ResumeConfirmation, RunHandle } from './api.ts';
import { AgentClientError } from './errors/index.ts';
import { RunState } from './reducer.ts';

export interface TurnOptions {
  agentId: string;
  agentName?: string;
  messages: APIMessage[];
  model?: string;
}

export class TurnController {
  readonly state: RunState;
  private readonly api: DockerAgentApi;
  private handle: RunHandle | null = null;
  private onChange: () => void;
  private cancelRequested = false;
  private running = false;
  private abort: AbortController | null = null;
  /** Resolves when the turn has fully ended and been reconciled. */
  finished: Promise<void> = Promise.resolve();

  constructor(api: DockerAgentApi, sessionId: string, onChange: () => void = () => undefined, state?: RunState) {
    this.api = api;
    this.state = state ?? new RunState(sessionId);
    this.onChange = onChange;
  }

  get sessionId(): string {
    return this.state.rootSessionId;
  }

  setOnChange(fn: () => void): void {
    this.onChange = fn;
  }

  /**
   * Starts the turn. Resolves once the stream is open (events keep flowing into `state`), or when
   * the turn was cancelled before the stream opened. `active` is true from this call until the
   * turn has ended and been reconciled.
   */
  async start(opts: TurnOptions): Promise<void> {
    if (this.running) throw new AgentClientError({ category: 'conflict', domain: 'application', message: 'a turn is already active for this controller', operation: 'turn.start' });
    this.running = true;
    this.cancelRequested = false;
    const ctl = new AbortController();
    this.abort = ctl;
    let finish!: () => void;
    this.finished = new Promise<void>((r) => (finish = r));
    const end = () => {
      this.running = false;
      this.abort = null;
      this.onChange();
      finish();
    };
    this.state.markStarting();
    this.onChange();
    let handle: RunHandle;
    try {
      handle = await this.api.run(this.sessionId, { agentId: opts.agentId, messages: opts.messages, ...(opts.agentName ? { agentName: opts.agentName } : {}), ...(opts.model ? { model: opts.model } : {}), signal: ctl.signal });
    } catch (e) {
      if (this.cancelRequested) {
        // Cancelled before the stream opened: ask the server whether a run is still going.
        this.state.markTransportEnded('cancelled');
        await this.reconcile();
        end();
        return;
      }
      this.state.status = 'failed';
      this.state.lastError = e instanceof Error ? e.message : String(e);
      this.state.transport = 'error';
      this.state.version++;
      end();
      throw e;
    }
    this.handle = handle;
    this.state.markTransportOpen();
    this.onChange();
    if (this.cancelRequested) void handle.cancel();
    void (async () => {
      try {
        for await (const ev of handle.events) {
          this.state.apply(ev);
          this.onChange();
        }
      } catch (e) {
        if (!this.cancelRequested) this.state.markTransportEnded('error', e instanceof Error ? e.message : String(e));
      }
      const { end: how } = await handle.done;
      if (this.state.transport !== 'error') {
        this.state.markTransportEnded(this.cancelRequested ? 'cancelled' : how.kind === 'transport-error' ? 'error' : 'eof', how.kind === 'transport-error' ? how.message : undefined);
      }
      this.handle = null;
      this.onChange();
      if (this.state.status === 'cancelling' || this.state.status === 'disconnected') await this.reconcile();
      end();
    })();
  }

  /** Server-verified reconciliation after cancel or transport loss (never replays the prompt). */
  async reconcile(maxWaitMs = 5000): Promise<void> {
    const deadline = Date.now() + maxWaitMs;
    for (;;) {
      try {
        const st = await this.api.getStatus(this.sessionId);
        if (!st.streaming || Date.now() > deadline) {
          this.state.reconcile(st.streaming);
          this.onChange();
          return;
        }
      } catch (e) {
        // 404: the session never ran on this server (for example cancelled before the request
        // arrived), so nothing is streaming.
        if (e instanceof AgentClientError && e.category === 'not_found') {
          this.state.reconcile(false);
          this.onChange();
          return;
        }
        // The runtime is gone (helper stopped): the turn is disconnected; nothing to ask.
        if (e instanceof AgentClientError && e.category === 'unavailable') {
          this.state.status = 'disconnected';
          this.state.version++;
          this.onChange();
          return;
        }
        if (Date.now() > deadline) {
          this.state.status = 'unknown';
          this.state.version++;
          this.onChange();
          return;
        }
      }
      await new Promise((r) => setTimeout(r, 150));
    }
  }

  /**
   * Close the run stream; the runtime cancels the run (verified upstream semantics). Works while
   * the turn is still starting: the pending request is aborted and the turn ends `cancelled`.
   */
  async cancel(): Promise<void> {
    if (!this.running) return;
    if (!this.cancelRequested) {
      this.cancelRequested = true;
      this.state.markCancelling();
      this.onChange();
      this.abort?.abort();
      if (this.handle) await this.handle.cancel();
    }
    await this.finished;
  }

  async approve(confirmation: ResumeConfirmation, opts: { reason?: string; toolName?: string; sessionId?: string } = {}): Promise<void> {
    const sid = opts.sessionId ?? this.sessionId;
    const pending = this.state.noteApprovalDecision(sid, confirmation === 'reject' ? 'reject' : 'approve');
    if (!pending) throw new AgentClientError({ category: 'conflict', domain: 'application', message: 'no pending approval for this session (stale or already answered)', operation: 'turn.approve' });
    this.onChange();
    try {
      // Resume is addressed to the ROOT session route; the runtime routes it to the waiting dispatcher.
      await this.api.resume(this.sessionId, confirmation, { ...(opts.reason ? { reason: opts.reason } : {}), ...(opts.toolName ? { toolName: opts.toolName } : {}) });
    } catch (e) {
      this.state.revertApprovalDecision(pending);
      this.onChange();
      throw e;
    }
  }

  /** Answers max_iterations_reached: continue (approve, 10 more iterations) or stop (reject). */
  async answerIterationLimit(decision: 'continue' | 'stop'): Promise<void> {
    const pending = this.state.noteIterationDecision();
    if (!pending) throw new AgentClientError({ category: 'conflict', domain: 'application', message: 'the agent is not waiting at its step limit', operation: 'turn.answerIterationLimit' });
    this.onChange();
    try {
      await this.api.resume(this.sessionId, decision === 'continue' ? 'approve' : 'reject');
    } catch (e) {
      this.state.revertIterationDecision(pending);
      this.onChange();
      throw e;
    }
  }

  async answerElicitation(key: string, action: ElicitationAction, content: Record<string, unknown> | null): Promise<void> {
    const pending = this.state.noteElicitationAnswer(key, action);
    if (!pending) throw new AgentClientError({ category: 'conflict', domain: 'application', message: 'no pending elicitation with this id (already answered or closed)', operation: 'turn.answerElicitation' });
    this.onChange();
    try {
      await this.api.respondElicitation(this.sessionId, action, action === 'accept' ? content : null, pending.elicitationId);
    } catch (e) {
      this.state.revertElicitationAnswer(key, pending);
      this.onChange();
      throw e;
    }
  }

  get active(): boolean {
    return this.running;
  }
}
