import { Router } from 'express';
import { exec, one, query, tx } from '../core/db';
import { slugify } from '../core/values';
import { clearPublicBundleCache } from './bundles';

// Admin authoring for occasion bundles (Superadmin > Occasions).
//
// Mounted at `/api/admin/bundles` — a distinct prefix on purpose: the public
// allowlist in `core/session.ts` treats every GET under `/api/bundles` as
// anonymous, so a draft bundle list must not live there. Every handler below
// therefore sits behind the normal admin gate.
//
// The storefront caches bundles in-process, so each successful write clears
// that cache (`clearPublicBundleCache`) and a new bundle is visible on the next
// request instead of after CATALOG_CACHE_SECONDS.
const router = Router();

export const BUNDLE_OCCASIONS = ['moving', 'new_baby', 'festive', 'reset', 'elder', 'other'];
export const BUNDLE_STATUSES = ['draft', 'live', 'archived'];
const CAMPAIGN_STATUSES = ['draft', 'live', 'ended'];

type ItemInput = {
  catalogId: number | null;
  subcategoryId: number | null;
  label: string | null;
  note: string | null;
  isRequired: boolean;
  isOptional: boolean;
  defaultQty: number;
  maxQty: number;
};

type SuggestionInput = {
  addonId: number | null;
  catalogId: number | null;
  label: string | null;
  note: string | null;
  discountPct: number | null;
};

function posInt(value: unknown): number | null {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.trunc(n) : null;
}

function clampInt(value: unknown, fallback: number, min: number, max: number): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

function text(value: unknown, max: number): string | null {
  if (value === null || value === undefined) return null;
  const s = String(value).trim();
  if (!s) return null;
  return s.slice(0, max);
}

/** Anything numeric is clamped to 0–50; `''`/`null` falls back to the default. */
function discountPct(value: unknown, fallback: number): number {
  if (value === null || value === undefined || value === '') return fallback;
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(0, Math.min(50, Math.round(n * 100) / 100));
}

/** Accepts the "YYYY-MM-DD" / "YYYY-MM-DDTHH:MM" strings a date input sends. */
function sgtDateTime(value: unknown): string | null {
  const raw = text(value, 19);
  if (!raw) return null;
  const normalised = raw.replace('T', ' ');
  if (!/^\d{4}-\d{2}-\d{2}( \d{2}:\d{2}(:\d{2})?)?$/.test(normalised)) return null;
  return normalised.length === 10 ? `${normalised} 00:00:00` : normalised;
}

function normaliseItems(raw: unknown): ItemInput[] {
  const list = Array.isArray(raw) ? raw : [];
  const items: ItemInput[] = [];
  for (const entry of list as any[]) {
    const catalogId = posInt(entry?.catalogId);
    const subcategoryId = catalogId ? null : posInt(entry?.subcategoryId);
    if (!catalogId && !subcategoryId) continue;
    const maxQty = clampInt(entry?.maxQty, 1, 1, 20);
    const isRequired = Boolean(entry?.isRequired);
    items.push({
      catalogId,
      subcategoryId,
      label: text(entry?.label, 140),
      note: text(entry?.note, 255),
      isRequired,
      isOptional: entry?.isOptional === undefined ? !isRequired : Boolean(entry.isOptional),
      defaultQty: clampInt(entry?.defaultQty, 1, 1, maxQty),
      maxQty,
    });
  }
  return items;
}

function normaliseSuggestions(raw: unknown): SuggestionInput[] {
  const list = Array.isArray(raw) ? raw : [];
  const suggestions: SuggestionInput[] = [];
  for (const entry of list as any[]) {
    const addonId = posInt(entry?.addonId);
    const catalogId = addonId ? null : posInt(entry?.catalogId);
    if (!addonId && !catalogId) continue;
    const pct = entry?.discountPct === null || entry?.discountPct === '' || entry?.discountPct === undefined
      ? null
      : Math.max(0, Math.min(100, Number(entry.discountPct) || 0));
    suggestions.push({
      addonId,
      catalogId,
      label: text(entry?.label, 140),
      note: text(entry?.note, 255),
      discountPct: pct,
    });
  }
  return suggestions;
}


/**
 * Rejects ids that do not exist, so a typo'd payload cannot create a slot that
 * silently renders nothing.
 */
