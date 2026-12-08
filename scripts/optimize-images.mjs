#!/usr/bin/env node
// Generates .avif, .webp, and .jpg sibling variants for all images in
// public/images/ and backend/db/public/images/, and writes a manifest to
// src/lib/optimizedImages.json so <OptimizedImage> only emits <source> tags
// for images that actually have generated variants.
import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';

const ROOT = process.cwd();
const TARGET_DIRS = [
  { dir: path.join(ROOT, 'public', 'images'), urlPrefix: '/images' },
  { dir: path.join(ROOT, 'backend', 'db', 'public', 'images'), urlPrefix: '/images' },
];
const MANIFEST_PATH = path.join(ROOT, 'src', 'lib', 'optimizedImages.json');
const SOURCE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp']);

async function walk(dir) {
  const entries = await fs.readdir(dir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await walk(full)));
    } else if (entry.isFile()) {
      files.push(full);
    }
  }
  return files;
}

async function exists(filePath) {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

async function main() {
  const manifestStems = new Set();
  let converted = 0;
  let skipped = 0;
  let totalOrigBytes = 0;
  let totalAvifBytes = 0;
  let totalWebpBytes = 0;
  let totalJpgBytes = 0;

  for (const { dir, urlPrefix } of TARGET_DIRS) {
    if (!(await exists(dir))) continue;
    const allFiles = await walk(dir);
    // Group by stem so we pick the highest-quality source (.png > .jpeg/.jpg > .webp) once per image.
    const byStem = new Map();
    const priority = { '.png': 3, '.jpeg': 2, '.jpg': 2, '.webp': 1 };
    for (const file of allFiles) {
      const ext = path.extname(file).toLowerCase();
      if (!SOURCE_EXTS.has(ext)) continue;
      const stemPath = file.slice(0, -ext.length);
      const prev = byStem.get(stemPath);
      if (!prev || priority[ext] > priority[path.extname(prev).toLowerCase()]) {
        byStem.set(stemPath, file);
      }
    }

    for (const [stemPath, sourceFile] of byStem.entries()) {
      const relStem = path.relative(dir, stemPath).split(path.sep).join('/');
      const urlStem = `${urlPrefix}/${relStem}`;
      const avifPath = `${stemPath}.avif`;
      const webpPath = `${stemPath}.webp`;
      const jpgPath = `${stemPath}.jpg`;

      const srcStat = await fs.stat(sourceFile);
      totalOrigBytes += srcStat.size;

      const needAvif = !(await exists(avifPath));
      const needWebp = !(await exists(webpPath));
      const needJpg = !(await exists(jpgPath));

      if (needAvif || needWebp || needJpg) {
        const input = await fs.readFile(sourceFile);
        if (needAvif) {
          await sharp(input).avif({ quality: 55, effort: 4 }).toFile(avifPath);
        }
        if (needWebp) {
          await sharp(input).webp({ quality: 80 }).toFile(webpPath);
        }
        if (needJpg) {
          await sharp(input)
            .flatten({ background: '#ffffff' })
            .jpeg({ quality: 82, mozjpeg: true })
            .toFile(jpgPath);
        }
        converted += 1;
      } else {
        skipped += 1;
      }

      totalAvifBytes += (await fs.stat(avifPath)).size;
      totalWebpBytes += (await fs.stat(webpPath)).size;
      totalJpgBytes += (await fs.stat(jpgPath)).size;
      manifestStems.add(urlStem);
    }
  }

  const sorted = [...manifestStems].sort((a, b) => a.localeCompare(b));
  await fs.writeFile(MANIFEST_PATH, `${JSON.stringify(sorted, null, 2)}\n`, 'utf8');

  const mb = (n) => `${(n / (1024 * 1024)).toFixed(2)} MB`;
  console.log(`Processed ${sorted.length} unique images (${converted} converted, ${skipped} already up-to-date).`);
  console.log(`Total size: original ${mb(totalOrigBytes)} -> AVIF ${mb(totalAvifBytes)}, WebP ${mb(totalWebpBytes)}, JPG ${mb(totalJpgBytes)}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
