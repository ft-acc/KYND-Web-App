import { Router } from 'express';
import { readdir } from 'fs/promises';
import { existsSync, mkdirSync } from 'fs';
import path from 'path';
import multer from 'multer';
import sharp from 'sharp';
import type { NextFunction, Request, Response } from 'express';
import pool from '../lib/mysql';
import { validateImageUpload } from '../lib/imageUpload';

// SVG omitted: uploaded SVGs can carry script and become stored XSS when served.
const IMAGE_EXTENSIONS = ['.webp', '.png', '.jpg', '.jpeg', '.gif', '.avif'];
const IMAGE_MIMETYPES = ['image/webp', 'image/png', 'image/jpeg', 'image/jpg', 'image/gif', 'image/avif'];

const projectRoot = path.join(__dirname, '..', '..');
const imageDir = path.join(projectRoot, 'public', 'images');

mkdirSync(imageDir, { recursive: true });

const upload = multer({
  // Uploaded bytes go into the `images` table, not the filesystem: committed
  // artwork ships inside the Docker image, so anything written to public/ at
  // runtime would vanish on the next deploy anyway.
  storage: multer.memoryStorage(),
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (IMAGE_MIMETYPES.includes(file.mimetype) && IMAGE_EXTENSIONS.includes(ext)) {
      cb(null, true);
    } else {
      cb(new Error('Unsupported image type.'));
    }
  },
  limits: {
    fileSize: 5 * 1024 * 1024,
    files: 1,
    fields: 8,
    fieldSize: 32 * 1024,
    parts: 9,
  },
});

function sanitizeBase(name: string) {
  return name.replace(/[^a-zA-Z0-9_ -]/g, '').replace(/\s+/g, ' ').trim();
}

// Filenames double as the public URL (/images/<name>), so an upload must not
// collide with a committed file on disk or a row already in the table.
async function pickFilename(base: string, ext: string): Promise<string> {
  let candidate = `${base}${ext}`;
  for (let i = 2; ; i++) {
    const [rows] = await pool.query('SELECT id FROM images WHERE filename = ? LIMIT 1', [candidate]);
    if (!(rows as any[]).length && !existsSync(path.join(imageDir, candidate))) return candidate;
    candidate = `${base}-${i}${ext}`;
  }
}

// Private on-site job/visit photos uploaded via vendor routes must never be
// listed or served publicly through /api/images or /images/:name.
export function isPrivateJobImageName(filename: string): boolean {
  return /^(?:job|visit)-/i.test(filename);
}

const CONVERTIBLE_TARGETS: Record<string, { mime: string; format: 'avif' | 'webp' | 'jpg' }> = {
  '.avif': { mime: 'image/avif', format: 'avif' },
  '.webp': { mime: 'image/webp', format: 'webp' },
  '.jpg': { mime: 'image/jpeg', format: 'jpg' },
};

const MAX_CONCURRENT_ENCODES = 2;
let activeEncodes = 0;
const inflightEncodes = new Map<string, Promise<Buffer>>();

async function encodeVariant(input: Buffer, format: 'avif' | 'webp' | 'jpg'): Promise<Buffer> {
  if (format === 'avif') {
    return sharp(input).avif({ quality: 55, effort: 4 }).toBuffer();
  }
  if (format === 'webp') {
    return sharp(input).webp({ quality: 80 }).toBuffer();
  }
  return sharp(input)
    .flatten({ background: '#ffffff' })
    .jpeg({ quality: 82, mozjpeg: true })
    .toBuffer();
}

async function encodeVariantThrottled(name: string, input: Buffer, format: 'avif' | 'webp' | 'jpg'): Promise<Buffer | null> {
  const existing = inflightEncodes.get(name);
  if (existing) return existing;
  if (activeEncodes >= MAX_CONCURRENT_ENCODES) return null;
  activeEncodes++;
  const task = encodeVariant(input, format).finally(() => {
    activeEncodes--;
    inflightEncodes.delete(name);
  });
  inflightEncodes.set(name, task);
  return task;
}