async function resolveRefs(items: ItemInput[], suggestions: SuggestionInput[]) {
  const serviceIds = new Set<number>();
  const subcategoryIds = new Set<number>();
  const addonIds = new Set<number>();
  for (const item of items) {
    if (item.catalogId) serviceIds.add(item.catalogId);
    if (item.subcategoryId) subcategoryIds.add(item.subcategoryId);
  }
  for (const suggestion of suggestions) {
    if (suggestion.catalogId) serviceIds.add(suggestion.catalogId);
    if (suggestion.addonId) addonIds.add(suggestion.addonId);
  }

  const marks = (size: number) => new Array(size).fill('?').join(',');
  const services = serviceIds.size
    ? await query<{ id: number }>(
        `SELECT id FROM catalog_services WHERE id IN (${marks(serviceIds.size)})`,
        [...serviceIds]
      )
    : [];
  const subcategories = subcategoryIds.size
    ? await query<{ id: number }>(
        `SELECT id FROM catalog_subcategories WHERE id IN (${marks(subcategoryIds.size)})`,
        [...subcategoryIds]
      )
    : [];
  const addons = addonIds.size
    ? await query<{ id: number }>(
        `SELECT id FROM addons WHERE id IN (${marks(addonIds.size)})`,
        [...addonIds]
      )
    : [];

  const knownServices = new Set(services.map((row) => Number(row.id)));
  const knownSubcategories = new Set(subcategories.map((row) => Number(row.id)));
  const knownAddons = new Set(addons.map((row) => Number(row.id)));

  const missing: string[] = [];
  for (const id of serviceIds) if (!knownServices.has(id)) missing.push(`service ${id}`);
  for (const id of subcategoryIds) if (!knownSubcategories.has(id)) missing.push(`subcategory ${id}`);
  for (const id of addonIds) if (!knownAddons.has(id)) missing.push(`add-on ${id}`);
  return { missing };
}

async function replaceChildren(
  conn: any,
  bundleId: number,
  items: ItemInput[],
  suggestions: SuggestionInput[]
) {
  await conn.query('DELETE FROM bundle_items WHERE bundle_id = ?', [bundleId]);
  await conn.query('DELETE FROM bundle_suggestions WHERE bundle_id = ?', [bundleId]);

  let order = 0;
  for (const item of items) {
    await conn.query(
      `INSERT INTO bundle_items
         (bundle_id, catalog_service_id, subcategory_id, label, note,
          is_required, is_optional, default_qty, max_qty, sort_order)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        bundleId,
        item.catalogId,
        item.subcategoryId,
        item.label,
        item.note,
        item.isRequired ? 1 : 0,
        item.isOptional ? 1 : 0,
        item.defaultQty,
        item.maxQty,
        order++,
      ]
    );
  }

  order = 0;
  for (const suggestion of suggestions) {
    await conn.query(
      `INSERT INTO bundle_suggestions
         (bundle_id, addon_id, catalog_service_id, label, note, discount_pct, sort_order)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [
        bundleId,
        suggestion.addonId,
        suggestion.catalogId,
        suggestion.label,
        suggestion.note,
        suggestion.discountPct,
        order++,
      ]
    );
  }
}

