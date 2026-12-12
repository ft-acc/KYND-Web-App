// Seed the permanent occasion bundles and the first two campaign drafts.
//
// Not part of `db.sql` — that file is schema-only. This is content: six
// bundles the storefront's `/help` hub renders, plus the Christmas/CNY campaign
// rows that promotional clones will attach to.
//
// Idempotent: bundles are upserted by slug and each bundle's items/suggestions
// are replaced, so re-running after a catalog change is safe. Catalog services
// are matched by name against the live catalog; a slot whose service is missing
// is skipped and reported, so this runs against any catalog state.
//
// Usage (from backend/db):
//   node scripts/seed-bundles.mjs            # report what would change
//   node scripts/seed-bundles.mjs --apply    # write

import mysql from 'mysql2/promise';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

try {
  const __dirname = dirname(fileURLToPath(import.meta.url));
  const raw = readFileSync(join(__dirname, '..', '.env.local'), 'utf8');
  for (const line of raw.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq).trim();
    let value = trimmed.slice(eq + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (!(key in process.env)) process.env[key] = value;
  }
} catch {
  // No .env.local; rely on process env / defaults.
}

const APPLY = process.argv.includes('--apply');

const CAMPAIGNS = [
  {
    code: 'XMAS2026',
    name: 'Christmas 2026',
    kind: 'bundle',
    discountPct: 15,
    startsAt: '2026-11-15 00:00:00',
    endsAt: '2026-12-24 23:59:59',
    maxRedemptions: 200,
    status: 'draft',
  },
  {
    code: 'CNY2027',
    name: 'Chinese New Year 2027',
    kind: 'bundle',
    discountPct: 15,
    startsAt: '2027-01-10 00:00:00',
    endsAt: '2027-02-05 23:59:59',
    maxRedemptions: 200,
    status: 'draft',
  },
];

