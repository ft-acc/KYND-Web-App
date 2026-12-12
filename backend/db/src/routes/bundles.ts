import { Router } from 'express';
import pool from '../core/db';
import { envInt } from '../core/config';
import { cached, ttlCache, type TtlCache } from '../core/cache';
import { roundMoney } from '../core/values';
import { priceOrder, PricingError } from '../lib/pricing';

// Public occasion bundles: the storefront's solution-first entry point.
//
// Everything here is read-only catalogue data plus a preview price. The
// preview is computed by `priceOrder()`, so a client can never hand us money
// figures — the same function prices the real booking later.
const router = Router();

export type PublicBundleItem = {
  id: number;
  catalogId: number | null;
  subcategoryId: number | null;
  label: string;
  note: string | null;
  isRequired: boolean;
  isOptional: boolean;
  defaultQty: number;
  maxQty: number;
  name: string | null;
  img: string | null;
  duration: string | null;
  unitPrice: number | null;
  quoteOnly: boolean;
  options: Array<{
    catalogId: number;
    name: string;
    img: string | null;
    duration: string | null;
    unitPrice: number | null;
  }>;
};

export type PublicBundleSuggestion = {
  id: number;
  addonId: number | null;
  catalogId: number | null;
  label: string;
  note: string | null;
  price: number | null;
  discountPct: number | null;
};

export type PublicBundle = {
  id: number;
  slug: string;
  name: string;
  tagline: string | null;
  description: string | null;
  occasion: string;
  heroImage: string | null;
  heroImageFocus: string | null;
  cardImage: string | null;
  icon: string | null;
  accentColor: string | null;
  discountPct: number;
  minServices: number;
  isPromotional: boolean;
  campaign: {
    code: string;
    name: string;
    startsAt: string | null;
    endsAt: string | null;
    status: string;
  } | null;
  items: PublicBundleItem[];
  suggestions: PublicBundleSuggestion[];
  requiredCount: number;
  requiredTotal: number;
  fromPrice: number | null;
};

type BundleCache = TtlCache<PublicBundle>;

// TTL is re-read on every call (config must not be pinned at import time) and a
// changed CATALOG_CACHE_SECONDS rebuilds the store instead of keeping stale
// entries, exactly like `src/lib/providerSkills.ts`.
let cache: BundleCache | null = null;
let cacheTtl = -1;
function bundleCache(): BundleCache {
  const ttl = envInt('CATALOG_CACHE_SECONDS', 30, 0, 600);
  if (!cache || ttl !== cacheTtl) {
    cache = ttlCache<PublicBundle>(ttl * 1000, 128);
    cacheTtl = ttl;
  }
  return cache;
}

function cacheHeader(res: any): void {
  const ttl = envInt('CATALOG_CACHE_SECONDS', 30, 0, 600);
  res.set(
    'Cache-Control',
    ttl > 0 ? `public, max-age=${ttl}, stale-while-revalidate=60` : 'public, max-age=0'
  );
}

/**
 * Unit customer price for one catalog service, resolved through the same
 * pricing rules checkout uses. `null` means "no online price" (custom quote,
 * unpublished variant or a missing rule) — the card then offers a quote
 * instead of a number.
 */
async function unitPriceFor(catalogId: number): Promise<number | null> {
  try {
    const priced = await priceOrder({ items: [{ catalogId, qty: 1 }] });
    const line = priced.items[0];
    if (!line || !Number.isFinite(line.priceFrom) || line.priceFrom <= 0) return null;
    return roundMoney(line.priceFrom);
  } catch {
    return null;
  }
}

function normaliseQty(value: unknown, fallback: number, max: number): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(1, Math.min(Math.max(1, max), Math.round(n)));
}

