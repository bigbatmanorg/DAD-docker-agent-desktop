import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compareVersions } from '../src/semver';

test('compareVersions orders releases', () => {
  assert.equal(compareVersions('0.1.0', '0.0.9') > 0, true);
  assert.equal(compareVersions('v0.0.3', '0.0.2') > 0, true);
  assert.equal(compareVersions('0.0.10', '0.0.9') > 0, true);
  assert.equal(compareVersions('1.0.0', '1.0.0'), 0);
  assert.equal(compareVersions('0.0.2', '0.1.0') < 0, true);
});

test('compareVersions rejects garbage', () => {
  assert.throws(() => compareVersions('latest', '0.0.1'));
});
