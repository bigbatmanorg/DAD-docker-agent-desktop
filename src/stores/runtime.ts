// The running runtime of this window: its API client and agent list.
import { create } from 'zustand';
import { DockerAgentApi } from '../client/api.ts';
import { fetchTransport, type Endpoint } from '../client/transport.ts';
import type { AgentSource } from '../runtime/staging.ts';
import type { SupervisorState } from '../runtime/supervisor.ts';
import { isWindows } from '../platform/paths.ts';

/** path: the file the agent was staged from ('/agents/<name>.yaml' for a built-in). */
export interface AgentInfo { name: string; description: string; source: AgentSource; path: string }

interface RuntimeStore {
  state: SupervisorState;
  api: DockerAgentApi | null;
  agents: AgentInfo[];
  folder: string | null;
  projectDir: string | null;
  /** Why the runtime stopped while it was running; null otherwise. */
  stopped: string | null;
  /** Set while the runtime is running. */
  connect(endpoint: Endpoint, agents: AgentInfo[], folder: string, projectDir: string): void;
  setState(state: SupervisorState, error?: string | null): void;
}

export const useRuntime = create<RuntimeStore>((set) => ({
  state: 'stopped',
  api: null,
  agents: [],
  folder: null,
  projectDir: null,
  stopped: null,
  connect(endpoint, agents, folder, projectDir) {
    // WebView2 delivers fetch() streams (and keeps less memory than XMLHttpRequest, docs/PROGRESS.md);
    // WebKitGTK does not.
    set({ state: 'running', api: new DockerAgentApi(fetchTransport(endpoint, { streamWith: isWindows() ? 'fetch' : 'xhr' })), agents, folder, projectDir, stopped: null });
  },
  setState(state, error) {
    if (state === 'running') set({ state });
    else if (state === 'failed') set({ state, api: null, stopped: error ?? 'The runtime stopped.' });
    else set({ state, api: null });
  },
}));
