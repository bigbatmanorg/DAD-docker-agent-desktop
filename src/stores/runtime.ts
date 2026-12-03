// The running runtime of this window: its API client and agent list.
import { create } from 'zustand';
import { DockerAgentApi } from '../client/api.ts';
import { fetchTransport, type Endpoint } from '../client/transport.ts';
import type { AgentSource } from '../runtime/staging.ts';
import type { SupervisorState } from '../runtime/supervisor.ts';

export interface AgentInfo { name: string; description: string; source: AgentSource }

interface RuntimeStore {
  state: SupervisorState;
  api: DockerAgentApi | null;
  agents: AgentInfo[];
  folder: string | null;
  projectDir: string | null;
  /** Set while the runtime is running. */
  connect(endpoint: Endpoint, agents: AgentInfo[], folder: string, projectDir: string): void;
  setState(state: SupervisorState): void;
}

export const useRuntime = create<RuntimeStore>((set) => ({
  state: 'stopped',
  api: null,
  agents: [],
  folder: null,
  projectDir: null,
  connect(endpoint, agents, folder, projectDir) {
    set({ state: 'running', api: new DockerAgentApi(fetchTransport(endpoint)), agents, folder, projectDir });
  },
  setState(state) {
    set(state === 'running' ? { state } : { state, api: null });
  },
}));
