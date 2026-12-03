// Builds dad-bridge for both targets and writes resources/bridge.lock.json (read by the app at run
// time with fetch('/bridge.lock.json'); not committed).
//
//   dist/bridge/dad-bridge-linux_x64
//   dist/bridge/dad-bridge-win_x64.exe
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
const repo = pkg.repository.replace(/^github:/, '');
const version = pkg.version;
const outDir = resolve('dist', 'bridge');
mkdirSync(outDir, { recursive: true });

const targets = {
  linux_x64: { goos: 'linux', name: 'dad-bridge-linux_x64' },
  win_x64: { goos: 'windows', name: 'dad-bridge-win_x64.exe' },
};

const assets = {};
for (const [platform, t] of Object.entries(targets)) {
  const out = join(outDir, t.name);
  execFileSync('go', ['build', '-trimpath', '-ldflags', `-s -w -X main.version=${version}`, '-o', out, '.'], {
    cwd: 'bridge',
    stdio: 'inherit',
    env: { ...process.env, CGO_ENABLED: '0', GOOS: t.goos, GOARCH: 'amd64' },
  });
  const data = readFileSync(out);
  assets[platform] = {
    name: t.name,
    sha256: createHash('sha256').update(data).digest('hex'),
    size: statSync(out).size,
    url: `https://github.com/${repo}/releases/download/v${version}/${t.name}`,
  };
}
writeFileSync(join('resources', 'bridge.lock.json'), JSON.stringify({ version, assets }, null, 2) + '\n');
console.log(`dad-bridge ${version} built into ${outDir}`);
