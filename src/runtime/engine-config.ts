// docker-agent's own config, written by DAD on every runtime start (architecture section 7).
import { writeText } from '../platform/fs.ts';
import { join } from '../platform/paths.ts';

export function engineConfigYaml(): string {
  return 'version: v1\n';
}

export async function writeEngineConfig(home: string): Promise<string> {
  const path = join(home, 'engine', 'config', 'config.yaml');
  await writeText(path, engineConfigYaml());
  return path;
}
