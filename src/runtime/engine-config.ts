// What the runtime start derives from the provider setting (architecture section 7).
import { exists, writeText } from '../platform/fs.ts';
import { join } from '../platform/paths.ts';
import type { Provider } from '../stores/settings.ts';

export const ENDPOINT_KEY_VAR = 'DAD_ENDPOINT_KEY';

export interface EngineSetup {
  configYaml: string;
  /** Value for DOCKER_AGENT_DEFAULT_MODEL, or null when it must not be set. */
  defaultModel: string | null;
  /** The variable the provider's key is stored under in .env, or null. */
  keyVar: string | null;
}

/** JSON strings are valid YAML double-quoted scalars. */
const yamlString = (s: string) => JSON.stringify(s);

export function engineSetup(provider: Provider | null): EngineSetup {
  if (!provider || provider.kind === 'environment') {
    return { configYaml: 'version: v1\n', defaultModel: null, keyVar: null };
  }
  if (provider.kind === 'catalog') {
    return { configYaml: 'version: v1\n', defaultModel: `${provider.name}/${provider.model}`, keyVar: provider.keyVar };
  }
  const lines = [
    'version: v1',
    'providers:',
    '  endpoint:',
    '    api_type: openai_chatcompletions',
    `    base_url: ${yamlString(provider.baseUrl.replace(/\/+$/, ''))}`,
  ];
  // A token_key whose variable is not set stops the model from starting: only with a key.
  if (provider.hasKey) lines.push(`    token_key: ${ENDPOINT_KEY_VAR}`);
  return { configYaml: lines.join('\n') + '\n', defaultModel: `endpoint/${provider.model}`, keyVar: provider.hasKey ? ENDPOINT_KEY_VAR : null };
}

export interface EngineStart {
  env: Record<string, string>;
  /** DAD_HOME/.env when it exists, else '' */
  envFile: string;
}

/** Writes engine/config/config.yaml and returns the environment for the helper config. */
export async function writeEngineConfig(home: string, provider: Provider | null): Promise<EngineStart> {
  const setup = engineSetup(provider);
  await writeText(join(home, 'engine', 'config', 'config.yaml'), setup.configYaml);
  const envPath = join(home, '.env');
  return {
    env: setup.defaultModel ? { DOCKER_AGENT_DEFAULT_MODEL: setup.defaultModel } : {},
    envFile: (await exists(envPath)) ? envPath : '',
  };
}