// `service` is matched by exact name first, then by the longest LIKE match, so
// a catalog rename degrades to "slot skipped + reported" rather than an error.
const BUNDLES = [
  {
    slug: 'new-home-move-in',
    name: 'New Home & Move-In',
    tagline: 'Walk into a clean, ready home on day one.',
    description:
      'A move-in clean plus the extras a new flat needs before the boxes arrive. Add aircon servicing or a second cleaner and we handle the rest.',
    occasion: 'moving',
    heroImage: '/images/Home Cleaning.png',
    cardImage: '/images/Home Cleaning.png',
    icon: 'home',
    accentColor: 'terracotta',
    discountPct: 15,
    minServices: 2,
    sortOrder: 10,
    items: [
      { service: 'Home Cleaning', note: 'Whole-home move-in clean', required: true, maxQty: 2 },
      { service: 'AC Cleaning', note: 'Before the furniture goes in', required: false, maxQty: 2 },
      { service: 'Home Move-Out Cleaning', note: 'Deep clean of the old place', required: false },
    ],
    suggestions: ['AC Cleaning', 'Home Move-Out Cleaning'],
  },
  {
    slug: 'move-out-handover',
    name: 'Move-Out & Handover',
    tagline: 'Get your deposit back without the scrubbing.',
    description:
      'Handover-grade cleaning for the flat you are leaving, with optional aircon servicing and a final touch-up visit so the landlord walkthrough is a formality.',
    occasion: 'moving',
    heroImage: '/images/Home Cleaning.png',
    cardImage: '/images/Home Cleaning.png',
    icon: 'key',
    accentColor: 'sage',
    discountPct: 15,
    minServices: 2,
    sortOrder: 20,
    items: [
      { service: 'Home Move-Out Cleaning', note: 'Handover standard, whole unit', required: true },
      { service: 'AC Cleaning', note: 'Often required by tenancy agreements', required: false, maxQty: 2 },
      { service: 'Home Cleaning', note: 'Final touch-up before inspection', required: false },
    ],
    suggestions: ['AC Cleaning', 'Home Cleaning'],
  },
  {
    slug: 'new-baby-confinement',
    name: 'New Baby & Confinement',
    tagline: 'A second pair of hands for the first weeks home.',
    description:
      'Babysitting support plus a home reset so the household keeps running while you recover. Trusted, background-checked help on your schedule.',
    occasion: 'new_baby',
    heroImage: '/images/Baby Sitter.png',
    cardImage: '/images/Baby Sitter.png',
    icon: 'baby',
    accentColor: 'accent',
    discountPct: 15,
    minServices: 2,
    sortOrder: 30,
    items: [
      { service: 'Baby Sitter', note: 'Daytime or overnight support', required: true, maxQty: 4 },
      { service: 'Home Cleaning', note: 'Weekly reset while you recover', required: false, maxQty: 2 },
      { service: 'Tutor', note: 'Keep older siblings on track', required: false },
    ],
    suggestions: ['Home Cleaning'],
  },
  {
    slug: 'weekly-reset',
    name: 'Weekly Reset',
    tagline: 'The busy household, handled every week.',
    description:
      'A standing clean for the whole home plus the maintenance jobs that always slip — aircon servicing, the balcony nobody has touched since March.',
    occasion: 'reset',
    heroImage: '/images/Home Cleaning.png',
    cardImage: '/images/Home Cleaning.png',
    icon: 'refresh',
    accentColor: 'sage',
    discountPct: 15,
    minServices: 2,
    sortOrder: 40,
    items: [
      {
        subcategory: 'General Home Cleaning',
        label: 'Weekly house clean',
        note: 'Pick home size and hours on the page',
        required: true,
        maxQty: 2,
      },
      { service: 'AC Cleaning', note: 'Quarterly is usually enough', required: false, maxQty: 2 },
    ],
    suggestions: ['AC Cleaning'],
  },
  {
    slug: 'festive-prep',
    name: 'Festive Prep',
    tagline: 'Host without the panic clean the night before.',
    description:
      'Deep clean, guest-ready rooms and the finishing touches before the family arrives. Book early — festive weeks fill fastest.',
    occasion: 'festive',
    heroImage: '/images/Home Cleaning.png',
    cardImage: '/images/Home Cleaning.png',
    icon: 'sparkles',
    accentColor: 'terracotta',
    discountPct: 15,
    minServices: 2,
    sortOrder: 50,
    campaignCode: 'XMAS2026',
    items: [
      { service: 'Home Move-Out Cleaning', note: 'Deep clean of every room', required: true },
      { service: 'Home Cleaning', note: 'A second pass the day before', required: false },
      { service: 'AC Cleaning', note: 'Guest rooms included', required: false, maxQty: 2 },
    ],
    suggestions: ['AC Cleaning'],
  },
  {
    slug: 'elder-care-companionship',
    name: 'Elder Care & Companionship',
    tagline: 'Company, errands and a helping hand at home.',
    description:
      'Companion visits and wellness support for ageing parents, paired with a home reset. Care needs vary, so we confirm the plan with you before booking.',
    occasion: 'elder',
    heroImage: '/images/body-massage.jpg',
    cardImage: '/images/body-massage.jpg',
    icon: 'heart',
    accentColor: 'sage',
    discountPct: 15,
    minServices: 2,
    sortOrder: 60,
    items: [
      { service: 'Body Massage', note: 'Mobile massage at home, for mobility and comfort', required: true, maxQty: 2 },
      { service: 'Home Cleaning', note: 'Light household reset', required: false, maxQty: 2 },
      { service: 'Tutor', note: 'Friendly digital help for grandparents', required: false },
    ],
    suggestions: ['Home Cleaning'],
  },
];

function serviceResolver(services) {
  const byName = new Map(services.map((s) => [String(s.name).toLowerCase().trim(), s]));
  return (name) => {
    const key = String(name).toLowerCase().trim();
    const exact = byName.get(key);
    if (exact) return exact;
    // Fall back to the longest partial match that is live, so "Home Cleaning"
    // still resolves when the catalog carries "Home Cleaning (3 hours)".
    const candidates = services
      .filter((s) => s.status === 'live' && String(s.name).toLowerCase().includes(key))
      .sort((a, b) => String(a.name).length - String(b.name).length);
    return candidates[0] || null;
  };
}

