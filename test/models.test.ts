import { describe, expect, test } from 'vitest';
import { parseChats, patchChats } from '../src/runtime/chats.ts';
import { defaultModelRef, modelRefFromInput, sessionPolicy } from '../src/runtime/models.ts';

describe('chats.json', () => {
  test('reads the v0.2 string form and the new object form', () => {
    expect(parseChats('{"a":"assistant","b":{"agent":"team","model":"endpoint/x"},"c":{"agent":"","model":null},"d":3}')).toEqual({
      a: { agent: 'assistant', model: null }, b: { agent: 'team', model: 'endpoint/x' },
    });
  });
  test('patches keep the other field and other chats', () => {
    const c = { a: { agent: 'assistant', model: null }, b: { agent: 'team', model: null } };
    expect(patchChats(c, 'a', { model: 'endpoint/m' })).toEqual({ a: { agent: 'assistant', model: 'endpoint/m' }, b: { agent: 'team', model: null } });
    expect(patchChats(c, 'z', { model: 'endpoint/m' })).toEqual(c); // no agent: not recorded
    expect(patchChats(c, 'a', null)).toEqual({ b: { agent: 'team', model: null } });
  });
});

describe('model references', () => {
  const custom = { kind: 'custom' as const, baseUrl: 'http://h/v1', model: 'brain', hasKey: false };
  const catalog = { kind: 'catalog' as const, name: 'anthropic', model: 'claude-sonnet-5', keyVar: 'ANTHROPIC_API_KEY' };
  test('default reference from settings', () => {
    expect(defaultModelRef(custom)).toBe('endpoint/brain');
    expect(defaultModelRef(catalog)).toBe('anthropic/claude-sonnet-5');
    expect(defaultModelRef({ kind: 'environment' })).toBeNull();
  });
  test('typed names get the provider prefix; full references stay; junk is refused', () => {
    expect(modelRefFromInput(' evilbrain ', custom)).toBe('endpoint/evilbrain');
    expect(modelRefFromInput('claude-opus-5', catalog)).toBe('anthropic/claude-opus-5');
    expect(modelRefFromInput('openai/gpt-5.6', custom)).toBe('openai/gpt-5.6');
    expect(modelRefFromInput('two words', custom)).toBeNull();
    expect(modelRefFromInput('x', { kind: 'environment' })).toBeNull();
  });
});

describe('sessionPolicy', () => {
  test('unset, legacy auto-approve, current and legacy values', () => {
    expect(sessionPolicy({})).toBe('');
    expect(sessionPolicy({ tools_approved: true })).toBe('autonomous');
    expect(sessionPolicy({ safety_policy: 'balanced', tools_approved: true })).toBe('balanced');
    expect(sessionPolicy({ safety_policy: 'unsafe' })).toBe('autonomous');
    expect(sessionPolicy({ safety_policy: 'safer' })).toBe('balanced');
    expect(sessionPolicy({ safety_policy: 'weird' })).toBe('strict');
  });
});
