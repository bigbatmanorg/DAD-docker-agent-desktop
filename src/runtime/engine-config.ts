// What the runtime start derives from the providers in settings (architecture section 7).
import { exists, writeText } from '../platform/fs.ts';
import { isWindows, join } from '../platform/paths.ts';
import { templateBaseUrl, underlyingProvider, type ProviderSettings } from './providers.ts';

export { ENDPOINT_KEY_VAR } from './providers.ts';

export interface EngineSetup {
  configYaml: string;
  /** Value for DOCKER_AGENT_DEFAULT_MODEL, or null when it must not be set. */
  defaultModel: string | null;
}

/** JSON strings are valid YAML double-quoted scalars. */
const yamlString = (s: string) => JSON.stringify(s);

/** provider_opts keys of the plain values (docker-agent's names, DOCKER-AGENT-FACTS "Provider blocks"). */
const OPTS: Record<string, string> = { apiVersion: 'api_version', region: 'region', profile: 'profile', project: 'project', location: 'location' };

/**
 * config.yaml with one `providers:` block per custom endpoint and per catalog provider or route
 * with plain values (milestone 23: Azure's address, Cloudflare's account, Bedrock's region, Vertex's
 * project, Ollama's address), and the default model. A block named like a catalog provider takes
 * its place (`provider:` keeps the catalog entry's behaviour).
 */
export function engineSetup(s: ProviderSettings): EngineSetup {
  const lines = ['version: v1'];
  const blocks: string[][] = [];
  for (const p of s.providers) {
    if (p.kind === 'custom') {
      blocks.push([
        `  ${p.id}:`,
        '    api_type: openai_chatcompletions',
        `    base_url: ${yamlString(p.baseUrl.replace(/\/+$/, ''))}`,
        // A token_key whose variable is not set stops the model from starting: only with a key.
        ...(p.keyVar ? [`    token_key: ${p.keyVar}`] : []),
      ]);
      continue;
    }
    if (p.kind !== 'catalog') continue;
    const o = p.options ?? {};
    const base = o.baseUrl ?? templateBaseUrl(p.id, o);
    const opts = Object.entries(OPTS).flatMap(([k, name]) => (o[k as keyof typeof o] ? [`      ${name}: ${yamlString(o[k as keyof typeof o]!)}`] : []));
    if (!base && !opts.length && underlyingProvider(p.id) === p.id) continue;
    blocks.push([
      `  ${p.id}:`,
      `    provider: ${underlyingProvider(p.id)}`,
      ...(base ? [`    base_url: ${yamlString(base.replace(/\/+$/, ''))}`] : []),
      ...(p.keyVar ? [`    token_key: ${p.keyVar}`] : []),
      ...(opts.length ? ['    provider_opts:', ...opts] : []),
    ]);
  }
  if (blocks.length) lines.push('providers:', ...blocks.flat());
  return { configYaml: lines.join('\n') + '\n', defaultModel: s.defaultModel };
}

/** The built-in agents' shared memory (0.5 milestone 4): one file for every folder and window. */
export const memoryDbPath = (home: string) => join(home, 'memory', 'memory.db');

/**
 * The environment the helper passes to docker-agent: the default model (when set) and
 * DAD_MEMORY_DB, which the built-in agent files use as `path: ${env.DAD_MEMORY_DB}`. A path derived
 * from DAD_HOME, so it may travel this way (CLAUDE.md rule 6).
 */
export function engineEnv(home: string, setup: EngineSetup): Record<string, string> {
  return { ...(setup.defaultModel ? { DOCKER_AGENT_DEFAULT_MODEL: setup.defaultModel } : {}), DAD_MEMORY_DB: memoryDbPath(home) };
}

export interface EngineStart {
  env: Record<string, string>;
  /** DAD_HOME/.env when it exists, else '' */
  envFile: string;
}

/**
 * The SHELL a runtime gets (roadmap milestone 25). docker-agent's `shell` tool runs `$SHELL` on Linux
 * (`pkg/shellpath` DetectUnixShell), so a user whose login shell is fish got fish, and models write
 * POSIX syntax (heredocs, `F=…`). On Linux DAD sets bash, else /bin/sh; on Windows nothing changes
 * (docker-agent picks PowerShell and says so in the tool's description).
 */
export async function runtimeShell(windows: boolean, has: (path: string) => Promise<boolean>): Promise<Record<string, string>> {
  if (windows) return {};
  return { SHELL: (await has('/bin/bash')) ? '/bin/bash' : '/bin/sh' };
}

/** Writes engine/config/config.yaml and returns the environment for the helper config. */
export async function writeEngineConfig(home: string, s: ProviderSettings): Promise<EngineStart> {
  const setup = engineSetup(s);
  await writeText(join(home, 'engine', 'config', 'config.yaml'), setup.configYaml);
  const envPath = join(home, '.env');
  return {
    env: { ...engineEnv(home, setup), ...(await runtimeShell(isWindows(), exists)) },
    envFile: (await exists(envPath)) ? envPath : '',
  };
}
