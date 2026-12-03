import { describe, expect, test } from 'vitest';
import { compareVersions } from '../src/semver.ts';

describe('compareVersions', () => {
  test('orders releases', () => {
    expect(compareVersions('0.1.0', '0.0.9')).toBeGreaterThan(0);
    expect(compareVersions('v0.0.3', '0.0.2')).toBeGreaterThan(0);
    expect(compareVersions('0.0.10', '0.0.9')).toBeGreaterThan(0);
    expect(compareVersions('1.0.0', '1.0.0')).toBe(0);
    expect(compareVersions('0.0.2', '0.1.0')).toBeLessThan(0);
  });

  test('rejects garbage', () => {
    expect(() => compareVersions('latest', '0.0.1')).toThrow();
  });
});
