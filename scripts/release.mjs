// Cuts a release: bumps the version, commits, tags and pushes.
// GitHub Actions (.github/workflows/release.yml) builds and publishes the assets.
//
//   npm run release -- 0.1.0        explicit version
//   npm run release -- patch|minor|major
import { execSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';

const sh = (cmd) => execSync(cmd, { stdio: ['ignore', 'pipe', 'inherit'] }).toString().trim();
const run = (cmd) => execSync(cmd, { stdio: 'inherit' });

const arg = process.argv[2];
if (!arg) {
  console.error('usage: npm run release -- <x.y.z|patch|minor|major>');
  process.exit(1);
}

const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
const [maj, min, pat] = pkg.version.split('.').map(Number);
const next =
  arg === 'major' ? `${maj + 1}.0.0`
  : arg === 'minor' ? `${maj}.${min + 1}.0`
  : arg === 'patch' ? `${maj}.${min}.${pat + 1}`
  : arg.replace(/^v/, '');
if (!/^\d+\.\d+\.\d+$/.test(next)) throw new Error(`invalid version ${next}`);

if (sh('git status --porcelain')) throw new Error('working tree is not clean');
const branch = sh('git rev-parse --abbrev-ref HEAD');
if (branch !== 'master') throw new Error(`releases are cut from master (on ${branch})`);
if (sh(`git tag -l v${next}`)) throw new Error(`tag v${next} already exists`);

pkg.version = next;
writeFileSync('package.json', JSON.stringify(pkg, null, 2) + '\n');
run('node scripts/sync-version.mjs');
run('npm install --package-lock-only --silent');

run('git add package.json package-lock.json neutralino.config.json');
run(`git commit -m "release: v${next}"`);
run(`git tag -a v${next} -m "v${next}"`);
run('git push origin master --follow-tags');
console.log(`\nPushed v${next}. GitHub Actions is building the release:`);
console.log(`  https://github.com/${pkg.repository.replace(/^github:/, '')}/actions`);
