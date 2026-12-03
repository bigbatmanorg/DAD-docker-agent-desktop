// One folder's runtime (roadmap 0.4 milestone 4): its supervisor (helper + docker-agent), busy flag,
// projects/<key> folder, staged agents and API client. Several can live in one window (milestone 5).
// Everything that touches Neutralino, the UI or the stores comes in through ProjectRuntimeDeps, so
// this class runs in plain Node with fakes.
import type { DockerAgentApi } from '../client/api.ts';
import { stripAnsi } from './diagnostics.ts';
import { guardedRestart } from './restart.ts';
import type { AgentSource, StagedAgent } from './staging.ts';

export type RuntimeState = 'stopped' | 'starting' | 'running' | 'stopping' | 'failed';
export interface Endpoint { baseUrl: string; token: string }
export interface AgentInfo { name: string; description: string; source: AgentSource; path: string }

/** What ProjectRuntime needs from a supervisor (src/runtime/supervisor.ts). */
export interface SupervisorLike {
  endpoint: Endpoint | null;
  start(): Promise<void>;
  stop(): Promise<void>;
}

export interface ProjectRuntimeDeps {
  /** Stages the agents for a start into this window's folder; returns them and that folder. */
  stage(rt: ProjectRuntime): Promise<{ staged: StagedAgent[]; agentsDir: string }>;
  /** Writes the engine configuration; returns the runtime environment. */
  engine(): Promise<{ env: Record<string, string>; envFile: string }>;
  supervisor(o: { folder: string; projectDir: string; agentsDir: string; env: Record<string, string>; envFile: string; onState(state: RuntimeState, error: string | null): void }): SupervisorLike;
  api(endpoint: Endpoint): Pick<DockerAgentApi, 'listAgents' | 'getAgentConfig'> & Partial<DockerAgentApi>;
  log(message: string): Promise<void>;
  /** Called after every change of state, api or agents. */
  changed(rt: ProjectRuntime): void;
  /** Whether a turn runs in this folder (a restart stops it). */
  turnRunning(folder: string): boolean;
  /** Asks the user whether to restart anyway. */
  ask(reason: string, folder: string): Promise<boolean>;
}

/** A start that failed. agentCheck: the runtime ran, but an agent file was rejected. */
export class StartError extends Error {
  constructor(message: string, readonly agentCheck: boolean) {
    super(message);
  }
}

export type StartResult = string | null | 'busy';

export class ProjectRuntime {
  state: RuntimeState = 'stopped';
  /** Why the runtime failed or stopped while it was running; null otherwise. */
  error: string | null = null;
  api: DockerAgentApi | null = null;
  endpoint: Endpoint | null = null;
  agents: AgentInfo[] = [];
  busy = false;
  private sup: SupervisorLike | null = null;

  constructor(readonly folder: string, readonly projectDir: string, private readonly deps: ProjectRuntimeDeps) {}

  private set(p: Partial<Pick<ProjectRuntime, 'state' | 'error' | 'api' | 'endpoint' | 'agents'>>): void {
    Object.assign(this, p);
    this.deps.changed(this);
  }

  /**
   * Stages agents, starts helper and docker-agent and lists the agents. Returns 'busy' when a start
   * is already under way, null, or (tolerateAgentErrors) the text of the agent files docker-agent
   * rejected while the runtime runs with the others. Throws StartError otherwise.
   */
  async start(opts: { tolerateAgentErrors?: boolean } = {}): Promise<StartResult> {
    if (this.busy) return 'busy';
    this.busy = true;
    let agentCheck = false;
    try {
      this.set({ state: 'starting', error: null });
      const { staged, agentsDir } = await this.deps.stage(this);
      const { env, envFile } = await this.deps.engine();
      await this.sup?.stop();
      this.set({ api: null, endpoint: null });
      const sup = this.deps.supervisor({
        folder: this.folder, projectDir: this.projectDir, agentsDir, env, envFile,
        onState: (state, error) => {
          if (sup !== this.sup) return;
          if (state === 'failed' && this.state === 'running') this.set({ state: 'failed', error: error ?? 'The runtime stopped.', api: null, endpoint: null });
        },
      });
      this.sup = sup;
      await sup.start();
      const endpoint = sup.endpoint!;
      const api = this.deps.api(endpoint);
      const listed = (await api.listAgents()).map((a) => ({ name: a.name, description: a.description ?? '' }));
      await this.deps.log(`agents: ${listed.map((a) => a.name).join(',')}`);
      agentCheck = true;
      let problems: string | null = null;
      const missing = staged.filter((a) => !listed.some((l) => l.name === a.name));
      if (missing.length) {
        problems = await this.whyRejected(api, missing);
        if (!opts.tolerateAgentErrors) throw new StartError(problems, true);
        await this.deps.log(`agents: rejected ${missing.map((a) => a.name).join(',')}`);
      }
      const byName = new Map(staged.map((a) => [a.name, a]));
      const agents = listed.map((a) => ({ ...a, source: byName.get(a.name)?.source ?? ('built-in' as const), path: byName.get(a.name)?.path ?? `/agents/${a.name}.yaml` }));
      this.set({ state: 'running', error: null, endpoint, api: api as DockerAgentApi, agents });
      return problems;
    } catch (e) {
      await this.sup?.stop().catch(() => {});
      this.sup = null;
      const message = e instanceof Error ? e.message : String(e);
      this.set({ state: 'failed', error: message, api: null, endpoint: null });
      throw e instanceof StartError ? e : new StartError(message, agentCheck);
    } finally {
      this.busy = false;
    }
  }

  /** Staged agents that docker-agent did not load: ask it why (GET /api/agents/<name>). */
  private async whyRejected(api: Pick<DockerAgentApi, 'getAgentConfig'>, missing: StagedAgent[]): Promise<string> {
    const problems: string[] = [];
    for (const a of missing) {
      let why = 'docker-agent did not load it.';
      try {
        await api.getAgentConfig(a.name);
      } catch (e) {
        if (e instanceof Error && e.message) why = stripAnsi(e.message);
      }
      problems.push(`The agent file ${a.source === 'built-in' ? `${a.name}.yaml (built-in)` : a.path} is invalid:\n${why}`);
    }
    return problems.join('\n\n');
  }

  /**
   * The one guarded restart (review U3): asks while a turn runs in this folder; `before` runs
   * only when the restart goes ahead (for example saving the provider).
   */
  restart(reason: string, before?: () => Promise<void>): Promise<StartResult | 'cancelled'> {
    return guardedRestart({
      running: () => this.deps.turnRunning(this.folder),
      ask: () => this.deps.ask(reason, this.folder),
      restart: async () => {
        await before?.();
        await this.deps.log(`runtime: restarting ${this.folder} (${reason})`);
        return this.start({ tolerateAgentErrors: true });
      },
    });
  }

  async stop(): Promise<void> {
    const sup = this.sup;
    this.sup = null;
    if (sup) {
      this.set({ state: 'stopping' });
      await sup.stop().catch(() => {});
    }
    this.set({ state: 'stopped', api: null, endpoint: null, error: null });
  }
}
