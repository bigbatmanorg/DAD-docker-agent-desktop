import { describe, expect, test } from 'vitest';
import { prunableHelpers } from '../src/provision/bridge.ts';

const day = 24 * 3600 * 1000;
const now = Date.UTC(2026, 11, 3);

describe('prunableHelpers (A4)', () => {
  test('old builds go; the current, recent and running ones stay', () => {
    const entries = [
      { name: 'dad-bridge-aaaaaaaaaaaa', modifiedAt: now - 30 * day }, // current
      { name: 'dad-bridge-bbbbbbbbbbbb', modifiedAt: now - 8 * day }, // old: goes
      { name: 'dad-bridge-cccccccccccc', modifiedAt: now - 2 * day }, // recent: stays
      { name: 'dad-bridge-dddddddddddd', modifiedAt: now - 9 * day }, // running: stays
      { name: 'dad-bridge-eeeeeeeeeeee.exe', modifiedAt: now - 10 * day }, // old Windows build: goes
      { name: 'dad-bridge-ffffffffffff.download-x1', modifiedAt: now - 2 * day }, // leftover download: goes
      { name: 'other-tool', modifiedAt: now - 100 * day }, // not ours: stays
    ];
    const running = ['/usr/bin/bash', '/home/u/.dad/bin/dad-bridge-dddddddddddd serve'];
    expect(prunableHelpers(entries, 'dad-bridge-aaaaaaaaaaaa', running, now)).toEqual([
      'dad-bridge-bbbbbbbbbbbb', 'dad-bridge-eeeeeeeeeeee.exe', 'dad-bridge-ffffffffffff.download-x1',
    ]);
  });
});
