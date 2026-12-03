import assert from 'node:assert/strict';
import { test } from 'node:test';
import { planUpdate, type UpdateManifest } from '../src/updater';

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
  assert.deepEqual(planUpdate({ ...base, manifest: manifest('0.1.1') }), { kind: 'up-to-date', latest: '0.1.1' });
  assert.deepEqual(planUpdate({ ...base, manifest: manifest('0.1.0') }), { kind: 'up-to-date', latest: '0.1.0' });
});

test('an attempted version is skipped', () => {
  const p = planUpdate({ ...base, attempted: '0.1.2', manifest: manifest('0.1.2') });
  assert.equal(p.kind, 'skipped');
});

test('an attempt of an older version does not block a newer one', () => {
  const p = planUpdate({ ...base, attempted: '0.1.1', manifest: manifest('0.1.2') });
  assert.deepEqual(p, { kind: 'resources', to: '0.1.2' });
});

test('other windows defer the update', () => {
  assert.deepEqual(planUpdate({ ...base, otherWindows: 2, manifest: manifest('0.1.2') }), { kind: 'deferred', to: '0.1.2' });
});

test('skipped wins over deferred', () => {
  const p = planUpdate({ ...base, otherWindows: 1, attempted: '0.1.2', manifest: manifest('0.1.2') });
  assert.equal(p.kind, 'skipped');
});

test('same Neutralino version updates resources', () => {
  assert.deepEqual(planUpdate({ ...base, manifest: manifest('0.2.0') }), { kind: 'resources', to: '0.2.0' });
});

test('different Neutralino version runs the installer', () => {
  assert.deepEqual(planUpdate({ ...base, manifest: manifest('0.2.0', '6.12.0') }), { kind: 'installer', to: '0.2.0' });
});