async function loadBundle(slug: string): Promise<PublicBundle | null> {
  const [bundleRows] = await pool.query(
    `SELECT b.id, b.slug, b.name, b.tagline, b.description, b.occasion,
            b.hero_image, b.hero_image_focus, b.card_image, b.icon, b.accent_color,
            b.discount_pct, b.min_services, b.is_promotional,
            c.code AS campaign_code, c.name AS campaign_name, c.status AS campaign_status,
            DATE_FORMAT(c.starts_at, '%Y-%m-%d %H:%i:%s') AS campaign_starts_at,
            DATE_FORMAT(c.ends_at, '%Y-%m-%d %H:%i:%s') AS campaign_ends_at
       FROM bundles b
       LEFT JOIN campaigns c ON c.id = b.campaign_id
      WHERE b.status = 'live' AND b.slug = ?
      LIMIT 1`,
    [slug]
  );
  const bundle = (bundleRows as any[])[0];
  if (!bundle) return null;

  const [itemRows] = await pool.query(
    `SELECT bi.id, bi.catalog_service_id, bi.subcategory_id, bi.label, bi.note,
            bi.is_required, bi.is_optional, bi.default_qty, bi.max_qty, bi.sort_order,
            s.name AS service_name, s.image AS service_image, s.duration AS service_duration
       FROM bundle_items bi
       LEFT JOIN catalog_services s ON s.id = bi.catalog_service_id
      WHERE bi.bundle_id = ?
      ORDER BY bi.sort_order, bi.id`,
    [bundle.id]
  );
  const rawItems = itemRows as any[];

  // Slots that only name a subcategory let the customer pick a variant on the
  // page, so ship the live variants (and their prices) with the bundle.
  const subcategoryIds = [...new Set(
    rawItems.map((r) => Number(r.subcategory_id)).filter((n) => Number.isFinite(n) && n > 0)
  )];
  const optionsBySubcategory = new Map<number, PublicBundleItem['options']>();
  if (subcategoryIds.length) {
    const [optionRows] = await pool.query(
      `SELECT id, subcategory_id, name, image, duration
         FROM catalog_services
        WHERE status = 'live'
          AND subcategory_id IN (${subcategoryIds.map(() => '?').join(',')})
        ORDER BY name`,
      subcategoryIds
    );
    for (const row of optionRows as any[]) {
      const key = Number(row.subcategory_id);
      const list = optionsBySubcategory.get(key) || [];
      list.push({
        catalogId: Number(row.id),
        name: String(row.name),
        img: row.image || null,
        duration: row.duration || null,
        unitPrice: null,
      });
      optionsBySubcategory.set(key, list);
    }
  }

  // One price lookup per distinct catalog service; bundles repeat variants.
  const priceCache = new Map<number, number | null>();
  const priceFor = async (id: number): Promise<number | null> => {
    if (!priceCache.has(id)) priceCache.set(id, await unitPriceFor(id));
    return priceCache.get(id) ?? null;
  };

  const items: PublicBundleItem[] = [];
  for (const row of rawItems) {
    const catalogId = Number(row.catalog_service_id) || null;
    const subcategoryId = Number(row.subcategory_id) || null;
    const maxQty = normaliseQty(row.max_qty, 1, 20);
    let unitPrice: number | null = null;
    let name: string | null = row.service_name || null;
    let img: string | null = row.service_image || null;
    let duration: string | null = row.service_duration || null;
    const options = subcategoryId ? optionsBySubcategory.get(subcategoryId) || [] : [];

    if (catalogId) {
      unitPrice = await priceFor(catalogId);
    } else if (options.length) {
      for (const option of options) option.unitPrice = await priceFor(option.catalogId);
      const cheapest = options
        .filter((o) => o.unitPrice !== null)
        .sort((a, b) => (a.unitPrice as number) - (b.unitPrice as number))[0];
      if (cheapest) {
        unitPrice = cheapest.unitPrice;
        name = cheapest.name;
        img = cheapest.img;
        duration = cheapest.duration;
      }
    }

    items.push({
      id: Number(row.id),
      catalogId,
      subcategoryId,
      label: row.label || name || 'Service',
      note: row.note || null,
      isRequired: Boolean(Number(row.is_required)),
      isOptional: row.is_optional === null ? true : Boolean(Number(row.is_optional)),
      defaultQty: normaliseQty(row.default_qty, 1, maxQty),
      maxQty,
      name,
      img,
      duration,
      unitPrice,
      quoteOnly: unitPrice === null,
      options,
    });
  }

  const [suggestionRows] = await pool.query(
    `SELECT bs.id, bs.addon_id, bs.catalog_service_id, bs.label, bs.note, bs.discount_pct,
            a.customer_price AS addon_price,
            s.name AS service_name
       FROM bundle_suggestions bs
       LEFT JOIN addons a ON a.id = bs.addon_id
       LEFT JOIN catalog_services s ON s.id = bs.catalog_service_id
      WHERE bs.bundle_id = ?
      ORDER BY bs.sort_order, bs.id`,
    [bundle.id]
  );
  const suggestions: PublicBundleSuggestion[] = [];
  for (const row of suggestionRows as any[]) {
    const discountPct = row.discount_pct === null ? null : Number(row.discount_pct);
    let price: number | null = null;
    if (row.addon_id && row.addon_price !== null) {
      price = roundMoney(Number(row.addon_price));
    } else if (row.catalog_service_id) {
      price = await priceFor(Number(row.catalog_service_id));
    }
    if (price !== null && Number.isFinite(discountPct) && (discountPct as number) > 0) {
      price = roundMoney(price * (1 - Math.min(100, discountPct as number) / 100));
    }
    suggestions.push({
      id: Number(row.id),
      addonId: Number(row.addon_id) || null,
      catalogId: Number(row.catalog_service_id) || null,
      label: row.label || row.service_name || 'Add-on',
      note: row.note || null,
      price,
      discountPct: Number.isFinite(discountPct) ? discountPct : null,
    });
  }

  const discountPct = Number(bundle.discount_pct);
  const safeDiscount = Number.isFinite(discountPct) ? Math.max(0, Math.min(50, discountPct)) : 0;
  const requiredItems = items.filter((i) => i.isRequired);
  const pricedRequired = requiredItems.filter((i) => i.unitPrice !== null);
  const requiredTotal = roundMoney(
    pricedRequired.reduce((sum, i) => sum + (i.unitPrice as number) * i.defaultQty, 0)
  );
  const minServices = Math.max(1, Number(bundle.min_services) || 1);
  const discountApplies = pricedRequired.length >= minServices && requiredTotal > 0;
  const fromPrice = requiredTotal > 0
    ? roundMoney(requiredTotal * (1 - (discountApplies ? safeDiscount : 0) / 100))
    : null;

  const campaignCode = bundle.campaign_code ? String(bundle.campaign_code) : null;

  return {
    id: Number(bundle.id),
    slug: String(bundle.slug),
    name: String(bundle.name),
    tagline: bundle.tagline || null,
    description: bundle.description || null,
    occasion: String(bundle.occasion || 'other'),
    heroImage: bundle.hero_image || null,
    heroImageFocus: bundle.hero_image_focus || null,
    cardImage: bundle.card_image || null,
    icon: bundle.icon || null,
    accentColor: bundle.accent_color || null,
    discountPct: safeDiscount,
    minServices,
    isPromotional: Boolean(Number(bundle.is_promotional)),
    campaign: campaignCode
      ? {
          code: campaignCode,
          name: String(bundle.campaign_name || campaignCode),
          startsAt: bundle.campaign_starts_at || null,
          endsAt: bundle.campaign_ends_at || null,
          status: String(bundle.campaign_status || 'draft'),
        }
      : null,
    items,
    suggestions,
    requiredCount: pricedRequired.length,
    requiredTotal,
    fromPrice,
  };
}

