// What the runtime start derives from the providers in settings (architecture section 7).
import { exists, writeText } from '../platform/fs.ts';
import { join } from '../platform/paths.ts';
import type { ProviderSettings } from './providers.ts';

export { ENDPOINT_KEY_VAR } from './providers.ts';

export interface EngineSetup {
  configYaml: string;
  /** Value for DOCKER_AGENT_DEFAULT_MODEL, or null when it must not be set. */
  defaultModel: string | null;
}

/** JSON strings are valid YAML double-quoted scalars. */
const yamlString = (s: string) => JSON.stringify(s);

/** config.yaml with one `providers:` block per custom endpoint, and the default model. */
export function engineSetup(s: ProviderSettings): EngineSetup {
  const lines = ['version: v1'];
  const custom = s.providers.filter((p) => p.kind === 'custom');
  if (custom.length) lines.push('providers:');
  for (const p of custom) {
    lines.push(
      `  ${p.id}:`,
      '    api_type: openai_chatcompletions',
      `    base_url: ${yamlString(p.baseUrl.replace(/\/+$/, ''))}`,
    );
    // A token_key whose variable is not set stops the model from starting: only with a key.
    if (p.keyVar) lines.push(`    token_key: ${p.keyVar}`);
  }
  return { configYaml: lines.join('\n') + '\n', defaultModel: s.defaultModel };
}

export interface EngineStart {
  env: Record<string, string>;
  /** DAD_HOME/.env when it exists, else '' */
  envFile: string;
}

/** Writes engine/config/config.yaml and returns the environment for the helper config. */
export async function writeEngineConfig(home: string, s: ProviderSettings): Promise<EngineStart> {
  const setup = engineSetup(s);
  await writeText(join(home, 'engine', 'config', 'config.yaml'), setup.configYaml);
  const envPath = join(home, '.env');
  return {
    env: setup.defaultModel ? { DOCKER_AGENT_DEFAULT_MODEL: setup.defaultModel } : {},
    envFile: (await exists(envPath)) ? envPath : '',
  };
}
