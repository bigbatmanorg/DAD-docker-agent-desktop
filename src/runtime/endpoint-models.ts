// The models a custom endpoint serves (roadmap 0.5 milestone 1), listed by `dad-bridge list-models`
// (architecture section 3.4c). The list is kept in memory per window and refreshed on demand; the
// key is read by the helper from DAD_HOME/.env and never passes through here.
import { create } from 'zustand';
import { join } from '../platform/paths.ts';
import { spawnHelper } from '../platform/proc.ts';
import type { ProviderEntry, ProviderSettings } from './providers.ts';

export interface EndpointRequest {
  baseUrl: string;
  keyVar: string | null;
  /** DAD_HOME/.env; the helper reads keyVar from it. */
  envFile: string;
  /** A key typed but not saved yet ("Test" in the provider form); travels only on stdin. */
  key?: string;
}

/** Lists an endpoint's model ids; throws with the helper's message. */
export type ListModels = (req: EndpointRequest) => Promise<string[]>;

export interface EndpointList {
  ids: string[] | null;
  error: string | null;
  loading: boolean;
}

export const endpointKey = (r: EndpointRequest) => `${r.baseUrl.replace(/\/+$/, '')}\n${r.keyVar ?? ''}`;

/** The request that lists one custom endpoint's models. */
export function requestFor(p: Extract<ProviderEntry, { kind: 'custom' }>, home: string): EndpointRequest {
  return { baseUrl: p.baseUrl, keyVar: p.keyVar, envFile: join(home, '.env') };
}

/** Every custom endpoint in settings with the request that lists its models. */
export function endpointRequests(s: ProviderSettings, home: string | null | undefined): { provider: Extract<ProviderEntry, { kind: 'custom' }>; req: EndpointRequest }[] {
  if (!home) return [];
  return s.providers.flatMap((p) => (p.kind === 'custom' ? [{ provider: p, req: requestFor(p, home) }] : []));
}

/** Runs `dad-bridge list-models` with the request as one JSON line on stdin. */
export function helperListModels(bridge: string): ListModels {
  return async (req) => {
    const proc = await spawnHelper(bridge, ['list-models']);
    let ids: string[] | null = null;
    let error: string | null = null;
    proc.onLine((line) => {
      try {
        const ev = JSON.parse(line) as { event?: string; ids?: unknown; message?: string };
        if (ev.event === 'models' && Array.isArray(ev.ids)) ids = ev.ids.filter((x): x is string => typeof x === 'string');
        else if (ev.event === 'error') error = ev.message ?? 'unknown error';
      } catch {
        // not JSON: ignore
      }
    });
    await proc.writeLine(JSON.stringify(req));
    await proc.closeStdin();
    const code = await proc.exited;
    if (ids && code === 0) return ids;
    throw new Error(error ?? (proc.stderrText().trim() || `dad-bridge list-models exited with ${code}`));
  };
}

interface EndpointModelsStore {
  lists: Record<string, EndpointList>;
  runner: ListModels | null;
  setRunner(r: ListModels | null): void;
  /** Lists the endpoint's models once; `force` lists them again (the refresh button). */
  load(req: EndpointRequest, force?: boolean): Promise<void>;
}

const inFlight = new Map<string, Promise<void>>();

export const useEndpointModels = create<EndpointModelsStore>((set, get) => ({
  lists: {},
  runner: null,
  setRunner: (runner) => set({ runner }),
  async load(req, force = false) {
    const key = endpointKey(req);
    const cur = get().lists[key];
    if (inFlight.has(key)) return inFlight.get(key);
    if (cur?.ids && !force) return;
    const runner = get().runner;
    if (!runner) return;
    const put = (l: EndpointList) => set({ lists: { ...get().lists, [key]: l } });
    put({ ids: cur?.ids ?? null, error: null, loading: true });
    const p = runner(req).then(
      (ids) => put({ ids, error: null, loading: false }),
      (e: unknown) => put({ ids: null, error: e instanceof Error ? e.message : String(e), loading: false }),
    ).finally(() => inFlight.delete(key));
    inFlight.set(key, p);
    return p;
  },
}));