async function listBundles(): Promise<PublicBundle[]> {
  const [rows] = await pool.query(
    `SELECT slug FROM bundles WHERE status = 'live' ORDER BY sort_order, id`
  );
  const bundles: PublicBundle[] = [];
  for (const row of rows as any[]) {
    const bundle = await loadBundle(String(row.slug));
    if (bundle) bundles.push(bundle);
  }
  return bundles;
}

// A missing slug is never cached, so a bundle published a moment ago shows up
// on the next request instead of after the TTL.
async function getBundle(slug: string): Promise<PublicBundle | null> {
  const store = bundleCache();
  const hit = store.get(`slug:${slug}`);
  if (hit) return hit;
  const bundle = await loadBundle(slug);
  if (bundle) store.set(`slug:${slug}`, bundle);
  return bundle;
}

let listStore: TtlCache<PublicBundle[]> | null = null;
let listTtl = -1;
function bundleListCache(): TtlCache<PublicBundle[]> {
  const ttl = envInt('CATALOG_CACHE_SECONDS', 30, 0, 600);
  if (!listStore || ttl !== listTtl) {
    listStore = ttlCache<PublicBundle[]>(ttl * 1000, 4);
    listTtl = ttl;
  }
  return listStore;
}

// Superadmin edits (routes/admin-bundles.ts) call this so a new or changed
// bundle is visible on the next request instead of after the cache TTL.
export function clearPublicBundleCache(): void {
  cache = null;
  listStore = null;
}

