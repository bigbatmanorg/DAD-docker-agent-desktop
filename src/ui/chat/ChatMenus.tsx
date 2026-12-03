// Chat header menus (roadmap 0.3 milestone 2): the model of the chat and its permission mode
// (docker-agent safety policy). Plain toggle buttons with an inline list, because UI Automation on
// Windows cannot open Radix dropdown triggers (docs/PROGRESS.md).
import { Check, ChevronDown, Cpu, RefreshCw, Shield, ShieldOff } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { defaultModelName, defaultModelRef, modelLabel, modelRefFromInput, POLICIES, sessionPolicy } from '../../runtime/models.ts';
import type { ModelChoice, SafetyPolicy } from '../../sdk/index.ts';
import { endpointKey, endpointRequest, useEndpointModels } from '../../runtime/endpoint-models.ts';
import { useAgents } from '../../stores/agents.ts';
import { useConversations, type ConversationEntry } from '../../stores/conversations.ts';
import { useFolderApi } from '../../stores/runtime.ts';
import { useSettings } from '../../stores/settings.ts';
import { Input } from '../kit/input.tsx';
import { cn } from '../utils.ts';

/** Closes on Escape and on a click outside. */
function usePopover(): [boolean, (v: boolean) => void, React.RefObject<HTMLDivElement | null>] {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);
  return [open, setOpen, ref];
}

export const triggerClass = 'flex h-6 items-center gap-1 whitespace-nowrap rounded-md border px-1.5 text-[11px] hover:bg-accent';
export const itemClass = 'flex w-full items-start gap-2 rounded-sm px-2 py-1.5 text-left text-[12px] hover:bg-accent focus-visible:bg-accent';

/**
 * The list of models to choose from (roadmap 0.5 milestone 1): "Default (<name>)", the custom
 * endpoint's models (listed by the helper, also before a chat's first run), then the models
 * docker-agent lists for the chat that are not already shown. Search filters the whole list; a
 * typed name can be used too.
 */
export function ModelList({ chosen, onPick, chatModels, chatNote }: {
  chosen: string | null;
  onPick: (ref: string | null) => void;
  /** docker-agent's list for the chat (null while loading or when there is no chat yet). */
  chatModels?: ModelChoice[] | null;
  /** Why docker-agent's list is missing. */
  chatNote?: string | null;
}) {
  const provider = useSettings((s) => s.settings.provider);
  const home = useAgents((s) => s.app?.home);
  const req = endpointRequest(provider, home);
  const key = req ? endpointKey(req) : '';
  const endpoint = useEndpointModels((s) => (key ? s.lists[key] : undefined));
  const load = useEndpointModels((s) => s.load);
  const [query, setQuery] = useState('');
  useEffect(() => {
    if (req) void load(req);
  }, [key]);
  const defName = defaultModelName(provider);
  const q = query.trim().toLowerCase();
  const match = (ref: string) => !q || ref.toLowerCase().includes(q);
  const endpointRefs = (endpoint?.ids ?? []).map((id) => `endpoint/${id}`);
  const shown = new Set(endpointRefs);
  const rest = (chatModels ?? []).filter((m) => !shown.has(m.ref));
  const listedEndpoint = endpointRefs.filter(match);
  const listedRest = rest.filter((m) => match(m.ref) || m.name.toLowerCase().includes(q));
  const typed = modelRefFromInput(query, provider);
  const offerTyped = typed && !listedEndpoint.includes(typed) && !listedRest.some((m) => m.ref === typed);
  // The note about docker-agent's list matters only for catalog providers: an endpoint lists its own.
  const note = provider?.kind === 'custom' ? null : chatNote;
  return (
    <>
      <div className="flex items-center gap-1">
        <Input aria-label="Search or type a model" placeholder="Search or type a model…" className="h-7" value={query} autoFocus onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && typed) onPick(typed); }} />
        {req ? (
          <button className="flex size-7 shrink-0 items-center justify-center rounded-md hover:bg-accent" aria-label="Refresh models" title="List the endpoint's models again" onClick={() => void load(req, true)}>
            <RefreshCw className={cn('size-3.5', endpoint?.loading && 'animate-spin')} />
          </button>
        ) : null}
      </div>
      <div className="max-h-64 overflow-auto">
        <button className={itemClass} onClick={() => onPick(null)}>
          <Check className={cn('mt-0.5 size-3.5 shrink-0', chosen ? 'invisible' : '')} />
          <span>Default ({defName})</span>
        </button>
        {listedEndpoint.map((ref) => (
          <button key={ref} className={itemClass} aria-current={chosen === ref ? 'true' : undefined} onClick={() => onPick(ref)}>
            <Check className={cn('mt-0.5 size-3.5 shrink-0', chosen === ref ? '' : 'invisible')} />
            <span className="min-w-0 break-all">{ref}</span>
          </button>
        ))}
        {listedRest.map((m) => (
          <button key={m.ref} className={itemClass} aria-current={chosen === m.ref ? 'true' : undefined} onClick={() => onPick(m.ref)}>
            <Check className={cn('mt-0.5 size-3.5 shrink-0', chosen === m.ref ? '' : 'invisible')} />
            <span className="min-w-0 break-all">{m.ref}{m.is_default ? ' (agent default)' : ''}</span>
          </button>
        ))}
        {offerTyped ? (
          <button className={itemClass} onClick={() => onPick(typed)}>
            <Check className="invisible mt-0.5 size-3.5 shrink-0" />
            <span className="min-w-0 break-all">Use {typed}</span>
          </button>
        ) : null}
        {endpoint?.loading && !endpoint.ids ? <div className="px-2 py-1 text-[11px] text-muted-foreground">Listing the endpoint's models…</div> : null}
        {endpoint?.error ? <div className="px-2 py-1 text-[11px] text-destructive">Couldn't list models: {endpoint.error}</div> : null}
        {chatModels === null && !req ? <div className="px-2 py-1 text-[11px] text-muted-foreground">Loading…</div> : null}
        {note ? <div className="px-2 py-1 text-[11px] text-muted-foreground">{note}</div> : null}
      </div>
    </>
  );
}

