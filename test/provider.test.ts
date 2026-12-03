import { describe, expect, test } from 'vitest';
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
