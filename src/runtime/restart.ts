// One guarded path for every runtime restart (review U3): Reload agents, saving the provider, the
// Restart button and the Agents screen. A restart stops a running turn, so it asks first.

export interface RestartSteps {
  /** Whether a turn runs in this window. */
  running(): boolean;
  /** Asks the user; true = restart anyway. */
  ask(): Promise<boolean>;
  /** Restarts; returns the text of agent files docker-agent rejected, or null. */
  restart(): Promise<string | null>;
}

export async function guardedRestart(steps: RestartSteps): Promise<string | null | 'cancelled'> {
  if (steps.running() && !(await steps.ask())) return 'cancelled';
  return steps.restart();
}