async function loadAdminBundles() {
  const rows = await query<any>(
    `SELECT b.id, b.slug, b.name, b.tagline, b.description, b.occasion,
            b.hero_image, b.hero_image_focus, b.card_image, b.icon, b.accent_color,
            b.discount_pct, b.min_services, b.is_promotional, b.campaign_id,
            b.status, b.sort_order,
            DATE_FORMAT(b.updated_at, '%Y-%m-%d %H:%i:%s') AS updated_at,
            c.code AS campaign_code, c.name AS campaign_name, c.status AS campaign_status,
            DATE_FORMAT(c.starts_at, '%Y-%m-%d %H:%i') AS campaign_starts_at,
            DATE_FORMAT(c.ends_at, '%Y-%m-%d %H:%i') AS campaign_ends_at,
            c.max_redemptions, c.redemption_count
       FROM bundles b
       LEFT JOIN campaigns c ON c.id = b.campaign_id
      ORDER BY b.sort_order, b.id`
  );

  const items = await query<any>(
    `SELECT bi.id, bi.bundle_id, bi.catalog_service_id, bi.subcategory_id, bi.label, bi.note,
            bi.is_required, bi.is_optional, bi.default_qty, bi.max_qty, bi.sort_order,
            s.name AS service_name, sub.name AS subcategory_name
       FROM bundle_items bi
       LEFT JOIN catalog_services s ON s.id = bi.catalog_service_id
       LEFT JOIN catalog_subcategories sub ON sub.id = bi.subcategory_id
      ORDER BY bi.bundle_id, bi.sort_order, bi.id`
  );

  const suggestions = await query<any>(
    `SELECT bs.id, bs.bundle_id, bs.addon_id, bs.catalog_service_id, bs.label, bs.note,
            bs.discount_pct, bs.sort_order,
            a.name AS addon_name, a.customer_price AS addon_price,
            s.name AS service_name
       FROM bundle_suggestions bs
       LEFT JOIN addons a ON a.id = bs.addon_id
       LEFT JOIN catalog_services s ON s.id = bs.catalog_service_id
      ORDER BY bs.bundle_id, bs.sort_order, bs.id`
  );

  const itemsByBundle = new Map<number, any[]>();
  for (const row of items) {
    const key = Number(row.bundle_id);
    const list = itemsByBundle.get(key) || [];
    list.push({
      id: Number(row.id),
      catalogId: row.catalog_service_id === null ? null : Number(row.catalog_service_id),
      subcategoryId: row.subcategory_id === null ? null : Number(row.subcategory_id),
      label: row.label,
      note: row.note,
      name: row.service_name || row.subcategory_name || null,
      isRequired: Boolean(Number(row.is_required)),
      isOptional: Boolean(Number(row.is_optional)),
      defaultQty: Number(row.default_qty) || 1,
      maxQty: Number(row.max_qty) || 1,
    });
    itemsByBundle.set(key, list);
  }

  const suggestionsByBundle = new Map<number, any[]>();
  for (const row of suggestions) {
    const key = Number(row.bundle_id);
    const list = suggestionsByBundle.get(key) || [];
    list.push({
      id: Number(row.id),
      addonId: row.addon_id === null ? null : Number(row.addon_id),
      catalogId: row.catalog_service_id === null ? null : Number(row.catalog_service_id),
      label: row.label,
      note: row.note,
      name: row.addon_name || row.service_name || null,
      price: row.addon_price === null ? null : Number(row.addon_price),
      discountPct: row.discount_pct === null ? null : Number(row.discount_pct),
    });
    suggestionsByBundle.set(key, list);
  }

  return (rows as any[]).map((row) => {
    const id = Number(row.id);
    return {
      id,
      slug: String(row.slug),
      name: String(row.name),
      tagline: row.tagline,
      description: row.description,
      occasion: String(row.occasion || 'other'),
      heroImage: row.hero_image,
      heroImageFocus: row.hero_image_focus,
      cardImage: row.card_image,
      icon: row.icon,
      accentColor: row.accent_color,
      discountPct: Number(row.discount_pct),
      minServices: Number(row.min_services),
      isPromotional: Boolean(Number(row.is_promotional)),
      campaignId: row.campaign_id === null ? null : Number(row.campaign_id),
      campaign: row.campaign_code
        ? {
            code: String(row.campaign_code),
            name: String(row.campaign_name || row.campaign_code),
            status: String(row.campaign_status || 'draft'),
            startsAt: row.campaign_starts_at,
            endsAt: row.campaign_ends_at,
            maxRedemptions: row.max_redemptions === null ? null : Number(row.max_redemptions),
            redemptionCount: Number(row.redemption_count) || 0,
          }
        : null,
      status: String(row.status),
      sortOrder: Number(row.sort_order),
      updatedAt: row.updated_at,
      items: itemsByBundle.get(id) || [],
      suggestions: suggestionsByBundle.get(id) || [],
    };
  });
}


router.get('/', async (_req, res) => {
  const data = await loadAdminBundles();
  res.set('Cache-Control', 'private, no-store');
  res.json({ data });
});

