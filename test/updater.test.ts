import { expect, test } from 'vitest';
import { planUpdate, type UpdateManifest } from '../src/updater.ts';

const manifest = (version: string, neutralinoVersion = '6.11.0'): UpdateManifest => ({
  applicationId: 'org.bigbatman.dad',
  version,
  neutralinoVersion,
  resourcesURL: 'https://example.invalid/resources.neu',
  resourcesSha256: '0'.repeat(64),
  installers: { linux: 'https://example.invalid/install.sh', windows: 'https://example.invalid/install.ps1' },
});
const base = { current: '0.1.1', hostVersion: '6.11.0', attempted: null, otherWindows: 0 };

test('same or older version is up-to-date', () => {
  expect(planUpdate({ ...base, manifest: manifest('0.1.1') })).toEqual({ kind: 'up-to-date', latest: '0.1.1' });
  expect(planUpdate({ ...base, manifest: manifest('0.1.0') })).toEqual({ kind: 'up-to-date', latest: '0.1.0' });
});

test('an attempted version is skipped', () => {
  const p = planUpdate({ ...base, attempted: '0.1.2', manifest: manifest('0.1.2') });
  expect(p.kind).toBe('skipped');
});

test('an attempt of an older version does not block a newer one', () => {
  const p = planUpdate({ ...base, attempted: '0.1.1', manifest: manifest('0.1.2') });
  expect(p).toEqual({ kind: 'resources', to: '0.1.2' });
});

test('other windows defer the update', () => {
  expect(planUpdate({ ...base, otherWindows: 2, manifest: manifest('0.1.2') })).toEqual({ kind: 'deferred', to: '0.1.2' });
});

test('skipped wins over deferred', () => {
  const p = planUpdate({ ...base, otherWindows: 1, attempted: '0.1.2', manifest: manifest('0.1.2') });
  expect(p.kind).toBe('skipped');
});

test('same Neutralino version updates resources', () => {
  expect(planUpdate({ ...base, manifest: manifest('0.2.0') })).toEqual({ kind: 'resources', to: '0.2.0' });
});

test('different Neutralino version runs the installer', () => {
  expect(planUpdate({ ...base, manifest: manifest('0.2.0', '6.12.0') })).toEqual({ kind: 'installer', to: '0.2.0' });
});