// Mounted at /images/:name in server.ts, after express.static: a committed
// file on disk wins, and the table is the fallback for uploaded artwork.
// When a browser requests an .avif/.webp/.jpg variant of a DB-stored image,
// convert from the stored original on first request and cache it back in `images`.
export async function serveStoredImage(req: Request, res: Response) {
  try {
    const name = String(req.params.name || '');
    if (!name || isPrivateJobImageName(name)) return res.status(404).end();
    const [rows] = await pool.query(
      'SELECT mime_type, data FROM images WHERE filename = ? LIMIT 1',
      [name]
    );
    let row = (rows as any[])[0] as { mime_type: string; data: Buffer } | undefined;

    if (!row) {
      const ext = path.extname(name).toLowerCase();
      const target = CONVERTIBLE_TARGETS[ext];
      if (target) {
        const stem = name.slice(0, -ext.length);
        const [srcRows] = await pool.query(
          'SELECT filename, data FROM images WHERE filename IN (?, ?, ?, ?) LIMIT 1',
          [`${stem}.png`, `${stem}.jpeg`, `${stem}.jpg`, `${stem}.webp`]
        );
        const src = (srcRows as any[])[0] as { filename: string; data: Buffer } | undefined;
        if (src?.data) {
          const converted = await encodeVariantThrottled(name, src.data, target.format);
          if (converted) {
            row = { mime_type: target.mime, data: converted };
            // Cache converted bytes back into `images` so subsequent requests skip encoding.
            void pool.query(
              'INSERT IGNORE INTO images (filename, mime_type, data, size_bytes) VALUES (?, ?, ?, ?)',
              [name, target.mime, converted, converted.length]
            ).catch(() => {});
          }
        }
      }
    }

    if (!row) return res.status(404).end();
    res.setHeader('Content-Type', row.mime_type);
    res.setHeader('Content-Length', String(row.data.length));
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    res.send(row.data);
  } catch (err) {
    console.error('[GET /images/:name]', err);
    res.status(500).json({ error: 'Failed to load image.' });
  }
}

const router = Router();

router.get('/', async (_req, res) => {
  try {
    const entries = await readdir(imageDir, { withFileTypes: true });
    const [rows] = await pool.query(
      "SELECT filename FROM images WHERE filename NOT LIKE 'job-%' AND filename NOT LIKE 'visit-%'"
    );

    const allOnDisk = entries
      .filter(
        (entry) =>
          entry.isFile() &&
          !entry.name.startsWith('.') &&
          !isPrivateJobImageName(entry.name) &&
          IMAGE_EXTENSIONS.includes(path.extname(entry.name).toLowerCase())
      )
      .map((entry) => entry.name);
    // Hide generated .avif/.webp/.jpg sibling variants when the original .png
    // is present on disk so admin image pickers stay clean (one entry per artwork).
    const pngStems = new Set(
      allOnDisk
        .filter((name) => name.toLowerCase().endsWith('.png'))
        .map((name) => name.slice(0, -4).toLowerCase())
    );
    const onDisk = allOnDisk.filter((name) => {
      const ext = path.extname(name).toLowerCase();
      if (ext === '.png') return true;
      const stem = name.slice(0, -ext.length).toLowerCase();
      return !pngStems.has(stem);
    });
    const inDb = (rows as any[])
      .map((row) => row.filename as string)
      .filter((name) => !isPrivateJobImageName(name));

    const combined = [...new Set([...onDisk, ...inDb])];
    const allPngStems = new Set(
      combined
        .filter((name) => name.toLowerCase().endsWith('.png'))
        .map((name) => name.slice(0, -4).toLowerCase())
    );
    const deduped = combined.filter((name) => {
      const ext = path.extname(name).toLowerCase();
      if (ext === '.png') return true;
      const stem = name.slice(0, -ext.length).toLowerCase();
      return !allPngStems.has(stem);
    });

    const images = deduped
      .map((name) => `/images/${name}`)
      .sort((a, b) => a.localeCompare(b));

    res.status(200).json({ data: images });
  } catch {
    res.status(500).json({ error: 'Failed to list images.' });
  }
});

// multer reports failures (oversized file, rejected type) via next(err); map
// them to a real status instead of the generic 500.
function uploadSingle(req: Request, res: Response, next: NextFunction) {
  upload.single('image')(req, res, (err: any) => {
    if (!err) return next();
    if (err instanceof multer.MulterError) {
      return res.status(err.code === 'LIMIT_FILE_SIZE' ? 413 : 400).json({ error: err.message });
    }
    return res.status(400).json({ error: err?.message || 'Upload failed.' });
  });
}

router.post('/upload', uploadSingle, async (req: Request, res: Response) => {
  const file = req.file;
  if (!file) {
    return res.status(400).json({ error: 'No image file provided.' });
  }
  const image = validateImageUpload(file.buffer, file.mimetype, file.originalname);
  if (!image) return res.status(400).json({ error: 'Image content does not match its file type.' });
  try {
    const ext = image.extension;
    const base = sanitizeBase(path.basename(file.originalname, ext)) || 'image';
    const filename = await pickFilename(base, ext);
    await pool.query(
      'INSERT INTO images (filename, mime_type, data, size_bytes) VALUES (?, ?, ?, ?)',
      [filename, image.mime, file.buffer, file.size]
    );
    res.status(201).json({ data: `/images/${filename}` });
  } catch (err: any) {
    console.error('[POST /api/images/upload]', err);
    // The blob goes over the wire in a single packet; MySQL rejects it when it
    // exceeds max_allowed_packet (XAMPP ships with 1MB, MySQL 8 defaults to 64MB).
    if (err?.code === 'ER_NET_PACKET_TOO_LARGE') {
      return res.status(413).json({
        error: 'Image is too large for the database. Use a smaller file or raise MySQL max_allowed_packet.',
      });
    }
    res.status(500).json({ error: 'Failed to save image.' });
  }
});

export default router;