/** Everything the editor's pickers need, in one round trip. */
router.get('/options', async (_req, res) => {
  const services = await query<any>(
    `SELECT s.id, s.name, s.status, s.duration, s.image, s.subcategory_id,
            sub.name AS subcategory_name, cat.name AS category_name
       FROM catalog_services s
       LEFT JOIN catalog_subcategories sub ON sub.id = s.subcategory_id
       LEFT JOIN catalog_categories cat ON cat.id = sub.category_id
      ORDER BY s.name`
  );
  const subcategories = await query<any>(
    `SELECT sub.id, sub.name, sub.is_addon, cat.name AS category_name
       FROM catalog_subcategories sub
       LEFT JOIN catalog_categories cat ON cat.id = sub.category_id
      ORDER BY cat.name, sub.name`
  );
  const addons = await query<any>(
    `SELECT id, name, customer_price FROM addons ORDER BY name`
  );
  const campaigns = await query<any>(
    `SELECT id, code, name, status, discount_pct,
            DATE_FORMAT(starts_at, '%Y-%m-%d %H:%i') AS starts_at,
            DATE_FORMAT(ends_at, '%Y-%m-%d %H:%i') AS ends_at,
            max_redemptions, redemption_count
       FROM campaigns
      ORDER BY (status = 'live') DESC, id DESC`
  );
  res.set('Cache-Control', 'private, no-store');
  res.json({
    data: {
      services: services.map((s) => ({
        id: Number(s.id),
        name: String(s.name),
        status: String(s.status),
        duration: s.duration,
        image: s.image,
        subcategoryId: s.subcategory_id === null ? null : Number(s.subcategory_id),
        subcategoryName: s.subcategory_name,
        categoryName: s.category_name,
      })),
      subcategories: subcategories.map((s) => ({
        id: Number(s.id),
        name: String(s.name),
        isAddon: Boolean(Number(s.is_addon)),
        categoryName: s.category_name,
      })),
      addons: addons.map((a) => ({
        id: Number(a.id),
        name: String(a.name),
        customerPrice: Number(a.customer_price),
      })),
      campaigns: campaigns.map((c) => ({
        id: Number(c.id),
        code: String(c.code),
        name: String(c.name),
        status: String(c.status),
        discountPct: c.discount_pct === null ? null : Number(c.discount_pct),
        startsAt: c.starts_at,
        endsAt: c.ends_at,
        maxRedemptions: c.max_redemptions === null ? null : Number(c.max_redemptions),
        redemptionCount: Number(c.redemption_count) || 0,
      })),
      occasions: BUNDLE_OCCASIONS,
      statuses: BUNDLE_STATUSES,
    },
  });
});

router.post('/campaigns', async (req, res) => {
  const body = req.body || {};
  const name = text(body.name, 120);
  const code = text(body.code, 40)?.toUpperCase() || (name ? slugify(name).toUpperCase().slice(0, 40) : null);
  if (!code || !name) {
    return res.status(400).json({ error: 'A campaign needs a code and a name.' });
  }
  const status = CAMPAIGN_STATUSES.includes(String(body.status)) ? String(body.status) : 'draft';
  try {
    const result = await exec(
      `INSERT INTO campaigns (code, name, kind, discount_pct, starts_at, ends_at, max_redemptions, status)
       VALUES (?, ?, 'bundle', ?, ?, ?, ?, ?)`,
      [
        code,
        name,
        body.discountPct === undefined || body.discountPct === '' ? null : discountPct(body.discountPct, 0),
        sgtDateTime(body.startsAt),
        sgtDateTime(body.endsAt),
        body.maxRedemptions === undefined || body.maxRedemptions === ''
          ? null
          : clampInt(body.maxRedemptions, 0, 0, 1000000),
        status,
      ]
    );
    const created = await one<any>(
      `SELECT id, code, name, status,
              DATE_FORMAT(starts_at, '%Y-%m-%d %H:%i') AS starts_at,
              DATE_FORMAT(ends_at, '%Y-%m-%d %H:%i') AS ends_at
         FROM campaigns WHERE id = ?`,
      [result.insertId]
    );
    return res.status(201).json({ data: created });
  } catch (err: any) {
    if (err?.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({ error: `Campaign code ${code} already exists.` });
    }
    console.error('[POST /api/admin/bundles/campaigns]', err);
    return res.status(500).json({ error: 'Failed to create the campaign.' });
  }
});

