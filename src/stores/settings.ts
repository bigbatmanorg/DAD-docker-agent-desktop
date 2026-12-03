// DAD_HOME/settings.json (architecture section 7). Unknown fields are kept; a missing or
// unreadable file means defaults.
import { create } from 'zustand';
import { exists, readText, withLock, writeText } from '../platform/fs.ts';
import { isWindows, join } from '../platform/paths.ts';

export type Provider =
  | { kind: 'catalog'; name: string; model: string; keyVar: string | null }
  | { kind: 'custom'; baseUrl: string; model: string; hasKey: boolean }
  | { kind: 'environment' };

export interface Settings {
  schemaVersion: 1;
  provider: Provider | null;
  defaultAgent: string;
  recentFolders: string[];
  theme: 'system' | 'light' | 'dark';
  [unknown: string]: unknown;
}

export const DEFAULT_SETTINGS: Settings = {
  schemaVersion: 1,
  provider: null,
  defaultAgent: 'assistant',
  recentFolders: [],
  theme: 'system',
};

const MAX_RECENT = 10;

function validProvider(p: unknown): Provider | null {
  if (!p || typeof p !== 'object') return null;
  const o = p as Record<string, unknown>;
  if (o.kind === 'catalog' && typeof o.name === 'string' && typeof o.model === 'string') {
    return { kind: 'catalog', name: o.name, model: o.model, keyVar: typeof o.keyVar === 'string' ? o.keyVar : null };
  }
  if (o.kind === 'custom' && typeof o.baseUrl === 'string' && typeof o.model === 'string') {
    return { kind: 'custom', baseUrl: o.baseUrl, model: o.model, hasKey: o.hasKey === true };
  }
  if (o.kind === 'environment') return { kind: 'environment' };
  return null;
}

/** Parses settings.json text; anything missing or invalid falls back to the default. */
export function parseSettings(text: string | null): Settings {
  let raw: Record<string, unknown> = {};
  if (text) {
    try {
      const v = JSON.parse(text);
      if (v && typeof v === 'object' && !Array.isArray(v)) raw = v as Record<string, unknown>;
    } catch {
      raw = {};
    }
  }
  return {
    ...raw,
    schemaVersion: 1,
    provider: validProvider(raw.provider),
    defaultAgent: typeof raw.defaultAgent === 'string' && raw.defaultAgent ? raw.defaultAgent : DEFAULT_SETTINGS.defaultAgent,
    recentFolders: Array.isArray(raw.recentFolders) ? raw.recentFolders.filter((x): x is string => typeof x === 'string').slice(0, MAX_RECENT) : [],
    theme: raw.theme === 'light' || raw.theme === 'dark' ? raw.theme : 'system',
  };
}

/** Puts folder first, removes duplicates (case-insensitive on Windows), keeps at most 10. */
export function addRecentFolder(list: string[], folder: string, win = isWindows()): string[] {
  const same = (a: string) => (win ? a.toLowerCase() === folder.toLowerCase() : a === folder);
  return [folder, ...list.filter((x) => !same(x))].slice(0, MAX_RECENT);
}

export const settingsPath = (home: string) => join(home, 'settings.json');

export async function loadSettings(home: string): Promise<Settings> {
  const path = settingsPath(home);
  try {
    return parseSettings((await exists(path)) ? await readText(path) : null);
  } catch {
    return parseSettings(null);
  }
}

export async function saveSettings(home: string, s: Settings): Promise<void> {
  await writeText(settingsPath(home), JSON.stringify(s, null, 2) + '\n');
}

interface SettingsStore {
  home: string | null;
  settings: Settings;
  load(home: string): Promise<Settings>;
  update(patch: Partial<Settings>): Promise<Settings>;
}

export const useSettings = create<SettingsStore>((set, get) => ({
  home: null,
  settings: DEFAULT_SETTINGS,
  async load(home) {
    const settings = await loadSettings(home);
    set({ home, settings });
    return settings;
  },
  async update(patch) {
    const { home } = get();
    if (!home) throw new Error('settings are not loaded');
    // Re-read under the file lock so fields written by another window are kept.
    const settings = await withLock(settingsPath(home), async () => {
      const next = { ...(await loadSettings(home)), ...patch } as Settings;
      await saveSettings(home, next);
      return next;
    });
    set({ settings });
    return settings;
  },
}));
