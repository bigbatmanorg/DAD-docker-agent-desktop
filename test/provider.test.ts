import { describe, expect, test } from 'vitest';
import { engineSetup } from '../src/runtime/engine-config.ts';
import { catalogKeyVar, migrateProvider } from '../src/runtime/providers.ts';
import { STARTER_PROVIDERS } from '../src/runtime/providers.generated.ts';
import { validateBaseUrl, validateKey, validateModel } from '../src/runtime/provider-input.ts';
import { envNames, setEnvLine } from '../src/runtime/secrets.ts';

describe('setEnvLine', () => {
  test('appends to an empty file', () => {
    expect(setEnvLine('', 'A_KEY', 'v1')).toBe('A_KEY=v1\n');
  });
  test('replaces only that variable and keeps the rest', () => {
    const old = '# keys\nOTHER=x\nA_KEY=old\nexport B=2\n';
    expect(setEnvLine(old, 'A_KEY', 'new')).toBe('# keys\nOTHER=x\nA_KEY=new\nexport B=2\n');
  });
  test('duplicate lines collapse to one', () => {
    expect(setEnvLine('K=1\nK=2\n', 'K', '3')).toBe('K=3\n');
  });
  test('CRLF input is normalised', () => {
    expect(setEnvLine('X=1\r\nY=2\r\n', 'Y', '3')).toBe('X=1\nY=3\n');
  });
  test('envNames lists non-empty variables only', () => {
    expect([...envNames('A=1\nB=\n# C=3\nexport D=4\n')]).toEqual(['A', 'D']);
  });
});

describe('provider input', () => {
  test('base URL', () => {
    expect(validateBaseUrl('http://localhost:11434/v1')).toBeNull();
    expect(validateBaseUrl('https://api.example.com/v1')).toBeNull();
    expect(validateBaseUrl('ftp://x')).toMatch(/http/);
    expect(validateBaseUrl('not a url')).toMatch(/valid/);
    expect(validateBaseUrl('http://user:pw@h/v1')).toMatch(/credentials/);
  });
  test('model', () => {
    expect(validateModel('claude-sonnet-5')).toBeNull();
    expect(validateModel('meta-llama/Llama-3.3-70B-Instruct')).toBeNull();
    expect(validateModel('')).not.toBeNull();
    expect(validateModel('a b')).not.toBeNull();
  });
  test('key', () => {
    expect(validateKey('sk-abc_123')).toBeNull();
    expect(validateKey('')).toBeNull();
    for (const bad of ['a b', 'a"b', "a'b", 'a`b', 'a$b', 'a\\b', 'a\nb']) expect(validateKey(bad)).not.toBeNull();
  });
});

describe('every catalog provider (A7: never run with a real key)', () => {
  const withKey = STARTER_PROVIDERS.filter((p) => p.envVars.length > 0);
  test.each(withKey.map((p) => [p.name, p] as const))('%s: config, default model and .env line are well-formed', (_n, p) => {
    const keyVar = p.envVars[0]!;
    const migrated = migrateProvider({ kind: 'catalog', name: p.name, model: p.defaultModel, keyVar });
    const setup = engineSetup(migrated);
    expect(setup.configYaml).toBe('version: v1\n');
    expect(setup.defaultModel).toBe(`${p.name}/${p.defaultModel}`);
    expect(migrated.providers).toEqual([{ id: p.name, kind: 'catalog', keyVar }]);
    expect(catalogKeyVar(p.name)).toBe(keyVar);
    expect(setup.defaultModel).toMatch(/^[a-z0-9-]+\/[\w./:@+-]+$/);
    expect(validateModel(p.defaultModel)).toBeNull();
    expect(keyVar).toMatch(/^[A-Z_][A-Z0-9_]*$/);
    const env = setEnvLine('', keyVar, 'sk-test_123');
    expect(env).toBe(`${keyVar}=sk-test_123\n`);
    expect([...envNames(env)]).toEqual([keyVar]);
  });
  test('the catalog has the main providers', () => {
    expect(withKey.map((p) => p.name)).toEqual(expect.arrayContaining(['anthropic', 'openai', 'google', 'mistral']));
  });
});
