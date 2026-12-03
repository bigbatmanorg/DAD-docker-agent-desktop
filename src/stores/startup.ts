import { create } from 'zustand';

export type StartupPhase = 'update' | 'folder' | 'provision' | 'starting' | 'running' | 'error';

export interface AgentSummary { name: string; description: string }

export interface StartupState {
  phase: StartupPhase;
  step: string;
  progress: { received: number; total: number } | null;
  error: string | null;
  updateText: string;
  folder: string | null;
  folderProblem: string | null;
  tag: string | null;
  agents: AgentSummary[];
  set(partial: Partial<StartupState>): void;
}

export const useStartup = create<StartupState>((set) => ({
  phase: 'update',
  step: 'Checking for updates…',
  progress: null,
  error: null,
  updateText: '',
  folder: null,
  folderProblem: null,
  tag: null,
  agents: [],
  set: (partial) => set(partial),
}));
