// Model choice per chat (roadmap 0.3 milestone 2, several providers since 0.5 milestone 2): what
// "Default" means for the providers in settings, and how a typed model name becomes a model
// reference for the run request.
import type { SafetyPolicy } from '../sdk/index.ts';
import { refProvider, type ProviderSettings } from './providers.ts';

/** The reference DOCKER_AGENT_DEFAULT_MODEL is set to, or null (docker-agent chooses). */
export function defaultModelRef(s: ProviderSettings): string | null {
  return s.defaultModel;
}

/** "Default (<name>)" label: the default model's name. */
export function defaultModelName(s: ProviderSettings): string {
  return s.defaultModel ? modelLabel(s.defaultModel) : 'chosen by docker-agent';
}

/**
 * A typed model: "provider/name" is used as is; a bare name gets the prefix of the default
 * model's provider, else of the first custom or catalog provider. Returns null for text that
 * cannot be a model reference.
 */
export function modelRefFromInput(input: string, s: ProviderSettings): string | null {
  const t = input.trim();
  if (!t || /\s/.test(t) || !/^[\w./:@+-]{1,200}$/.test(t)) return null;
  if (t.includes('/')) return t;
  const id = (s.defaultModel ? refProvider(s.defaultModel) : '') || s.providers.find((p) => p.kind !== 'environment')?.id;
  return id ? `${id}/${t}` : null;
}

/** The model name part of a reference, for display. */
export const modelLabel = (ref: string) => ref.slice(ref.indexOf('/') + 1) || ref;

/**
 * docker-agent's safety policies (pkg/session/session.go, pkg/runtime/toolexec/permissions.go;
 * checked against the mock in test/integration/composer.test.ts). '' is the policy of a chat that
 * never chose one.
 */
export const POLICIES: { value: SafetyPolicy | ''; label: string; description: string }[] = [
  { value: 'strict', label: 'Ask for everything', description: 'Every tool call waits for your approval, also reading files.' },
  { value: '', label: 'Ask before changes', description: 'Read-only tools run; writes, commands and other tools wait for your approval.' },
  { value: 'balanced', label: 'Allow safe commands', description: 'Read-only tools and commands docker-agent classifies as safe run; the rest asks.' },
  { value: 'restricted', label: 'Safe only, never ask', description: 'Read-only tools and safe commands run; everything else is refused without asking.' },
  { value: 'autonomous', label: 'Allow everything', description: 'Every tool call runs without asking, including writes and shell commands.' },
];

/** The effective policy of a session: a chat that never chose one but has auto-approve on is autonomous. */
export function sessionPolicy(s: { safety_policy?: string; tools_approved?: boolean } | null): SafetyPolicy | '' {
  const p = s?.safety_policy ?? '';
  if (!p) return s?.tools_approved ? 'autonomous' : '';
  // Legacy values as docker-agent normalises them; anything unknown counts as strict.
  if (p === 'unsafe') return 'autonomous';
  if (p === 'safer' || p === 'safe-auto') return 'balanced';
  return POLICIES.some((x) => x.value === p) ? (p as SafetyPolicy) : 'strict';
}
