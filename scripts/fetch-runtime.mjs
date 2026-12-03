// Downloads the pinned docker-agent binary for this platform into .work/runtime/<tag>/, checks its
// SHA-256, makes it executable and prints its path. Skips the download when the file is already
// there with the right hash. Used by tests and checks (DAD_RUNTIME), not by the app.
import { createHash } from 'node:crypto';
import { chmodSync, copyFileSync, createReadStream, existsSync, mkdirSync, renameSync, rmSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import lock from '../src/runtime.lock.json' with { type: 'json' };

const platform = process.platform === 'win32' ? 'win_x64' : process.platform === 'linux' ? 'linux_x64' : null;
if (!platform || process.arch !== 'x64') throw new Error(`unsupported platform ${process.platform}/${process.arch}`);
const asset = lock.assets[platform];
const dir = resolve('.work', 'runtime', lock.tag);
const out = join(dir, platform === 'win_x64' ? 'docker-agent.exe' : 'docker-agent');
// A local copy of the pinned Linux binary (old project); used when its hash matches.
const localCopy = '/home/toor/projects/docker-agent-desktop/.cache/upstream/bin/docker-agent-linux-amd64';

function sha256(path) {
  return new Promise((ok, fail) => {
    const h = createHash('sha256');
    createReadStream(path).on('data', (d) => h.update(d)).on('end', () => ok(h.digest('hex'))).on('error', fail);
  });
}

async function main() {
  mkdirSync(dir, { recursive: true });
  if (existsSync(out) && (await sha256(out)) === asset.sha256) {
    console.log(out);
    return;
  }
  const part = `${out}.part`;
  rmSync(part, { force: true });
  if (platform === 'linux_x64' && existsSync(localCopy) && (await sha256(localCopy)) === asset.sha256) {
    copyFileSync(localCopy, part);
  } else {
    console.error(`downloading ${asset.url} (${asset.size} bytes)`);
    const res = await fetch(asset.url, { redirect: 'follow' });
    if (!res.ok) throw new Error(`download failed: HTTP ${res.status}`);
    await writeFile(part, Buffer.from(await res.arrayBuffer()));
  }
  const got = await sha256(part);
  if (got !== asset.sha256) {
    rmSync(part, { force: true });
    throw new Error(`checksum mismatch for ${asset.name}: got ${got}`);
  }
  if (platform !== 'win_x64') chmodSync(part, 0o755);
  renameSync(part, out);
  console.log(out);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : String(e));
  process.exit(1);
});
