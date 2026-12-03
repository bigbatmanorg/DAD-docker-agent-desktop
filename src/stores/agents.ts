// The Agents view (roadmap 0.3 milestone 3): which main view is shown, the selected agent, the
// folder's default agent, and the operations main.tsx provides (restart, helper paths).
import { create } from 'zustand';
import type { ProjectAgentsChoice } from '../runtime/agent-files.ts';

export interface AgentControl {
  home: string;
  folder: string;
  projectDir: string;
  bridge: string;
  runtime: string;
  /**
   * Restarts the runtime on freshly staged agents. Asks first while a turn is running; returns
   * 'cancelled' then, and 'busy' when a start is already under way (nothing was restarted).
   * Otherwise null, or the text of the agents docker-agent rejected (the runtime keeps running
   * with the others).
   */
  restart(reason: string): Promise<string | null | 'cancelled' | 'busy'>;
}

interface AgentsStore {
  view: 'chats' | 'agents';
  selected: string | null;
  folderDefault: string | null;
  /** Agent files in `<folder>/.dad/agents`, and whether the user allowed them (review S2). */
  projectAgents: { names: string[]; choice: ProjectAgentsChoice | null };
  control: AgentControl | null;
  setView(view: 'chats' | 'agents'): void;
  select(name: string | null): void;
}

export const useAgents = create<AgentsStore>((set) => ({
  view: 'chats',
  selected: null,
  folderDefault: null,
  projectAgents: { names: [], choice: null },
  control: null,
  setView: (view) => set({ view }),
  select: (selected) => set({ selected }),
}));
