// The Agents view (roadmap 0.3 milestone 3): which main view is shown, the selected agent, the
// folder's default agent, and the operations main.tsx provides (restart, helper paths).
import { create } from 'zustand';

export interface AgentControl {
  home: string;
  folder: string;
  projectDir: string;
  bridge: string;
  runtime: string;
  /**
   * Restarts the runtime on freshly staged agents. Asks first while a turn is running; returns
   * 'cancelled' then. Otherwise null, or the text of the agents docker-agent rejected (the runtime
   * keeps running with the others).
   */
  restart(reason: string): Promise<string | null | 'cancelled'>;
}

interface AgentsStore {
  view: 'chats' | 'agents';
  selected: string | null;
  folderDefault: string | null;
  control: AgentControl | null;
  setView(view: 'chats' | 'agents'): void;
  select(name: string | null): void;
}

export const useAgents = create<AgentsStore>((set) => ({
  view: 'chats',
  selected: null,
  folderDefault: null,
  control: null,
  setView: (view) => set({ view }),
  select: (selected) => set({ selected }),
}));
