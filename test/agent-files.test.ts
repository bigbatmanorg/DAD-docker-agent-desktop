import { describe, expect, test } from 'vitest';
import { agentNameProblem, agentTemplate, customizeTargets, descriptionOf, effectiveDefault, parseProjectDefault } from '../src/runtime/agent-files.ts';

describe('agent files (milestone 3)', () => {
  test('names: file-name safe, not reserved, not taken', () => {
    expect(agentNameProblem('my-agent_2', ['assistant'])).toBeNull();
    for (const bad of ['', '-x', 'a b', 'a/b', 'a\\b', '..', 'x.yaml', 'é', 'a'.repeat(65)]) expect(agentNameProblem(bad, [])).toMatch(/letters, digits/);
    expect(agentNameProblem('CON', [])).toMatch(/reserved/);
    expect(agentNameProblem('Assistant', ['assistant'])).toMatch(/already exists/);
  });
  test('templates: single and team, description quoted, model auto', () => {
    const single = agentTemplate('helper', 'Says "hi": with colons\nand a newline', 'single');
    expect(single).toContain('description: "Says \\"hi\\": with colons and a newline"');
    expect(single).toContain('model: auto');
    expect(single).not.toContain('sub_agents');
    const team = agentTemplate('crew', 'A crew', 'team');
    expect(team).toMatch(/sub_agents:\n {6}- worker\n {6}- reviewer/);
    expect(team).toContain('  worker:\n');
    expect(team).toContain('  reviewer:\n');
    expect(descriptionOf(team)).toBe('A crew');
  });
  test('customize targets per layer', () => {
    expect(customizeTargets('built-in')).toEqual(['project', 'global']);
    expect(customizeTargets('global')).toEqual(['project']);
    expect(customizeTargets('project')).toEqual([]);
  });
  test('folder default agent', () => {
    expect(parseProjectDefault('{"defaultAgent":"team"}')).toBe('team');
    expect(parseProjectDefault('nope')).toBeNull();
    expect(effectiveDefault('team', 'assistant', ['assistant', 'team'])).toBe('team');
    expect(effectiveDefault('gone', 'assistant', ['assistant'])).toBe('assistant');
    expect(effectiveDefault(null, 'assistant', ['assistant'])).toBe('assistant');
  });
});
