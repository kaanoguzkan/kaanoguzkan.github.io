// Turns the originals in /photos (git-ignored) into web versions for the /photos page.
// Run with: npm run photos            (macOS; needs `brew install libavif webp`)
//           npm run photos -- --force (rebuild photos that were already processed)
//
// Each original gets an entry in src/data/photos.json and becomes:
// - public/assets/photos/<id>-<size>.avif: small copies that load fast, hosted with the site.
// - photos/full/<id>.*: full resolution without quality loss. JPEG and PNG keep their exact
//   pixels; other formats (HEIC, RAW, TIFF), which most browsers can't show, become lossless
//   WebP. Publish these with `npm run photos:upload`.
// Nothing is cropped, and all metadata except color profile and rotation (so also GPS) is dropped.
// Then edit src/data/photos.json: write captions (also used as alt text) and reorder entries.
// To remove a photo, delete its entry, its .avif files and its original
// (and see photos-upload.mjs if it was uploaded).
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { stripJpeg, stripPng } from './photos-metadata.mjs';

const run = promisify(execFile);

const here = dirname(fileURLToPath(import.meta.url));
const SOURCE = resolve(here, '../photos');
const FULL = join(SOURCE, 'full');
const OUT = resolve(here, '../public/assets/photos');
const MANIFEST = resolve(here, '../src/data/photos.json');
const SIZES = [1200, 2400]; // longest side in px; must match src/components/Photos.jsx
// Keep the web copies small: GitHub Pages allows 1 GB per site. Full quality comes from
// photos/full. With these settings a photo takes about 1.1 MB for both sizes and scores about 84
// in SSIMULACRA2 (80 is very high quality). WebP needs about 30% more space for the same score.
const AVIF = ['-q', '75', '-y', '420', '-d', '10', '-s', '6', '-a', 'tune=iq', '-j', '2', '--ignore-exif', '--ignore-xmp'];
const TYPES = new Set([
  '.jpg', '.jpeg', '.png', '.heic', '.heif', '.tif', '.tiff', '.webp',
  '.dng', '.cr2', '.cr3', '.nef', '.arw', '.raf', '.orf', '.rw2',
]);
const PARALLEL = 4; // photos processed at the same time
const force = process.argv.includes('--force');

const toId = (name) =>
  name
    .replace(/ı/g, 'i')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

mkdirSync(FULL, { recursive: true });
mkdirSync(OUT, { recursive: true });

const photos = JSON.parse(readFileSync(MANIFEST, 'utf-8'));
const files = readdirSync(SOURCE)
  .filter((f) => !f.startsWith('.') && TYPES.has(extname(f).toLowerCase()))
  .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));

if (files.length === 0) {
  console.log(`No photos found. Put your originals in ${SOURCE} and run this again.`);
  process.exit(0);
}

const STRIP = { '.jpg': stripJpeg, '.jpeg': stripJpeg, '.png': stripPng };
const fullName = (id, ext) => `${id}.${STRIP[ext] ? ext.slice(1).replace('jpeg', 'jpg') : 'webp'}`;

const seen = new Map();
const failed = [];
const jobs = [];
const added = new Map();
const tmp = mkdtempSync(join(tmpdir(), 'photos-'));

try {
  for (const file of files) {
    const ext = extname(file).toLowerCase();
    const id = toId(file.slice(0, -ext.length));
    if (!id || seen.has(id)) {
      failed.push(`${file}: ${id ? `same name as ${seen.get(id)}` : 'the name has no letters or digits'}; rename it`);
      continue;
    }
    seen.set(id, file);

    const existing = photos.find((p) => p.id === id);
    const done =
      SIZES.every((size) => existsSync(join(OUT, `${id}-${size}.avif`))) && existsSync(join(FULL, fullName(id, ext)));
    if (!existing || !done || force) jobs.push({ file, ext, id, existing });
  }

  const queue = [...jobs];
  const processNext = async () => {
    const job = queue.shift();
    if (!job) return;
    const { file, ext, id, existing } = job;
    try {
      const strip = STRIP[ext];
      const full = join(FULL, fullName(id, ext));
      const outputs = strip ? SIZES : [...SIZES, 'full'];
      const pngs = outputs.map((size) => join(tmp, `${id}-${size}.png`));
      const args = outputs.flatMap((size, i) => [String(size), pngs[i]]);
      const { stdout } = await run('swift', [join(here, 'photos-decode.swift'), join(SOURCE, file), ...args]);
      const dimensions = stdout.trim().split('\n');
      const [width, height] = (strip ? dimensions[0] : dimensions.at(-1)).split(' ').map(Number);
      // A version left over from an original in another format must not be uploaded instead.
      for (const other of ['jpg', 'png', 'webp']) rmSync(join(FULL, `${id}.${other}`), { force: true });
      if (strip) writeFileSync(full, strip(readFileSync(join(SOURCE, file))));
      else await run('cwebp', ['-quiet', '-lossless', '-z', '6', '-mt', '-metadata', 'icc', pngs.at(-1), '-o', full]);
      await Promise.all(
        SIZES.map((size, i) => run('avifenc', [...AVIF, pngs[i], join(OUT, `${id}-${size}.avif`)]))
      );
      pngs.forEach((png) => rmSync(png));

      if (existing) {
        Object.assign(existing, { width, height });
        delete existing.full; // changed, so it has to be uploaded again
      } else {
        added.set(id, { id, width, height, caption: { en: '', tr: '', de: '' } });
      }
      console.log(`${file} -> ${id} (${width}x${height})`);
    } catch (error) {
      failed.push(`${file}: ${(error.stderr || error.message).toString().trim().split('\n')[0]}`);
    }
    await processNext();
  };
  await Promise.all(Array.from({ length: PARALLEL }, processNext));
  for (const { id } of jobs) if (added.has(id)) photos.push(added.get(id)); // in file order
} finally {
  rmSync(tmp, { recursive: true, force: true });
}

writeFileSync(MANIFEST, `${JSON.stringify(photos, null, 2)}\n`);
console.log(`${photos.length} photo(s) in the gallery.`);

const local = photos.filter((p) => !p.full).length;
if (local) console.log(`${local} not uploaded in full quality yet: npm run photos:upload (makes them public)`);

const uncaptioned = photos.filter((p) => !p.caption?.en).map((p) => p.id);
if (uncaptioned.length) console.log(`Still need a caption in src/data/photos.json: ${uncaptioned.join(', ')}`);
if (failed.length) {
  console.error(`Skipped:\n  ${failed.join('\n  ')}`);
  process.exitCode = 1;
}
