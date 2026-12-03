// First-run provider setup, also reachable from the gear button (roadmap milestone 4, step 2).
// The key is kept only in this component's state until it is saved, then cleared.
import { useEffect, useState } from 'react';
import { getEnv } from '../../platform/env.ts';
import { ENDPOINT_KEY_VAR } from '../../runtime/engine-config.ts';
import { validateBaseUrl, validateKey, validateModel } from '../../runtime/provider-input.ts';
import { STARTER_PROVIDERS } from '../../runtime/providers.generated.ts';
import type { Provider } from '../../stores/settings.ts';
import { Button } from '../kit/button.tsx';
import { Input, Label } from '../kit/input.tsx';
import { Select } from '../kit/misc.tsx';
import { cn } from '../utils.ts';

type Choice = 'catalog' | 'custom' | 'environment';

export interface ProviderSetupProps {
  initial: Provider | null;
  /** Variables already saved in DAD_HOME/.env (names only). */
  savedKeys: Set<string>;
  /** Saves the provider; `key` is null when no new key was typed. */
  onSave(provider: Provider, key: { name: string; value: string } | null): Promise<void>;
  onCancel?: () => void;
}

const providerByName = (n: string) => STARTER_PROVIDERS.find((p) => p.name === n);

export function ProviderSetup({ initial, savedKeys, onSave, onCancel }: ProviderSetupProps) {
  const [choice, setChoice] = useState<Choice>(initial?.kind ?? 'catalog');
  const [name, setName] = useState(initial?.kind === 'catalog' ? initial.name : 'anthropic');
  const [model, setModel] = useState(
    initial?.kind === 'catalog' ? initial.model : providerByName('anthropic')!.defaultModel,
  );
  const [baseUrl, setBaseUrl] = useState(initial?.kind === 'custom' ? initial.baseUrl : '');
  const [customModel, setCustomModel] = useState(initial?.kind === 'custom' ? initial.model : '');
  const [key, setKey] = useState('');
  const [inEnv, setInEnv] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);

  const catalogKeyVar = providerByName(name)?.envVars[0] ?? null;
  const keyVar = choice === 'catalog' ? catalogKeyVar : choice === 'custom' ? ENDPOINT_KEY_VAR : null;
  const keySaved = keyVar !== null && savedKeys.has(keyVar) &&
    (choice === 'catalog' || (initial?.kind === 'custom' && initial.hasKey));

  useEffect(() => {
    let live = true;
    if (choice === 'catalog' && catalogKeyVar) void getEnv(catalogKeyVar).then((v) => live && setInEnv(v !== ''));
    else setInEnv(false);
    return () => {
      live = false;
    };
  }, [choice, catalogKeyVar]);

  function pickProvider(n: string) {
    setName(n);
    setModel(providerByName(n)?.defaultModel ?? '');
  }

  async function save() {
    const problems: string[] = [];
    let provider: Provider;
    if (choice === 'catalog') {
      if (!providerByName(name)) problems.push('Choose a provider.');
      const m = validateModel(model.trim());
      if (m) problems.push(m);
      provider = { kind: 'catalog', name, model: model.trim(), keyVar: catalogKeyVar };
    } else if (choice === 'custom') {
      const u = validateBaseUrl(baseUrl.trim());
      if (u) problems.push(u);
      const m = validateModel(customModel.trim());
      if (m) problems.push(m);
      provider = { kind: 'custom', baseUrl: baseUrl.trim(), model: customModel.trim(), hasKey: key !== '' || keySaved };
    } else {
      provider = { kind: 'environment' };
    }
    const k = validateKey(key);
    if (k) problems.push(k);
    setErrors(problems);
    if (problems.length) return;
    setSaving(true);
    try {
      await onSave(provider, key && keyVar ? { name: keyVar, value: key } : null);
      setKey('');
    } catch (e) {
      setErrors([e instanceof Error ? e.message : String(e)]);
    } finally {
      setSaving(false);
    }
  }

  const tab = (c: Choice, label: string) => (
    <button
      type="button"
      role="tab"
      aria-selected={choice === c}
      onClick={() => setChoice(c)}
      className={cn('rounded-md px-3 py-1.5 text-[13px]', choice === c ? 'bg-primary text-primary-foreground' : 'hover:bg-accent')}
    >
      {label}
    </button>
  );

  return (
    <section className="flex flex-col gap-4" aria-label="Provider setup">
      <div>
        <h2 className="text-lg font-semibold">Choose a model provider</h2>
        <p className="text-muted-foreground">DAD's agents use this provider. You can change it later with the gear button.</p>
      </div>
      <div role="tablist" className="flex gap-1">
        {tab('catalog', 'Provider')}
        {tab('custom', 'Custom endpoint')}
        {tab('environment', 'Advanced')}
      </div>

      {choice === 'catalog' && (
        <div className="grid grid-cols-[8rem_1fr] items-center gap-x-3 gap-y-2">
          <Label>Provider</Label>
          <Select
            ariaLabel="Provider"
            value={name}
            onValueChange={pickProvider}
            options={STARTER_PROVIDERS.map((p) => ({ value: p.name, label: p.name }))}
          />
          <Label htmlFor="model">Model</Label>
          <Input id="model" value={model} onChange={(e) => setModel(e.target.value)} />
        </div>
      )}

      {choice === 'custom' && (
        <div className="grid grid-cols-[8rem_1fr] items-center gap-x-3 gap-y-2">
          <Label htmlFor="baseUrl">Base URL</Label>
          <Input id="baseUrl" placeholder="http://localhost:11434/v1" value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} />
          <Label htmlFor="customModel">Model</Label>
          <Input id="customModel" placeholder="qwen3" value={customModel} onChange={(e) => setCustomModel(e.target.value)} />
        </div>
      )}

      {keyVar && (
        <div className="grid grid-cols-[8rem_1fr] items-center gap-x-3 gap-y-1">
          <Label htmlFor="apiKey">API key{choice === 'custom' ? ' (optional)' : ''}</Label>
          <Input id="apiKey" type="password" autoComplete="off" value={key} onChange={(e) => setKey(e.target.value)} />
          <span />
          <p className="text-xs text-muted-foreground">
            {keySaved
              ? 'A key is saved. Leave the field empty to keep it.'
              : inEnv
                ? `DAD will use ${keyVar} from your environment if you leave this empty.`
                : `Stored as ${keyVar} in a private file in DAD's folder.`}
          </p>
        </div>
      )}

      {choice === 'environment' && (
        <p className="text-muted-foreground">
          docker-agent picks the first provider whose key it finds in the environment (for example
          ANTHROPIC_API_KEY or OPENAI_API_KEY). With GITHUB_TOKEN set it picks GitHub Copilot.
        </p>
      )}

      {errors.length > 0 && (
        <ul className="text-destructive" role="alert">
          {errors.map((e) => (
            <li key={e}>{e}</li>
          ))}
        </ul>
      )}

      <div className="flex gap-2">
        <Button onClick={() => void save()} disabled={saving}>
          {saving ? 'Saving…' : 'Save'}
        </Button>
        {onCancel && (
          <Button variant="outline" onClick={onCancel} disabled={saving}>
            Cancel
          </Button>
        )}
      </div>
    </section>
  );
}