export function ModelMenu({ entry }: { entry: ConversationEntry }) {
  const id = entry.sessionId;
  const chosen = useConversations((s) => s.folders[entry.folder]?.chats[id]?.model ?? null);
  const setModel = useConversations((s) => s.setModel);
  const api = useFolderApi(entry.folder);
  const provider = useSettings((s) => s.settings.provider);
  const [open, setOpen, ref] = usePopover();
  const [models, setModels] = useState<ModelChoice[] | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const defName = defaultModelName(provider);

  useEffect(() => {
    if (!open || !api) return;
    setNote(null);
    // Listed by docker-agent only after the chat's first turn on this runtime (404 before).
    api.getSessionModels(id).then(
      (r) => setModels(r.models ?? []),
      () => {
        setModels([]);
        setNote('docker-agent lists models after the first message of this chat. You can type a model name.');
      },
    );
  }, [open, api, id]);

  const pick = (ref: string | null) => {
    setOpen(false);
    // Back to Default after an override: send the default once (docker-agent keeps an override).
    const reset = ref === null && chosen ? models?.find((m) => m.is_default)?.ref ?? defaultModelRef(provider) : null;
    void setModel(id, ref, reset);
  };

  return (
    <div className="relative" ref={ref}>
      <button className={triggerClass} aria-expanded={open} aria-label="Model" title="Model for this chat" onClick={() => setOpen(!open)}>
        <Cpu className="size-3.5 text-muted-foreground" />
        <span className="max-w-36 truncate">{chosen ? modelLabel(chosen) : `Default (${defName})`}</span>
        <ChevronDown className="size-3 text-muted-foreground" />
      </button>
      {open ? (
        <div role="group" aria-label="Choose the model" className="absolute right-0 top-7 z-40 flex w-72 flex-col gap-0.5 rounded-md border bg-popover p-1 shadow-md">
          <ModelList chosen={chosen} onPick={pick} chatModels={models} chatNote={note} />
        </div>
      ) : null}
    </div>
  );
}

export function PolicyMenu({ entry }: { entry: ConversationEntry }) {
  const setPolicy = useConversations((s) => s.setPolicy);
  const [open, setOpen, ref] = usePopover();
  const current = sessionPolicy(entry.session);
  const cur = POLICIES.find((p) => p.value === current) ?? POLICIES[0]!;
  const loose = current === 'autonomous';
  return (
    <div className="relative" ref={ref}>
      <button className={cn(triggerClass, loose && 'border-destructive font-semibold text-destructive')} aria-expanded={open} aria-label="Permission mode" disabled={!entry.session} onClick={() => setOpen(!open)}>
        {loose ? <ShieldOff className="size-3.5" /> : <Shield className="size-3.5 text-muted-foreground" />}
        <span>{cur.label}</span>
        <ChevronDown className="size-3 text-muted-foreground" />
      </button>
      {open ? (
        <div role="group" aria-label="Choose the permission mode" className="absolute right-0 top-7 z-40 flex w-80 flex-col gap-0.5 rounded-md border bg-popover p-1 shadow-md">
          {POLICIES.map((p) => (
            <button key={p.value || 'default'} className={itemClass} onClick={() => { setOpen(false); if (p.value !== current) void setPolicy(entry.sessionId, p.value as SafetyPolicy); }}>
              <Check className={cn('mt-0.5 size-3.5 shrink-0', p.value === current ? '' : 'invisible')} />
              <span className="flex min-w-0 flex-col">
                <span className={cn('font-medium', p.value === 'autonomous' && 'text-destructive')}>{p.label}</span>
                <span className="text-[11px] text-muted-foreground">{p.description}</span>
              </span>
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
