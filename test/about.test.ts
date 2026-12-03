import { expect, test } from 'vitest';
import { diagnosticsText } from '../src/runtime/about.ts';

test('diagnostics: versions, paths, last 50 log lines with secrets redacted', () => {
  const log = Array.from({ length: 60 }, (_, i) => `line ${i}`).concat(['provider token=sk-abcdef123456 saved', 'url https://x.test/cb?code=abc123&state=zz']).join('\n') + '\n';
  const t = diagnosticsText({ dad: '0.2.5', helper: '0.2.5', dockerAgent: 'v1.168.1', neutralino: '6.11.0', system: 'linux x64', dadHome: '/h/.dad', appLog: '/app/dad.log', runtimeLog: '/h/.dad/projects/p/runtime.log' }, log);
  expect(t).toContain('DAD 0.2.5\nhelper 0.2.5\ndocker-agent v1.168.1');
  expect(t).toContain('runtime log /h/.dad/projects/p/runtime.log');
  expect(t).not.toContain('line 11\n');
  expect(t).toContain('line 12\n');
  expect(t).not.toContain('sk-abcdef123456');
  expect(t).not.toContain('abc123');
  expect(t.trimEnd().split('\n').slice(-50)).toHaveLength(50);
});
