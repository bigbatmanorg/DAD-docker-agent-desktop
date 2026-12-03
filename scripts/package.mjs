// Turns the `neu build` output into the flat set of GitHub release assets:
//
//   dad-linux_x64      Linux binary (Neutralino runtime)
//   dad-win_x64.exe    Windows binary (Neutralino runtime)
//   resources.neu      the app itself (HTML/JS/CSS + config) - what in-app updates replace
//   dad.png            icon used by the Linux installer
//   install.sh         Linux installer / updater
//   install.ps1        Windows installer / updater
//   dad-bridge-linux_x64, dad-bridge-win_x64.exe   helper binaries (downloaded by the app)
//   update.json        manifest the running app polls for updates
//   SHA256SUMS         checksums of all of the above (minus itself)
import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
const cfg = JSON.parse(readFileSync('neutralino.config.json', 'utf8'));
const repo = pkg.repository.replace(/^github:/, '');
const version = pkg.version;
const tag = `v${version}`;
const base = `https://github.com/${repo}/releases/download/${tag}`;

const src = join('dist', cfg.cli.binaryName);
const out = join('dist', 'release');
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

const files = {
  'dad-linux_x64': join(src, 'dad-linux_x64'),
  'dad-win_x64.exe': join(src, 'dad-win_x64.exe'),
  'resources.neu': join(src, 'resources.neu'),
  'dad.png': join('resources', 'icons', 'appIcon.png'),
  'install.sh': join('installers', 'install.sh'),
  'install.ps1': join('installers', 'install.ps1'),
  'dad-bridge-linux_x64': join('dist', 'bridge', 'dad-bridge-linux_x64'),
  'dad-bridge-win_x64.exe': join('dist', 'bridge', 'dad-bridge-win_x64.exe'),
};
for (const [name, from] of Object.entries(files)) copyFileSync(from, join(out, name));

const sha256 = (name) => createHash('sha256').update(readFileSync(join(out, name))).digest('hex');

const manifest = {
  applicationId: cfg.applicationId,
  version,
  neutralinoVersion: cfg.cli.binaryVersion,
  resourcesURL: `${base}/resources.neu`,
  resourcesSha256: sha256('resources.neu'),
  installers: {
    linux: `${base}/install.sh`,
    windows: `${base}/install.ps1`,
  },
};
writeFileSync(join(out, 'update.json'), JSON.stringify(manifest, null, 2) + '\n');

const names = [...Object.keys(files), 'update.json'];
writeFileSync(join(out, 'SHA256SUMS'), names.map((n) => `${sha256(n)}  ${n}`).join('\n') + '\n');

console.log(`Release assets for ${tag} in ${out}:\n  ${[...names, 'SHA256SUMS'].join('\n  ')}`);
