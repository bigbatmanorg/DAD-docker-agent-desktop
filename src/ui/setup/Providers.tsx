// The providers (roadmap 0.5 milestone 2, architecture section 7): the list with key state, Edit
// and Remove, "Add provider", and the default model. The first-run setup is the same form with one
// provider. A typed key is kept only in the form's state until it is saved, then cleared.
import { ChevronDown, Cpu } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { getEnv } from '../../platform/env.ts';
import { join } from '../../platform/paths.ts';
import { useEndpointModels } from '../../runtime/endpoint-models.ts';
import { useChatGPTModels } from '../../runtime/chatgpt-models.ts';
import { validateKey } from '../../runtime/provider-input.ts';
import {
  catalogDefaultModel, catalogKeyVar, providerLabel, removeProvider, saveProviderDraft, SIGN_IN_PROVIDERS,
  type KeyChanges, type ProviderDraft, type ProviderEntry, type ProviderSettings,
} from '../../runtime/providers.ts';
import { STARTER_PROVIDERS } from '../../runtime/providers.generated.ts';
import { useAgents } from '../../stores/agents.ts';
import { Button } from '../kit/button.tsx';
import { confirmAction } from '../kit/confirm.tsx';
import { Input, Label } from '../kit/input.tsx';
import { Select } from '../kit/misc.tsx';
import { cn } from '../utils.ts';
import { ModelList, modelTriggerText } from '../chat/ChatMenus.tsx';
import { ChatGPTSignIn, signInText, signOutChatGPT, useChatGPTStatus } from './ChatGPTSignIn.tsx';

type Kind = ProviderDraft['kind'];

export interface ProvidersProps {
  settings: ProviderSettings;
  /** Variables already saved in DAD_HOME/.env (names only). */
  savedKeys: Set<string>;
  /** Saves the providers and key changes; restarts the runtimes. */
  onSave(next: ProviderSettings, keys: KeyChanges): Promise<void>;
  onCancel?: () => void;
  /** More settings shown in the list view, above Close (Settings, Web search). */
  more?: ReactNode;
}

const kindLabel: Record<Kind, string> = { catalog: 'catalog provider', custom: 'custom endpoint', environment: 'environment (advanced)' };

/** "saved", "from environment" or "none" for a provider's key. */
function useKeyState(p: ProviderEntry, savedKeys: Set<string>): string | null {
  const keyVar = p.kind === 'environment' ? null : p.keyVar;
  const [inEnv, setInEnv] = useState(false);
  useEffect(() => {
    let live = true;
    if (keyVar && !savedKeys.has(keyVar)) void getEnv(keyVar).then((v) => live && setInEnv(v !== ''), () => {});
    return () => {
      live = false;
    };
  }, [keyVar, savedKeys]);
  if (p.kind === 'environment') return null;
  if (keyVar && savedKeys.has(keyVar)) return 'key saved';
  if (keyVar && inEnv) return 'key from environment';
  return 'no key';
}

function SignInState() {
  const [status] = useChatGPTStatus();
  return <>{` · ${signInText(status)}`}</>;
}

const isSignIn = (p: ProviderEntry) => p.kind === 'catalog' && SIGN_IN_PROVIDERS.has(p.id);

function ProviderRow({ p, savedKeys, isDefault, onEdit, onRemove }: { p: ProviderEntry; savedKeys: Set<string>; isDefault: boolean; onEdit(): void; onRemove(): void }) {
  const keyState = useKeyState(p, savedKeys);
  const label = providerLabel(p);
  return (
    <li className="flex items-center gap-3 rounded-md border px-3 py-2" aria-label={`Provider ${label}`}>
      <div className="flex min-w-0 flex-1 flex-col">
        <span className="font-medium">{label}{isDefault ? <span className="ml-2 text-[11px] font-normal text-muted-foreground">default model</span> : null}</span>
        <span className="truncate text-[12px] text-muted-foreground">
          {kindLabel[p.kind]}
          {p.kind === 'custom' ? ` · ${p.baseUrl} · id ${p.id}` : ''}
          {isSignIn(p) ? <SignInState /> : keyState ? ` · ${keyState}` : ''}
        </span>
      </div>
      {p.kind !== 'environment' ? <Button size="sm" variant="outline" aria-label={`Edit ${label}`} onClick={onEdit}>Edit</Button> : null}
      <Button size="sm" variant="outline" aria-label={`Remove ${label}`} onClick={onRemove}>Remove</Button>
    </li>
  );
}

