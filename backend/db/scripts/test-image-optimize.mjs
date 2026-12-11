// Photo storage regression test — no database required.
//
//   npm run build && node --test scripts/test-image-optimize.mjs
//
// On-site photos are re-encoded before they reach images.data (MEDIUMBLOB), so
// this asserts the three properties the upload routes rely on: a big camera
// shot shrinks, its mime/extension follow the encoded bytes, and anything the
// optimiser cannot improve on (GIF, already-tiny files) is stored untouched.
import { createRequire } from 'node:module';
import { randomBytes } from 'node:crypto';
import assert from 'node:assert/strict';
import test from 'node:test';

const require = createRequire(import.meta.url);
const { optimizePhotoUpload } = require('../dist/lib/imageUpload');
const sharp = require('sharp');

async function noisyPng(width, height) {
  // Random pixels so the PNG cannot compress away to nothing and the WebP
  // re-encode has to actually do work.
  const channels = 3;
  const raw = randomBytes(width * height * channels);
  return sharp(raw, { raw: { width, height, channels } }).png().toBuffer();
}

test('a large photo is re-encoded to a smaller WebP', async () => {
  const original = await noisyPng(2400, 1800);
  const stored = await optimizePhotoUpload(original, 'image/png', '.png');
  assert.equal(stored.mime, 'image/webp');
  assert.equal(stored.extension, '.webp');
  assert.ok(stored.size < original.length, `expected ${stored.size} < ${original.length}`);
  assert.equal(stored.buffer.length, stored.size);
  const meta = await sharp(stored.buffer).metadata();
  assert.equal(meta.format, 'webp');
  assert.ok(Math.max(meta.width, meta.height) <= 1600);
});

test('GIFs are stored untouched so animation survives', async () => {
  const original = Buffer.from('GIF89a-not-really-decoded');
  const stored = await optimizePhotoUpload(original, 'image/gif', '.gif');
  assert.equal(stored.extension, '.gif');
  assert.equal(stored.mime, 'image/gif');
  assert.equal(stored.buffer, original);
});

test('undecodable bytes fall back to the original upload', async () => {
  const broken = Buffer.from('definitely-not-an-image');
  const stored = await optimizePhotoUpload(broken, 'image/png', '.png');
  assert.equal(stored.mime, 'image/png');
  assert.equal(stored.extension, '.png');
  assert.equal(stored.buffer, broken);
  assert.equal(stored.size, broken.length);
});
