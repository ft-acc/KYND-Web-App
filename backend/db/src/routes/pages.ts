import { Router } from 'express';
import pool from '../lib/mysql';

const router = Router();

const SLUG_RE = /^[a-z0-9-]{2,64}$/;

export const STANDARD_PAGES = [
  { slug: 'about', label: 'About Us', defaultTitle: 'About Kynd', defaultSubtitle: 'Trusted people for the moments that matter.' },
  { slug: 'privacy-policy', label: 'Privacy Policy', defaultTitle: 'Privacy Policy', defaultSubtitle: 'Last updated: December 2026' },
  { slug: 'terms-of-service', label: 'Terms & Conditions', defaultTitle: 'Terms & Conditions', defaultSubtitle: 'Terms of use for the Kynd app and website.' },
  { slug: 'cancellation-policy', label: 'Cancellation Policy', defaultTitle: 'Cancellation Policy', defaultSubtitle: 'Simple, fair, and transparent.' },
  { slug: 'faq', label: 'FAQ', defaultTitle: 'Frequently Asked Questions', defaultSubtitle: 'Everything you need to know about Kynd.' },
];

let tableReady = false;
async function ensureCmsPagesTable() {
  if (tableReady) return;
  await pool.query(`
    CREATE TABLE IF NOT EXISTS cms_pages (
      id INT AUTO_INCREMENT PRIMARY KEY,
      slug VARCHAR(64) NOT NULL UNIQUE,
      title VARCHAR(255) NOT NULL,
      subtitle VARCHAR(500) NULL,
      body MEDIUMTEXT NOT NULL,
      updated_by VARCHAR(255) NULL,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `);
  tableReady = true;
}

// GET /api/pages — list all standard + custom CMS pages
router.get('/', async (_req, res) => {
  await ensureCmsPagesTable();
  const [rows]: any = await pool.query(
    `SELECT slug, title, subtitle, body, updated_by,
            DATE_FORMAT(updated_at, '%Y-%m-%d %H:%i:%s') AS updated_at
       FROM cms_pages
      ORDER BY slug ASC`
  );
  const bySlug = new Map<string, any>(rows.map((r: any) => [String(r.slug), r]));
  const result = STANDARD_PAGES.map((std) => {
    const saved = bySlug.get(std.slug);
    if (saved) bySlug.delete(std.slug);
    return {
      slug: std.slug,
      label: std.label,
      title: saved?.title || std.defaultTitle,
      subtitle: saved?.subtitle ?? std.defaultSubtitle,
      body: saved?.body ?? '',
      updatedBy: saved?.updated_by || null,
      updatedAt: saved?.updated_at || null,
      customized: Boolean(saved),
    };
  });
  for (const extra of bySlug.values()) {
    result.push({
      slug: extra.slug,
      label: extra.title || extra.slug,
      title: extra.title,
      subtitle: extra.subtitle || '',
      body: extra.body || '',
      updatedBy: extra.updated_by || null,
      updatedAt: extra.updated_at || null,
      customized: true,
    });
  }
  return res.json({ data: result });
});

// GET /api/pages/:slug — public read of a single CMS page
router.get('/:slug', async (req, res) => {
  const slug = String(req.params.slug || '').trim().toLowerCase();
  if (!SLUG_RE.test(slug)) {
    return res.status(400).json({ error: 'Invalid page slug.' });
  }
  await ensureCmsPagesTable();
  const [rows]: any = await pool.query(
    `SELECT slug, title, subtitle, body, updated_by,
            DATE_FORMAT(updated_at, '%Y-%m-%d %H:%i:%s') AS updated_at
       FROM cms_pages
      WHERE slug = ?
      LIMIT 1`,
    [slug]
  );
  const saved = rows[0];
  if (!saved) {
    return res.json({ data: null });
  }
  return res.json({
    data: {
      slug: saved.slug,
      title: saved.title,
      subtitle: saved.subtitle || '',
      body: saved.body || '',
      updatedBy: saved.updated_by || null,
      updatedAt: saved.updated_at || null,
      customized: true,
    },
  });
});

// PUT /api/pages/:slug — admin-only upsert
router.put('/:slug', async (req, res) => {
  const slug = String(req.params.slug || '').trim().toLowerCase();
  if (!SLUG_RE.test(slug)) {
    return res.status(400).json({ error: 'Invalid page slug (use lowercase letters, numbers, and hyphens).' });
  }
  const title = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
  const subtitle = typeof req.body?.subtitle === 'string' ? req.body.subtitle.trim() : '';
  const body = typeof req.body?.body === 'string' ? req.body.body.trim() : '';
  if (!title) {
    return res.status(400).json({ error: 'Page title is required.' });
  }
  if (!body) {
    return res.status(400).json({ error: 'Page content cannot be empty.' });
  }
  const updatedBy = req.session?.email || req.session?.name || 'admin';
  await ensureCmsPagesTable();
  await pool.query(
    `INSERT INTO cms_pages (slug, title, subtitle, body, updated_by)
     VALUES (?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE
       title = VALUES(title),
       subtitle = VALUES(subtitle),
       body = VALUES(body),
       updated_by = VALUES(updated_by)`,
    [slug, title.slice(0, 255), subtitle.slice(0, 500) || null, body, updatedBy]
  );
  const [rows]: any = await pool.query(
    `SELECT slug, title, subtitle, body, updated_by,
            DATE_FORMAT(updated_at, '%Y-%m-%d %H:%i:%s') AS updated_at
       FROM cms_pages
      WHERE slug = ?
      LIMIT 1`,
    [slug]
  );
  const saved = rows[0];
  return res.json({
    data: {
      slug: saved.slug,
      title: saved.title,
      subtitle: saved.subtitle || '',
      body: saved.body || '',
      updatedBy: saved.updated_by || null,
      updatedAt: saved.updated_at || null,
      customized: true,
    },
  });
});

// DELETE /api/pages/:slug — admin-only reset to default copy
router.delete('/:slug', async (req, res) => {
  const slug = String(req.params.slug || '').trim().toLowerCase();
  if (!SLUG_RE.test(slug)) {
    return res.status(400).json({ error: 'Invalid page slug.' });
  }
  await ensureCmsPagesTable();
  await pool.query('DELETE FROM cms_pages WHERE slug = ?', [slug]);
  return res.json({ success: true });
});

export default router;