function ProviderForm({ settings, savedKeys, edit, onSave, onCancel }: {
  settings: ProviderSettings;
  savedKeys: Set<string>;
  /** The provider being edited, or null for a new one. */
  edit: ProviderEntry | null;
  onSave: ProvidersProps['onSave'];
  onCancel?: (() => void) | undefined;
}) {
  const first = settings.providers.length === 0;
  const [kind, setKind] = useState<Kind>(edit?.kind ?? 'catalog');
  const taken = new Set(settings.providers.filter((p) => p.id !== edit?.id).map((p) => p.id));
  const [name, setName] = useState(edit?.kind === 'catalog' ? edit.id : STARTER_PROVIDERS.find((p) => !taken.has(p.name))?.name ?? 'anthropic');
  const [label, setLabel] = useState(edit?.kind === 'custom' ? edit.label : '');
  const [baseUrl, setBaseUrl] = useState(edit?.kind === 'custom' ? edit.baseUrl : '');
  const [model, setModel] = useState(edit ? '' : catalogDefaultModel(name) ?? '');
  const [key, setKey] = useState('');
  const [inEnv, setInEnv] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [test, setTest] = useState<{ ids?: string[]; error?: string; running?: boolean } | null>(null);
  const home = useAgents((s) => s.app?.home);
  const runner = useEndpointModels((s) => s.runner);

  const keyVar = kind === 'catalog' ? catalogKeyVar(name) : kind === 'custom' ? (edit?.kind === 'custom' ? edit.keyVar : null) ?? 'new' : null;
  const keySaved = keyVar !== null && keyVar !== 'new' && savedKeys.has(keyVar);
  const needsModel = !settings.defaultModel && kind !== 'environment';
  // ChatGPT: the account's own models replace the catalog default, which a plan may refuse.
  const chatgptIds = useChatGPTModels((s) => s.ids);
  const signInModels = kind === 'catalog' && SIGN_IN_PROVIDERS.has(name) ? chatgptIds : null;
  useEffect(() => {
    if (needsModel && signInModels?.length && !signInModels.includes(model)) setModel(signInModels[0]!);
  }, [needsModel, signInModels]);

  useEffect(() => {
    let live = true;
    if (kind === 'catalog' && keyVar) void getEnv(keyVar).then((v) => live && setInEnv(v !== ''), () => {});
    else setInEnv(false);
    return () => {
      live = false;
    };
  }, [kind, keyVar]);

  function pickCatalog(n: string) {
    setName(n);
    if (!edit) setModel(catalogDefaultModel(n) ?? '');
  }

  async function runTest() {
    if (!runner || !home) return;
    setTest({ running: true });
    try {
      const ids = await runner({
        baseUrl: baseUrl.trim(),
        keyVar: edit?.kind === 'custom' ? edit.keyVar : null,
        envFile: join(home, '.env'),
        ...(key ? { key } : {}),
      });
      setTest({ ids });
    } catch (e) {
      setTest({ error: e instanceof Error ? e.message : String(e) });
    }
  }

  async function save() {
    const draft: ProviderDraft = kind === 'catalog' ? { kind, name } : kind === 'custom' ? { kind, label, baseUrl } : { kind };
    const problems: string[] = [];
    const k = validateKey(key);
    if (k) problems.push(k);
    const r = saveProviderDraft(settings, edit?.id ?? null, draft, key, model);
    if ('error' in r) problems.push(r.error);
    setErrors(problems);
    if (problems.length || 'error' in r) return;
    setSaving(true);
    try {
      await onSave(r.next, r.keys);
      setKey('');
    } catch (e) {
      setErrors([e instanceof Error ? e.message : String(e)]);
    } finally {
      setSaving(false);
    }
  }

  const tab = (c: Kind, text: string) => (
    <button type="button" role="tab" aria-selected={kind === c} disabled={!!edit && edit.kind !== c} onClick={() => setKind(c)}
      className={cn('rounded-md px-3 py-1.5 text-[13px] disabled:opacity-40', kind === c ? 'bg-primary text-primary-foreground' : 'hover:bg-accent')}>
      {text}
    </button>
  );

  return (
    <section className="flex flex-col gap-4" aria-label={edit ? `Edit ${providerLabel(edit)}` : 'Add provider'}>
      <div>
        <h2 className="text-lg font-semibold">{first ? 'Choose a model provider' : edit ? `Edit ${providerLabel(edit)}` : 'Add provider'}</h2>
        {first ? <p className="text-muted-foreground">DAD's agents use this provider. You can add more providers later with the gear button.</p> : null}
      </div>
      {!edit ? (
        <div role="tablist" className="flex gap-1">
          {tab('catalog', 'Provider')}
          {tab('custom', 'Custom endpoint')}
          {tab('environment', 'Advanced')}
        </div>
      ) : null}

      {kind === 'catalog' && (
        <div className="grid grid-cols-[8rem_1fr] items-center gap-x-3 gap-y-2">
          <Label>Provider</Label>
          <Select ariaLabel="Provider" value={name} onValueChange={pickCatalog} disabled={!!edit}
            options={STARTER_PROVIDERS.map((p) => ({ value: p.name, label: p.name, ...(taken.has(p.name) ? { disabled: true } : {}) }))} />
        </div>
      )}

      {kind === 'catalog' && SIGN_IN_PROVIDERS.has(name) && (
        <ChatGPTSignIn onUseModel={settings.defaultModel ? (ref) => onSave({ ...settings, defaultModel: ref }, { set: [], remove: [] }) : undefined} />
      )}

      {kind === 'custom' && (
        <div className="grid grid-cols-[8rem_1fr] items-center gap-x-3 gap-y-2">
          <Label htmlFor="label">Name</Label>
          <Input id="label" placeholder="Local" value={label} onChange={(e) => setLabel(e.target.value)} />
          <Label htmlFor="baseUrl">Base URL</Label>
          <div className="flex gap-2">
            <Input id="baseUrl" placeholder="http://localhost:11434/v1" value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} />
            <Button variant="outline" aria-label="Test" disabled={!baseUrl.trim() || !runner || test?.running} onClick={() => void runTest()}>Test</Button>
          </div>
          {test ? (
            <>
              <span />
              <p className={cn('text-xs', test.error ? 'text-destructive' : 'text-muted-foreground')} role="status">
                {test.running ? 'Listing models…' : test.error ? `Couldn't list models: ${test.error}` : `Found ${test.ids!.length} model${test.ids!.length === 1 ? '' : 's'}.`}
              </p>
            </>
          ) : null}
        </div>
      )}

      {keyVar && (
        <div className="grid grid-cols-[8rem_1fr] items-center gap-x-3 gap-y-1">
          <Label htmlFor="apiKey">API key{kind === 'custom' ? ' (optional)' : ''}</Label>
          <Input id="apiKey" type="password" autoComplete="off" value={key} onChange={(e) => setKey(e.target.value)} />
          <span />
          <p className="text-xs text-muted-foreground">
            {keySaved
              ? 'A key is saved. Leave the field empty to keep it.'
              : inEnv
                ? `DAD will use ${keyVar} from your environment if you leave this empty.`
                : kind === 'custom' && keyVar === 'new' ? 'Stored in a private file in DAD\'s folder.' : `Stored as ${keyVar} in a private file in DAD's folder.`}
          </p>
        </div>
      )}

      {needsModel && (
        <div className="grid grid-cols-[8rem_1fr] items-center gap-x-3 gap-y-2">
          <Label htmlFor="defaultModel">Default model</Label>
          <Input id="defaultModel" list="dad-test-models" placeholder={kind === 'custom' ? 'qwen3' : ''} value={model} onChange={(e) => setModel(e.target.value)} />
          {test?.ids ?? signInModels ? <datalist id="dad-test-models">{(test?.ids ?? signInModels ?? []).map((m) => <option key={m} value={m} />)}</datalist> : null}
        </div>
      )}

      {kind === 'environment' && (
        <p className="text-muted-foreground">
          docker-agent may also use keys from the environment (for example ANTHROPIC_API_KEY or
          OPENAI_API_KEY). Alone in the list, docker-agent picks the first provider whose key it finds;
          with GITHUB_TOKEN set it picks GitHub Copilot.
        </p>
      )}

      {errors.length > 0 && (
        <ul className="text-destructive" role="alert">
          {errors.map((e) => <li key={e}>{e}</li>)}
        </ul>
      )}

      <div className="flex gap-2">
        <Button onClick={() => void save()} disabled={saving}>{saving ? 'Saving…' : 'Save'}</Button>
        {onCancel && <Button variant="outline" onClick={onCancel} disabled={saving}>Cancel</Button>}
      </div>
    </section>
  );
}

