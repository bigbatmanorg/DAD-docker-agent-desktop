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
const base: { current: string; hostVersion: string; attempted: string | null; otherWindows: number } = { current: '0.1.1', hostVersion: '6.11.0', attempted: null, otherWindows: 0 };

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

test('checks while running: every 6 hours, on focus after more than an hour', async () => {
  const { checkDue, CHECK_EVERY_MS, FOCUS_AFTER_MS } = await import('../src/updater.ts');
  const t0 = 1_000_000_000_000;
  expect(checkDue({ now: t0 + CHECK_EVERY_MS - 1, lastCheck: t0, reason: 'timer' })).toBe(false);
  expect(checkDue({ now: t0 + CHECK_EVERY_MS, lastCheck: t0, reason: 'timer' })).toBe(true);
  expect(checkDue({ now: t0 + FOCUS_AFTER_MS, lastCheck: t0, reason: 'focus' })).toBe(false);
  expect(checkDue({ now: t0 + FOCUS_AFTER_MS + 1, lastCheck: t0, reason: 'focus' })).toBe(true);
  expect(checkDue({ now: t0 + 5_000, lastCheck: t0, reason: 'timer', interval: 5_000 })).toBe(true);
});

test('what a check while running offers, from planUpdate', async () => {
  const { runningOffer } = await import('../src/updater.ts');
  const offer = (o: Partial<typeof base>, m: UpdateManifest) => runningOffer(planUpdate({ ...base, ...o, manifest: m }));
  expect(offer({}, manifest('0.1.1'))).toEqual({ kind: 'none' });
  expect(offer({ attempted: '0.1.2' }, manifest('0.1.2'))).toEqual({ kind: 'none' });
  expect(offer({}, manifest('0.1.2'))).toEqual({ kind: 'offer', to: '0.1.2', blockedByWindows: false });
  expect(offer({}, manifest('0.1.2', '6.12.0'))).toEqual({ kind: 'offer', to: '0.1.2', blockedByWindows: false });
  expect(offer({ otherWindows: 1 }, manifest('0.1.2'))).toEqual({ kind: 'offer', to: '0.1.2', blockedByWindows: true });
});

test('the installer command never contains the installer address (B4)', async () => {
  const { installerCommand } = await import('../src/updater.ts');
  for (const windows of [true, false]) {
    const c = installerCommand(windows);
    expect(c).not.toMatch(/https?:/);
    expect(c).toContain('DAD_INSTALLER_URL');
  }
  // Linux: the outer shell must not expand the variable (single quotes around the inner script).
  expect(installerCommand(false)).toMatch(/sh -c '[^']*"\$DAD_INSTALLER_URL"[^']*'/);
  expect(installerCommand(true)).toContain('irm $env:DAD_INSTALLER_URL | iex');
});
