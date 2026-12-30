// Publishes the full-quality files prepared by `npm run photos` as GitHub release assets, which
// are free and have no total size or bandwidth limit. Run with: npm run photos:upload
// (needs the GitHub CLI, signed in: `gh auth login`)
//
// This makes the files PUBLIC: anyone can view and download them at full resolution.
// Safe to stop and rerun: finished uploads are recorded in src/data/photos.json.
// To take a file down again: gh release delete-asset <release> <file>
import { execFile } from 'node:child_process';
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const run = promisify(execFile);
const here = dirname(fileURLToPath(import.meta.url));
const FULL = resolve(here, '../photos/full');
const MANIFEST = resolve(here, '../src/data/photos.json');
const MAX_PER_RELEASE = 1000; // GitHub's limit

const photos = JSON.parse(readFileSync(MANIFEST, 'utf-8'));
function fileFor(photo) {
  const files = ['jpg', 'png', 'webp'].map((ext) => `${photo.id}.${ext}`).filter((f) => existsSync(join(FULL, f)));
  if (files.length > 1) {
    console.error(`Found several versions of one photo in photos/full: ${files.join(', ')}. Delete the outdated ones.`);
    process.exit(1);
  }
  return files[0];
}
const pending = photos.filter((p) => !p.full && fileFor(p));

if (pending.length === 0) {
  console.log('Nothing to upload. Run `npm run photos` first if you added photos.');
  process.exit(0);
}

const ready = new Set();
async function ensureRelease(tag) {
  if (ready.has(tag)) return;
  try {
    await run('gh', ['release', 'view', tag], { cwd: here });
  } catch (error) {
    if (!/not found/i.test(error.stderr ?? '')) throw error;
    await run('gh', ['release', 'create', tag, '--title', tag, '--notes', 'Full-quality photos for the gallery.', '--latest=false'], { cwd: here });
  }
  ready.add(tag);
}

function releaseWithRoom() {
  for (let n = 1; ; n++) {
    const tag = `photos-${n}`;
    if (photos.filter((p) => p.full?.release === tag).length < MAX_PER_RELEASE) return tag;
  }
}

try {
  for (const [i, photo] of pending.entries()) {
    const file = fileFor(photo);
    const { size } = statSync(join(FULL, file));
    const release = releaseWithRoom();
    console.log(`(${i + 1}/${pending.length}) ${file}, ${(size / 1e6).toFixed(1)} MB...`);
    await ensureRelease(release);
    await run('gh', ['release', 'upload', release, join(FULL, file), '--clobber'], { cwd: here });
    photo.full = { release, file, bytes: size };
    writeFileSync(MANIFEST, `${JSON.stringify(photos, null, 2)}\n`);
  }
  console.log('Done.');
} catch (error) {
  console.error(`Upload stopped: ${(error.stderr || error.message).toString().trim()}\nRun the command again to continue.`);
  process.exitCode = 1;
}
