import { describe, expect, test } from 'vitest';
import { engineSetup } from '../src/runtime/engine-config.ts';
import { mergeAgentLayers } from '../src/runtime/staging.ts';
import { addRecentFolder, parseSettings } from '../src/stores/settings.ts';

describe('settings', () => {
  test('missing or broken file gives defaults', () => {
    for (const t of [null, '', 'not json', '[1]']) {
      expect(parseSettings(t)).toEqual({ schemaVersion: 1, provider: null, defaultAgent: 'assistant', recentFolders: [], theme: 'system', workspace: { folders: [], collapsed: [] } });
    }
  });
  test('unknown fields are kept, invalid ones replaced', () => {
    const s = parseSettings(JSON.stringify({ future: { x: 1 }, provider: { kind: 'nope' }, theme: 'dark', recentFolders: ['/a', 3] }));
    expect(s.future).toEqual({ x: 1 });
    expect(s.provider).toBeNull();
    expect(s.theme).toBe('dark');
    expect(s.recentFolders).toEqual(['/a']);
  });
  test('providers round-trip', () => {
    const p = { kind: 'custom', baseUrl: 'http://h/v1', model: 'm', hasKey: true };
    expect(parseSettings(JSON.stringify({ provider: p })).provider).toEqual(p);
  });
  test('recent folders: most recent first, unique, at most 10', () => {
    let l: string[] = [];
    for (let i = 0; i < 12; i++) l = addRecentFolder(l, `/f${i}`, false);
    l = addRecentFolder(l, '/f5', false);
    expect(l[0]).toBe('/f5');
    expect(l).toHaveLength(10);
    expect(new Set(l).size).toBe(10);
    expect(addRecentFolder(['C:\\A'], 'c:\\a', true)).toEqual(['c:\\a']);
  });
});

describe('engineSetup', () => {
  test('catalog with key', () => {
    expect(engineSetup({ kind: 'catalog', name: 'anthropic', model: 'claude-sonnet-5', keyVar: 'ANTHROPIC_API_KEY' })).toEqual({
      configYaml: 'version: v1\n', defaultModel: 'anthropic/claude-sonnet-5', keyVar: 'ANTHROPIC_API_KEY',
    });
  });
  test('catalog without key variable', () => {
    expect(engineSetup({ kind: 'catalog', name: 'x', model: 'y', keyVar: null }).keyVar).toBeNull();
  });
  test('custom with key', () => {
    const s = engineSetup({ kind: 'custom', baseUrl: 'http://pgx.home:4000/v1/', model: 'brain', hasKey: true });
    expect(s.defaultModel).toBe('endpoint/brain');
    expect(s.keyVar).toBe('DAD_ENDPOINT_KEY');
    expect(s.configYaml).toBe(
      'version: v1\nproviders:\n  endpoint:\n    api_type: openai_chatcompletions\n    base_url: "http://pgx.home:4000/v1"\n    token_key: DAD_ENDPOINT_KEY\n',
    );
  });
  test('custom without key has no token_key', () => {
    const s = engineSetup({ kind: 'custom', baseUrl: 'http://localhost:11434/v1', model: 'qwen3', hasKey: false });
    expect(s.configYaml).not.toContain('token_key');
    expect(s.keyVar).toBeNull();
  });
  test('a quote in the base URL stays inside the YAML string', () => {
    const s = engineSetup({ kind: 'custom', baseUrl: 'http://h/v1?a="b"\nx: 1', model: 'm', hasKey: false });
    const line = s.configYaml.split('\n').find((l) => l.includes('base_url'))!;
    expect(line).toBe('    base_url: "http://h/v1?a=\\"b\\"\\nx: 1"');
    expect(s.configYaml.split('\n')).toHaveLength(6);
  });
  test('environment and none set no default model', () => {
    expect(engineSetup({ kind: 'environment' })).toEqual({ configYaml: 'version: v1\n', defaultModel: null, keyVar: null });
    expect(engineSetup(null).defaultModel).toBeNull();
  });
});

describe('mergeAgentLayers', () => {
  const f = (file: string, dir: string) => ({ file, path: `${dir}/${file}` });
  test('project beats global beats built-in; .yml and .yaml accepted; other files ignored', () => {
    const merged = mergeAgentLayers([
      { source: 'built-in', files: [f('assistant.yaml', '/b'), f('team.yaml', '/b')] },
      { source: 'global', files: [f('assistant.yaml', '/g'), f('team.yml', '/g'), f('notes.txt', '/g'), f('x.yaml.bak', '/g')] },
      { source: 'project', files: [f('team.yaml', '/p'), f('local.yml', '/p'), f('README.md', '/p')] },
    ]);
    expect(merged).toEqual([
      { name: 'assistant', source: 'global', path: '/g/assistant.yaml' },
      { name: 'local', source: 'project', path: '/p/local.yml' },
      { name: 'team', source: 'project', path: '/p/team.yaml' },
    ]);
  });
  test('built-ins alone', () => {
    expect(mergeAgentLayers([{ source: 'built-in', files: [f('assistant.yaml', '/b')] }]).map((a) => a.source)).toEqual(['built-in']);
  });
});

describe('settings update inside the lock (B3)', () => {
  test('a corrupt settings.json makes update() fail and leaves the file as it was', async () => {
    const { mkdtempSync, readFileSync, writeFileSync, existsSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const { updateSettingsFile } = await import('../src/stores/settings.ts');
    const dir = mkdtempSync(join(tmpdir(), 'dad-settings-'));
    const file = join(dir, 'settings.json');
    const io = {
      exists: async (p: string) => existsSync(p),
      readText: async (p: string) => readFileSync(p, 'utf8'),
      writeText: async (p: string, t: string) => writeFileSync(p, t),
      withLock: <T>(_p: string, fn: () => Promise<T>) => fn(),
      join,
    };
    // A missing file means defaults.
    const first = await updateSettingsFile(io, dir, { defaultAgent: 'team' });
    expect(first.defaultAgent).toBe('team');
    // Another window mid-write: half a file.
    const broken = '{"schemaVersion":1,"provider":{"kind":"custom","baseUrl":"http://h/v1","mo';
    writeFileSync(file, broken);
    await expect(updateSettingsFile(io, dir, { theme: 'dark' })).rejects.toThrow(/settings\.json/);
    expect(readFileSync(file, 'utf8')).toBe(broken);
    // An array or a read error fails too.
    writeFileSync(file, '[1]');
    await expect(updateSettingsFile(io, dir, { theme: 'dark' })).rejects.toThrow();
    const failingRead = { ...io, readText: async () => { throw new Error('EBUSY'); } };
    writeFileSync(file, '{"theme":"light"}');
    await expect(updateSettingsFile(failingRead, dir, { theme: 'dark' })).rejects.toThrow(/EBUSY/);
    expect(readFileSync(file, 'utf8')).toBe('{"theme":"light"}');
    // A valid file keeps its other fields.
    const ok = await updateSettingsFile(io, dir, { theme: 'dark' });
    expect(ok.theme).toBe('dark');
  });
});