router.patch('/campaigns/:id', async (req, res) => {
  const id = posInt(req.params.id);
  if (!id) return res.status(400).json({ error: 'Invalid campaign id.' });
  const body = req.body || {};
  const fields: string[] = [];
  const params: any[] = [];
  if (body.status !== undefined) {
    if (!CAMPAIGN_STATUSES.includes(String(body.status))) {
      return res.status(400).json({ error: 'Unknown campaign status.' });
    }
    fields.push('status = ?');
    params.push(String(body.status));
  }
  if (body.startsAt !== undefined) {
    fields.push('starts_at = ?');
    params.push(sgtDateTime(body.startsAt));
  }
  if (body.endsAt !== undefined) {
    fields.push('ends_at = ?');
    params.push(sgtDateTime(body.endsAt));
  }
  if (body.maxRedemptions !== undefined) {
    fields.push('max_redemptions = ?');
    params.push(body.maxRedemptions === null || body.maxRedemptions === ''
      ? null
      : clampInt(body.maxRedemptions, 0, 0, 1000000));
  }
  if (!fields.length) return res.status(400).json({ error: 'Nothing to update.' });
  await exec(`UPDATE campaigns SET ${fields.join(', ')} WHERE id = ?`, [...params, id]);
  const updated = await one<any>(
    `SELECT id, code, name, status,
            DATE_FORMAT(starts_at, '%Y-%m-%d %H:%i') AS starts_at,
            DATE_FORMAT(ends_at, '%Y-%m-%d %H:%i') AS ends_at
       FROM campaigns WHERE id = ?`,
    [id]
  );
  if (!updated) return res.status(404).json({ error: 'Campaign not found.' });
  clearPublicBundleCache();
  return res.json({ data: updated });
});