async function main() {
  const pool = mysql.createPool({
    host: process.env.MYSQL_HOST || 'localhost',
    user: process.env.MYSQL_USER || 'root',
    password: process.env.MYSQL_PASSWORD || 'root123',
    database: process.env.MYSQL_DATABASE || 'urban_service',
    waitForConnections: true,
    connectionLimit: 5,
    queueLimit: 0,
    dateStrings: true,
  });

  try {
    const [tableRows] = await pool.query(
      `SELECT TABLE_NAME AS name
         FROM information_schema.TABLES
        WHERE TABLE_SCHEMA = DATABASE()
          AND TABLE_NAME IN ('bundles','bundle_items','bundle_suggestions','campaigns')`
    );
    const present = new Set((tableRows || []).map((r) => String(r.name)));
    const missingTables = ['bundles', 'bundle_items', 'bundle_suggestions', 'campaigns']
      .filter((t) => !present.has(t));
    if (missingTables.length) {
      console.error(`Missing tables: ${missingTables.join(', ')}.`);
      console.error('Run `node scripts/migrate-bundles.mjs --apply` first.');
      process.exitCode = 1;
      return;
    }

    console.log(APPLY ? 'Applying bundle seed...' : 'Dry run (add --apply to write).');

    // 1. Campaigns (upsert by code; status is only set on create, so a campaign
    // an operator already published is never knocked back to draft).
    const campaignIds = new Map();
    for (const c of CAMPAIGNS) {
      const [rows] = await pool.query('SELECT id FROM campaigns WHERE code = ? LIMIT 1', [c.code]);
      const existing = rows[0]?.id ?? null;
      if (!APPLY) {
        campaignIds.set(c.code, existing);
        console.log(`  campaign ${c.code} -> ${existing ? `exists (id=${existing})` : 'would be created'}`);
        continue;
      }
      if (existing) {
        await pool.query(
          `UPDATE campaigns
              SET name = ?, kind = ?, discount_pct = ?, starts_at = ?, ends_at = ?, max_redemptions = ?
            WHERE id = ?`,
          [c.name, c.kind, c.discountPct, c.startsAt, c.endsAt, c.maxRedemptions, existing]
        );
        campaignIds.set(c.code, existing);
        console.log(`  campaign ${c.code} -> updated (id=${existing})`);
      } else {
        const [result] = await pool.query(
          `INSERT INTO campaigns (code, name, kind, discount_pct, starts_at, ends_at, max_redemptions, status)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          [c.code, c.name, c.kind, c.discountPct, c.startsAt, c.endsAt, c.maxRedemptions, c.status]
        );
        campaignIds.set(c.code, result.insertId);
        console.log(`  campaign ${c.code} -> created (id=${result.insertId}, ${c.status})`);
      }
    }

    // 2. Catalog lookup once; every slot resolves against it.
    const [services] = await pool.query('SELECT id, name, status FROM catalog_services');
    const resolve = serviceResolver(services);
    await seedBundles(pool, resolve, campaignIds);

    if (APPLY) console.log('Done. Bundles are live; campaigns stay draft until you publish them.');
  } finally {
    await pool.end();
  }
}

async function seedBundles(pool, resolve, campaignIds) {
  // A slot can point at a whole subcategory (`subcategory: 'General Home
  // Cleaning'`) instead of one service, which is how variant slots stay
  // reachable; the name is matched against `catalog_subcategories.name`.
  const [subcatRows] = await pool.query('SELECT id, name FROM catalog_subcategories');
  const subcatByName = new Map(
    (subcatRows || []).map((s) => [String(s.name).trim().toLowerCase(), s])
  );
  for (const bundle of BUNDLES) {
    const items = [];
    const skipped = [];
    for (const item of bundle.items) {
      if (item.subcategory) {
        const sub = subcatByName.get(String(item.subcategory).trim().toLowerCase());
        if (!sub) {
          skipped.push(item.subcategory);
          continue;
        }
        items.push({
          catalogId: null,
          subcategoryId: Number(sub.id),
          label: item.label || String(sub.name),
          note: item.note || null,
          required: item.required ? 1 : 0,
          defaultQty: item.defaultQty ?? 1,
          maxQty: Math.max(item.defaultQty ?? 1, item.maxQty ?? 1),
        });
        continue;
      }
      const service = resolve(item.service);
      if (!service) {
        skipped.push(item.service);
        continue;
      }
      items.push({
        catalogId: Number(service.id),
        subcategoryId: null,
        label: item.label || String(service.name),
        note: item.note || null,
        required: item.required ? 1 : 0,
        defaultQty: item.defaultQty ?? 1,
        maxQty: Math.max(item.defaultQty ?? 1, item.maxQty ?? 1),
      });
    }
    const suggestions = [];
    for (const name of bundle.suggestions || []) {
      const service = resolve(name);
      if (!service) {
        skipped.push(name);
        continue;
      }
      suggestions.push({ catalogId: Number(service.id), label: String(service.name) });
    }
    const unmatched = skipped.length ? `, unmatched: ${[...new Set(skipped)].join(', ')}` : '';

    if (!items.length) {
      console.warn(`  ${bundle.slug}: no catalog services matched — skipped entirely${unmatched}`);
      continue;
    }
    if (!APPLY) {
      console.log(`  ${bundle.slug}: ${items.length} item(s), ${suggestions.length} suggestion(s)${unmatched}`);
      continue;
    }

    const campaignId = bundle.campaignCode ? campaignIds.get(bundle.campaignCode) ?? null : null;
    const [existingRows] = await pool.query('SELECT id FROM bundles WHERE slug = ? LIMIT 1', [bundle.slug]);
    let bundleId = existingRows[0]?.id ?? null;

    if (bundleId) {
      await pool.query(
        `UPDATE bundles
            SET name = ?, tagline = ?, description = ?, occasion = ?, hero_image = ?, card_image = ?,
                icon = ?, accent_color = ?, discount_pct = ?, min_services = ?, is_promotional = ?,
                campaign_id = ?, status = 'live', sort_order = ?
          WHERE id = ?`,
        [
          bundle.name, bundle.tagline, bundle.description, bundle.occasion,
          bundle.heroImage, bundle.cardImage, bundle.icon, bundle.accentColor,
          bundle.discountPct, bundle.minServices, campaignId ? 1 : 0,
          campaignId, bundle.sortOrder, bundleId,
        ]
      );
    } else {
      const [result] = await pool.query(
        `INSERT INTO bundles
           (slug, name, tagline, description, occasion, hero_image, card_image, icon, accent_color,
            discount_pct, min_services, is_promotional, campaign_id, status, sort_order)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'live', ?)`,
        [
          bundle.slug, bundle.name, bundle.tagline, bundle.description, bundle.occasion,
          bundle.heroImage, bundle.cardImage, bundle.icon, bundle.accentColor,
          bundle.discountPct, bundle.minServices, campaignId ? 1 : 0, campaignId, bundle.sortOrder,
        ]
      );
      bundleId = result.insertId;
    }

    // Replace children so a removed slot or a renamed variant never lingers.
    await pool.query('DELETE FROM bundle_items WHERE bundle_id = ?', [bundleId]);
    for (const [index, item] of items.entries()) {
      await pool.query(
        `INSERT INTO bundle_items
           (bundle_id, catalog_service_id, subcategory_id, label, note, is_required, is_optional, default_qty, max_qty, sort_order)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          bundleId, item.catalogId, item.subcategoryId, item.label, item.note, item.required,
          item.required ? 0 : 1, item.defaultQty, item.maxQty, index,
        ]
      );
    }

    await pool.query('DELETE FROM bundle_suggestions WHERE bundle_id = ?', [bundleId]);
    for (const [index, suggestion] of suggestions.entries()) {
      await pool.query(
        `INSERT INTO bundle_suggestions (bundle_id, catalog_service_id, label, sort_order)
         VALUES (?, ?, ?, ?)`,
        [bundleId, suggestion.catalogId, suggestion.label, index]
      );
    }

    console.log(
      `  ${bundle.slug} -> id=${bundleId}, ${items.length} item(s), ${suggestions.length} suggestion(s)${unmatched}`
    );
  }
}

main().catch((err) => {
  console.error(err?.message || err?.code || err);
  if (err?.code === 'ECONNREFUSED' || err?.code === 'ER_ACCESS_DENIED_ERROR') {
    console.error('Check MySQL is running and MYSQL_HOST / MYSQL_USER / MYSQL_PASSWORD (or .env.local) are correct.');
  }
  process.exitCode = 1;
});