// Listing cards only need a slice of the full payload.
router.get('/', async (_req, res) => {
  const bundles = await cached(bundleListCache(), 'all', listBundles);
  cacheHeader(res);
  res.json(
    bundles.map((b) => ({
      id: b.id,
      slug: b.slug,
      name: b.name,
      tagline: b.tagline,
      occasion: b.occasion,
      cardImage: b.cardImage,
      heroImage: b.heroImage,
      icon: b.icon,
      accentColor: b.accentColor,
      discountPct: b.discountPct,
      minServices: b.minServices,
      isPromotional: b.isPromotional,
      campaign: b.campaign,
      itemCount: b.items.length,
      requiredCount: b.requiredCount,
      fromPrice: b.fromPrice,
    }))
  );
});

router.get('/:slug', async (req, res) => {
  const slug = String(req.params.slug || '').trim().toLowerCase().slice(0, 80);
  const bundle = await getBundle(slug);
  if (!bundle) return res.status(404).json({ error: 'Bundle not found.' });
  cacheHeader(res);
  res.json(bundle);
});

/**
 * Live preview of the running total while the customer ticks services. Only
 * ids that belong to this bundle are accepted, and the figures always come from
 * `priceOrder()` so the page can never show a price checkout will not honour.
 */
router.post('/:slug/price', async (req, res) => {
  const slug = String(req.params.slug || '').trim().toLowerCase().slice(0, 80);
  const bundle = await getBundle(slug);
  if (!bundle) return res.status(404).json({ error: 'Bundle not found.' });

  const allowedCatalogIds = new Set<number>();
  for (const item of bundle.items) {
    if (item.catalogId) allowedCatalogIds.add(item.catalogId);
    for (const option of item.options) allowedCatalogIds.add(option.catalogId);
  }
  for (const suggestion of bundle.suggestions) {
    if (suggestion.catalogId) allowedCatalogIds.add(suggestion.catalogId);
  }
  const allowedAddonIds = new Set<number>(
    bundle.suggestions
      .map((s) => Number(s.addonId))
      .filter((id) => Number.isFinite(id) && id > 0)
  );

  const body = req.body || {};
  const rawItems = Array.isArray(body.items) ? body.items : [];
  const items = rawItems
    .map((raw: any) => ({
      catalogId: Number(raw?.catalogId ?? raw?.id),
      qty: normaliseQty(raw?.qty, 1, 20),
    }))
    .filter((i: { catalogId: number }) => Number.isFinite(i.catalogId) && i.catalogId > 0);
  if (!items.length) {
    return res.status(400).json({ error: 'Select at least one service.' });
  }
  if (items.some((i: { catalogId: number }) => !allowedCatalogIds.has(i.catalogId))) {
    return res.status(400).json({ error: 'That service is not part of this bundle.' });
  }

  const rawAddOns = Array.isArray(body.addOns) ? body.addOns : [];
  const addOns = rawAddOns
    .map((raw: any) => ({
      id: Number(raw?.id),
      source: raw?.source === 'service' ? 'service' : 'addon',
    }))
    .filter((a: { id: number; source: string }) =>
      Number.isFinite(a.id) && a.id > 0 &&
      (a.source === 'service' ? allowedCatalogIds.has(a.id) : allowedAddonIds.has(a.id))
    );

  try {
    const priced = await priceOrder({
      items,
      addOns,
      bundleSlug: bundle.slug,
      campaignCode: typeof body.campaignCode === 'string' ? body.campaignCode : null,
      scheduledAt: typeof body.scheduledAt === 'string' ? body.scheduledAt : null,
    });
    res.set('Cache-Control', 'private, no-store');
    res.json({
      ...priced,
      bundle: {
        slug: bundle.slug,
        name: bundle.name,
        discountPct: bundle.discountPct,
        minServices: bundle.minServices,
      },
    });
  } catch (err) {
    if (err instanceof PricingError) {
      return res.status(err.status || 400).json({ error: err.message });
    }
    throw err;
  }
});

export default router;