router.post('/', async (req, res) => {
  const body = req.body || {};
  const name = text(body.name, 120);
  if (!name) return res.status(400).json({ error: 'A bundle needs a name.' });
  const slug = slugify(text(body.slug, 80) || name).slice(0, 80);
  if (!slug) return res.status(400).json({ error: 'Could not derive a slug from that name.' });

  const items = normaliseItems(body.items);
  const suggestions = normaliseSuggestions(body.suggestions);
  const { missing } = await resolveRefs(items, suggestions);
  if (missing.length) {
    return res.status(400).json({ error: `Unknown catalog reference: ${missing.join(', ')}.` });
  }

  const isPromotional = Boolean(body.isPromotional);
  const campaignId = isPromotional ? posInt(body.campaignId) : null;
  if (isPromotional && !campaignId) {
    return res.status(400).json({ error: 'A promotional bundle needs a campaign.' });
  }

  try {
    const bundleId = await tx(async (conn) => {
      const [result] = await conn.query(
        `INSERT INTO bundles
           (slug, name, tagline, description, occasion, hero_image, hero_image_focus,
            card_image, icon, accent_color, discount_pct, min_services, is_promotional,
            campaign_id, status, sort_order)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          slug,
          name,
          text(body.tagline, 180),
          text(body.description, 4000),
          BUNDLE_OCCASIONS.includes(String(body.occasion)) ? String(body.occasion) : 'other',
          text(body.heroImage, 255),
          text(body.heroImageFocus, 20),
          text(body.cardImage, 255),
          text(body.icon, 40),
          text(body.accentColor, 20),
          discountPct(body.discountPct, 15),
          clampInt(body.minServices, 2, 1, 20),
          isPromotional ? 1 : 0,
          campaignId,
          BUNDLE_STATUSES.includes(String(body.status)) ? String(body.status) : 'draft',
          clampInt(body.sortOrder, 0, 0, 9999),
        ]
      );
      const id = Number((result as any).insertId);
      await replaceChildren(conn, id, items, suggestions);
      return id;
    });

    clearPublicBundleCache();
    const all = await loadAdminBundles();
    return res.status(201).json({ data: all.find((b) => b.id === bundleId) || null });
  } catch (err: any) {
    if (err?.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({ error: `A bundle with the slug "${slug}" already exists.` });
    }
    console.error('[POST /api/admin/bundles]', err);
    return res.status(500).json({ error: 'Failed to create the bundle.' });
  }
});

router.put('/:id', async (req, res) => {
  const id = posInt(req.params.id);
  if (!id) return res.status(400).json({ error: 'Invalid bundle id.' });
  const existing = await one<{ id: number }>('SELECT id FROM bundles WHERE id = ?', [id]);
  if (!existing) return res.status(404).json({ error: 'Bundle not found.' });

  const body = req.body || {};
  const name = text(body.name, 120);
  if (!name) return res.status(400).json({ error: 'A bundle needs a name.' });
  const slug = slugify(text(body.slug, 80) || name).slice(0, 80);
  if (!slug) return res.status(400).json({ error: 'Could not derive a slug from that name.' });

  const items = normaliseItems(body.items);
  const suggestions = normaliseSuggestions(body.suggestions);
  const { missing } = await resolveRefs(items, suggestions);
  if (missing.length) {
    return res.status(400).json({ error: `Unknown catalog reference: ${missing.join(', ')}.` });
  }

  const isPromotional = Boolean(body.isPromotional);
  const campaignId = isPromotional ? posInt(body.campaignId) : null;
  if (isPromotional && !campaignId) {
    return res.status(400).json({ error: 'A promotional bundle needs a campaign.' });
  }

  try {
    await tx(async (conn) => {
      await conn.query(
        `UPDATE bundles SET
           slug = ?, name = ?, tagline = ?, description = ?, occasion = ?,
           hero_image = ?, hero_image_focus = ?, card_image = ?, icon = ?, accent_color = ?,
           discount_pct = ?, min_services = ?, is_promotional = ?, campaign_id = ?,
           status = ?, sort_order = ?
         WHERE id = ?`,
        [
          slug,
          name,
          text(body.tagline, 180),
          text(body.description, 4000),
          BUNDLE_OCCASIONS.includes(String(body.occasion)) ? String(body.occasion) : 'other',
          text(body.heroImage, 255),
          text(body.heroImageFocus, 20),
          text(body.cardImage, 255),
          text(body.icon, 40),
          text(body.accentColor, 20),
          discountPct(body.discountPct, 15),
          clampInt(body.minServices, 2, 1, 20),
          isPromotional ? 1 : 0,
          campaignId,
          BUNDLE_STATUSES.includes(String(body.status)) ? String(body.status) : 'draft',
          clampInt(body.sortOrder, 0, 0, 9999),
          id,
        ]
      );
      await replaceChildren(conn, id, items, suggestions);
    });

    clearPublicBundleCache();
    const all = await loadAdminBundles();
    return res.json({ data: all.find((b) => b.id === id) || null });
  } catch (err: any) {
    if (err?.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({ error: `A bundle with the slug "${slug}" already exists.` });
    }
    console.error('[PUT /api/admin/bundles/:id]', err);
    return res.status(500).json({ error: 'Failed to update the bundle.' });
  }
});


/** Quick status / ordering change from the list view. */
router.patch('/:id', async (req, res) => {
  const id = posInt(req.params.id);
  if (!id) return res.status(400).json({ error: 'Invalid bundle id.' });
  const body = req.body || {};
  const fields: string[] = [];
  const params: any[] = [];
  if (body.status !== undefined) {
    if (!BUNDLE_STATUSES.includes(String(body.status))) {
      return res.status(400).json({ error: 'Unknown bundle status.' });
    }
    fields.push('status = ?');
    params.push(String(body.status));
  }
  if (body.sortOrder !== undefined) {
    fields.push('sort_order = ?');
    params.push(clampInt(body.sortOrder, 0, 0, 9999));
  }
  if (body.campaignId !== undefined) {
    fields.push('campaign_id = ?');
    params.push(posInt(body.campaignId));
  }
  if (!fields.length) return res.status(400).json({ error: 'Nothing to update.' });

  const result = await exec(`UPDATE bundles SET ${fields.join(', ')} WHERE id = ?`, [...params, id]);
  if (!result.affectedRows) return res.status(404).json({ error: 'Bundle not found.' });
  clearPublicBundleCache();
  const all = await loadAdminBundles();
  return res.json({ data: all.find((b) => b.id === id) || null });
});

router.delete('/:id', async (req, res) => {
  const id = posInt(req.params.id);
  if (!id) return res.status(400).json({ error: 'Invalid bundle id.' });
  // Items and suggestions cascade. Past bookings keep their own bundle_slug /
  // campaign_code copies, so deleting a retired bundle is safe.
  const result = await exec('DELETE FROM bundles WHERE id = ?', [id]);
  if (!result.affectedRows) return res.status(404).json({ error: 'Bundle not found.' });
  clearPublicBundleCache();
  return res.json({ message: 'Bundle deleted.' });
});

export default router;