function DefaultModel({ settings, onSave }: { settings: ProviderSettings; onSave: ProvidersProps['onSave'] }) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!settings.providers.some((p) => p.kind !== 'environment')) return null;
  const pick = async (ref: string | null) => {
    setOpen(false);
    if (!ref || ref === settings.defaultModel) return;
    try {
      setError(null);
      await onSave({ ...settings, defaultModel: ref }, { set: [], remove: [] });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };
  return (
    <div className="flex flex-col gap-1">
      <Label>Default model</Label>
      <button className="flex h-8 items-center gap-2 rounded-md border px-2 text-left text-[13px] hover:bg-accent" aria-label="Default model" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Cpu className="size-4 text-muted-foreground" />
        <span className="flex-1 truncate">{settings.defaultModel ? `${modelTriggerText(settings.defaultModel, { ...settings, defaultModel: null })}` : 'chosen by docker-agent'}</span>
        <ChevronDown className="size-3.5 text-muted-foreground" />
      </button>
      {open ? (
        <div role="group" aria-label="Choose the default model" className="flex flex-col gap-0.5 rounded-md border p-1">
          <ModelList chosen={settings.defaultModel} onPick={(r) => void pick(r)} noDefault />
        </div>
      ) : null}
      <p className="text-xs text-muted-foreground">New chats and agents with <code>model: auto</code> use it. Changing it restarts the runtimes.</p>
      {error ? <p className="text-xs text-destructive" role="alert">{error}</p> : null}
    </div>
  );
}

