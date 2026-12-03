// Read-modify-write of one JSON file by two interleaved writers (roadmap 0.3 milestone 1, A2).
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { STALE_MS, withFileLock, type LockFs } from '../src/runtime/filelock.ts';

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** The same primitives the app uses, on Node's fs: mkdir fails when the folder exists. */
const nodeFs: LockFs = {
  async tryCreate(p) {
    try {
      mkdirSync(p);
      return true;
    } catch {
      return false;
    }
  },
  async ageMs(p) {
    try {
      return Date.now() - statSync(p).mtimeMs;
    } catch {
      return null;
    }
  },
  async remove(p) {
    rmSync(p, { recursive: true, force: true });
  },
  sleep,
};

/** Adds key to the JSON object in file, with a pause between read and write (another window). */
async function addKey(file: string, key: string): Promise<void> {
  const obj = JSON.parse(readFileSync(file, 'utf8')) as Record<string, boolean>;
  await sleep(30);
  obj[key] = true;
  writeFileSync(file, JSON.stringify(obj));
}

describe('file lock', () => {
  test('without the lock, interleaved writers lose an update (the defect)', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'dad-lock-'));
    const file = join(dir, 'chats.json');
    writeFileSync(file, '{}');
    await Promise.all([addKey(file, 'a'), addKey(file, 'b')]);
    expect(Object.keys(JSON.parse(readFileSync(file, 'utf8')))).toHaveLength(1);
  });

  test('with the lock, both updates survive and the lock is released', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'dad-lock-'));
    const file = join(dir, 'chats.json');
    writeFileSync(file, '{}');
    await Promise.all(['a', 'b', 'c', 'd'].map((k) => withFileLock(nodeFs, file, () => addKey(file, k))));
    expect(Object.keys(JSON.parse(readFileSync(file, 'utf8'))).sort()).toEqual(['a', 'b', 'c', 'd']);
    expect(await nodeFs.ageMs(`${file}.lock`)).toBeNull();
  });

  test('the lock is released when the update throws', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'dad-lock-'));
    const file = join(dir, 'settings.json');
    await expect(withFileLock(nodeFs, file, async () => { throw new Error('boom'); })).rejects.toThrow('boom');
    expect(await nodeFs.ageMs(`${file}.lock`)).toBeNull();
  });

  test('a lock older than 5 s is stale and taken over; a fresh one is waited for', async () => {
    const file = '/x/settings.json';
    let age = STALE_MS + 1;
    let exists = true;
    const fake: LockFs = {
      tryCreate: async () => (exists ? false : (exists = true)),
      ageMs: async () => (exists ? age : null),
      remove: async () => { exists = false; },
      sleep: async () => {},
    };
    expect(await withFileLock(fake, file, async () => 'ran')).toBe('ran');
    exists = true;
    age = 100;
    await expect(withFileLock(fake, file, async () => 'ran', 0)).rejects.toThrow(/locked by another DAD window/);
  });
});
