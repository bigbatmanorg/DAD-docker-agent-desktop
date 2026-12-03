// A lock file per target for read-modify-write of shared JSON files (chats.json, settings.json)
// that several DAD windows change. The lock is `<file>.lock`, a folder: creating a folder fails
// when it exists, on Linux and on Windows, so exactly one window gets it. A lock older than
// 5 s belongs to a window that died while holding it and is removed.

export interface LockFs {
  /** Creates the folder; true when this call created it, false when it already exists. */
  tryCreate(path: string): Promise<boolean>;
  /** Milliseconds since the lock was created, or null when it does not exist. */
  ageMs(path: string): Promise<number | null>;
  remove(path: string): Promise<void>;
  sleep(ms: number): Promise<void>;
}

export const STALE_MS = 5_000;

export class LockTimeoutError extends Error {}

/** Runs fn while holding `<target>.lock`. Waits up to waitMs for another holder. */
export async function withFileLock<T>(fs: LockFs, target: string, fn: () => Promise<T>, waitMs = 10_000): Promise<T> {
  const lock = `${target}.lock`;
  const until = Date.now() + waitMs;
  for (let i = 0; ; i++) {
    if (await fs.tryCreate(lock)) break;
    const age = await fs.ageMs(lock);
    if (age !== null && age > STALE_MS) {
      await fs.remove(lock).catch(() => {});
      continue;
    }
    if (Date.now() > until) throw new LockTimeoutError(`${target} is locked by another DAD window`);
    await fs.sleep(Math.min(20 + 10 * i, 100) + Math.floor(Math.random() * 20));
  }
  try {
    return await fn();
  } finally {
    await fs.remove(lock).catch(() => {});
  }
}