/** The providers screen; with no provider yet, the add form alone (first run). */
export function Providers({ settings, savedKeys, onSave, onCancel, more }: ProvidersProps) {
  const [editing, setEditing] = useState<string | 'new' | null>(null);
  const [error, setError] = useState<string | null>(null);
  if (settings.providers.length === 0) return <ProviderForm settings={settings} savedKeys={savedKeys} edit={null} onSave={onSave} onCancel={onCancel} />;
  if (editing) {
    const edit = editing === 'new' ? null : settings.providers.find((p) => p.id === editing) ?? null;
    return (
      <ProviderForm key={editing} settings={settings} savedKeys={savedKeys} edit={edit}
        onSave={async (n, k) => { await onSave(n, k); setEditing(null); }} onCancel={() => setEditing(null)} />
    );
  }
  const remove = async (p: ProviderEntry) => {
    const r = removeProvider(settings, p.id);
    if ('error' in r) return setError(r.error);
    const ok = await confirmAction({
      title: `Remove ${providerLabel(p)}?`,
      body: `Chats that use its models keep them; their next message shows an error until you choose another model.${r.keys.remove.length ? ' Its saved key is deleted.' : ''}${isSignIn(p) ? ' You are signed out of ChatGPT.' : ''} The runtimes restart.`,
      confirmLabel: 'Remove',
      destructive: true,
    });
    if (!ok) return;
    try {
      setError(null);
      await onSave(r.next, r.keys);
      if (isSignIn(p)) await signOutChatGPT();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };
  return (
    <section className="flex flex-col gap-4" aria-label="Providers">
      <div>
        <h2 className="text-lg font-semibold">Providers</h2>
        <p className="text-muted-foreground">Every provider's models can be chosen per chat. Keys and sign-ins are stored in private files in DAD's folder.</p>
      </div>
      <ul className="flex flex-col gap-2">
        {settings.providers.map((p) => (
          <ProviderRow key={p.id} p={p} savedKeys={savedKeys} isDefault={!!settings.defaultModel?.startsWith(`${p.id}/`)}
            onEdit={() => setEditing(p.id)} onRemove={() => void remove(p)} />
        ))}
      </ul>
      {error ? <p className="text-destructive" role="alert">{error}</p> : null}
      <div><Button variant="outline" onClick={() => setEditing('new')}>Add provider</Button></div>
      <DefaultModel settings={settings} onSave={onSave} />
      {more ? <div className="border-t pt-4">{more}</div> : null}
      {onCancel ? <div><Button variant="outline" onClick={onCancel}>Close</Button></div> : null}
    </section>
  );
}
