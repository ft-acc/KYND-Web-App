// services routes for the catalog router.
import { Router } from 'express';
import pool from '../../core/db';
import { envInt } from '../../core/config';
import { ttlCache, type TtlCache } from '../../core/cache';
import { roundMoney, safeJson } from '../../core/values';
import {
  publicCatalogAddonDto,
  publicCatalogServiceDto,
  publicQuoteDto,
} from '../../lib/publicCatalog';
import { markupPct, workerCount, rateType, isAdminRequest, sellPrice, computeBaseCost } from './shared';

// The storefront reads /catalog/services on almost every page (nav, listing,
// service detail) and the payload is identical for anonymous callers, so the
// public rows are memoised for a few seconds. Built lazily because no module may
// read process.env at import time — server.ts loads .env after this graph runs.
let publicServicesCache: TtlCache<any[]> | null = null;

function catalogCacheSeconds(): number {
  return envInt('CATALOG_CACHE_SECONDS', 30, 0, 600);
}

function getPublicServicesCache(): TtlCache<any[]> {
  if (!publicServicesCache) {
    publicServicesCache = ttlCache<any[]>(catalogCacheSeconds() * 1000);
  }
  return publicServicesCache;
}

export function register(router: Router) {
  router.get('/services', async (req, res) => {
    try {
      const includeInternalPricing = await isAdminRequest(req);
      const filters: string[] = [];
      const params: any[] = [];
      if (req.query.category_id) {
        filters.push('s.category_id = ?');
        params.push(Number(req.query.category_id));
      }
      if (req.query.subcategory_id) {
        filters.push('s.subcategory_id = ?');
        params.push(Number(req.query.subcategory_id));
      }

      // Admin responses carry partner cost and markup, so they are neither
      // cached nor marked publicly cacheable.
      const cacheKey = `${req.query.category_id || ''}|${req.query.subcategory_id || ''}`;
      const cache = getPublicServicesCache();
      const ttlSeconds = catalogCacheSeconds();
      const cacheControl = ttlSeconds > 0
        ? `public, max-age=${ttlSeconds}, stale-while-revalidate=60`
        : 'no-store';
      if (!includeInternalPricing) {
        const hit = cache.get(cacheKey);
        if (hit) {
          res.setHeader('Cache-Control', cacheControl);
          return res.status(200).json({ data: hit });
        }
      }

      // Keep pricing inputs available for admin responses; public DTOs only
      // expose the computed customer price.
      const [rows] = await pool.query(
        `SELECT s.id, s.name, s.description, s.image, s.duration, s.worker_count, s.rate_type, s.status,
              s.is_picker_option, s.default_partner_cost, s.markup_pct_override,
              c.id as category_id, c.name as category, c.image as category_image,
              sc.id as subcategory_id, sc.name as subcategory, sc.is_addon as subcategory_is_addon,
              sc.image as subcategory_image, sc.hero_image as subcategory_hero_image,
              sc.hero_image_focus as subcategory_hero_image_focus, sc.home_sizes as subcategory_home_sizes,
              sc.booking_behavior as subcategory_booking_behavior,
              sc.office_pricing as subcategory_office_pricing,
              pr.strategy as pricing_strategy, pr.params as pricing_params
       FROM catalog_services s
       JOIN catalog_categories c ON s.category_id = c.id
       LEFT JOIN catalog_subcategories sc ON s.subcategory_id = sc.id
       LEFT JOIN service_pricing_rules pr
         ON pr.id = (SELECT MIN(id) FROM service_pricing_rules WHERE service_id = s.id)
       ${filters.length ? `WHERE ${filters.join(' AND ')}` : ''}
       ORDER BY s.name`,
        params
      );
      const data = (rows as any[]).map((s) => {
        const service = {
          ...s,
          pricing_params: safeJson(s.pricing_params, {}),
          subcategory_is_addon: Boolean(s.subcategory_is_addon),
          subcategory_home_sizes: safeJson(s.subcategory_home_sizes, null),
          subcategory_office_pricing: safeJson(s.subcategory_office_pricing, null),
          is_picker_option: Boolean(s.is_picker_option),
        };
        return includeInternalPricing
          ? service
          : publicCatalogServiceDto(service, sellPrice(service));
      });
      if (!includeInternalPricing) cache.set(cacheKey, data);
      res.setHeader('Cache-Control', includeInternalPricing ? 'private, no-store' : cacheControl);
      return res.status(200).json({ data });
    } catch (err) {
      console.error('[GET /api/catalog/services]', err);
      return res.status(500).json({ error: 'Failed to fetch services.' });
    }
  });

  router.get('/services/:id', async (req, res) => {
    try {
      const includeInternalPricing = await isAdminRequest(req);
      const [serviceRows] = await pool.query(
        `SELECT s.*, c.name as category, c.variant_schema, sc.name as subcategory,
              sc.booking_behavior as subcategory_booking_behavior,
              sc.office_pricing as subcategory_office_pricing,
              sc.hero_image as subcategory_hero_image,
              sc.hero_image_focus as subcategory_hero_image_focus
       FROM catalog_services s
       JOIN catalog_categories c ON s.category_id = c.id
       LEFT JOIN catalog_subcategories sc ON s.subcategory_id = sc.id
       WHERE s.id = ?`,
        [req.params.id]
      );
      const services = serviceRows as any[];
      if (!services.length) {
        return res.status(404).json({ error: 'Service not found.' });
      }

      const serviceId = req.params.id;
      const [modeRows] = await pool.query('SELECT * FROM service_booking_modes WHERE service_id = ?', [serviceId]);
      const [pricingRows] = await pool.query('SELECT * FROM service_pricing_rules WHERE service_id = ?', [serviceId]);
      const [addonRows] = await pool.query(
        `SELECT a.id, a.name, a.customer_price, a.partner_cost FROM addons a
       JOIN service_addons sa ON a.id = sa.addon_id
       WHERE sa.service_id = ? OR sa.category_id = (SELECT category_id FROM catalog_services WHERE id = ?)`,
        [serviceId, serviceId]
      );
      const [variantRows] = await pool.query('SELECT * FROM service_variant_attributes WHERE service_id = ?', [serviceId]);

      const service = {
        ...services[0],
        variant_schema: safeJson(services[0].variant_schema, []),
        subcategory_office_pricing: safeJson(services[0].subcategory_office_pricing, null),
        is_picker_option: Boolean(services[0].is_picker_option),
      };
      const parsedPricing = (pricingRows as any[]).map((r) => ({ ...r, params: safeJson(r.params, {}) }));
      const parsedModes = (modeRows as any[]).map((m) => ({ ...m, blackout_dates: safeJson(m.blackout_dates, []) }));

      if (!includeInternalPricing) {
        const primaryRule = parsedPricing[0];
        const customerPrice = sellPrice({
          ...service,
          pricing_strategy: primaryRule?.strategy,
          pricing_params: primaryRule?.params,
        });
        return res.status(200).json({
          data: {
            ...publicCatalogServiceDto(
              {
                ...service,
                category_id: service.category_id,
                category: service.category,
                subcategory: service.subcategory,
                subcategory_booking_behavior: service.subcategory_booking_behavior,
              },
              customerPrice
            ),
            variant_schema: service.variant_schema,
            booking_modes: parsedModes,
            addons: (addonRows as any[]).map(publicCatalogAddonDto),
            variants: variantRows,
          },
        });
      }

      return res.status(200).json({
        data: {
          ...service,
          booking_modes: parsedModes,
          pricing_rules: parsedPricing,
          addons: addonRows,
          variants: variantRows,
        },
      });
    } catch (err) {
      console.error('[GET /api/catalog/services/:id]', err);
      return res.status(500).json({ error: 'Failed to fetch service.' });
    }
  });

  router.post('/services', async (req, res) => {
    const {
      name,
      category_id,
      subcategory_id,
      description,
      image,
      duration,
      worker_count,
      rate_type,
      status,
      is_picker_option,
      default_partner_cost,
      markup_pct_override,
      pricing_rules = [],
      booking_modes = [],
      variants = [],
    } = req.body;

    if (!name || !category_id) {
      return res.status(400).json({ error: 'name and category_id are required.' });
    }

    const connection = await pool.getConnection();
    await connection.beginTransaction();

    try {
      const [insertResult] = await connection.query(
        `INSERT INTO catalog_services (category_id, subcategory_id, name, description, image, duration, worker_count, rate_type, status, is_picker_option, default_partner_cost, markup_pct_override)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          category_id,
          subcategory_id ?? null,
          name,
          description || null,
          image || null,
          duration || null,
          workerCount(worker_count),
          rateType(rate_type),
          status || 'pending_rates',
          is_picker_option ? 1 : 0,
          default_partner_cost ?? null,
          markup_pct_override ?? null,
        ]
      );

      const serviceId = Number((insertResult as any).insertId);

      for (const rule of pricing_rules) {
        await connection.query(
          `INSERT INTO service_pricing_rules (service_id, strategy, params) VALUES (?, ?, ?)`,
          [serviceId, rule.strategy, JSON.stringify(rule.params || {})]
        );
      }

      for (const mode of booking_modes) {
        await connection.query(
          `INSERT INTO service_booking_modes (service_id, mode, min_lead_time_hours, blackout_dates, recurrence_frequency, recurrence_discount_pct)
         VALUES (?, ?, ?, ?, ?, ?)`,
          [
            serviceId,
            mode.mode,
            mode.min_lead_time_hours ?? null,
            JSON.stringify(mode.blackout_dates || []),
            mode.recurrence_frequency ?? null,
            mode.recurrence_discount_pct ?? null,
          ]
        );
      }

      for (const v of variants) {
        await connection.query(
          `INSERT INTO service_variant_attributes (service_id, attribute_key, attribute_value)
         VALUES (?, ?, ?)`,
          [serviceId, v.attribute_key, v.attribute_value ?? null]
        );
      }

      await connection.commit();
      return res.status(201).json({ id: serviceId });
    } catch (err) {
      await connection.rollback();
      console.error('[POST /api/catalog/services]', err);
      return res.status(500).json({ error: 'Failed to create service.' });
    } finally {
      connection.release();
    }
  });

  router.put('/services/:id', async (req, res) => {
    const serviceId = req.params.id;
    const {
      name,
      category_id,
      subcategory_id,
      description,
      image,
      duration,
      worker_count,
      rate_type,
      status,
      is_picker_option,
      default_partner_cost,
      markup_pct_override,
      pricing_rules = [],
      booking_modes = [],
      variants = [],
    } = req.body;

    if (!name || !category_id) {
      return res.status(400).json({ error: 'name and category_id are required.' });
    }

    const connection = await pool.getConnection();
    await connection.beginTransaction();

    try {
      const [updateResult] = await connection.query(
        `UPDATE catalog_services
       SET category_id = ?, subcategory_id = ?, name = ?, description = ?, image = ?, duration = ?, worker_count = ?, rate_type = ?, status = ?, is_picker_option = ?, default_partner_cost = ?, markup_pct_override = ?
       WHERE id = ?`,
        [
          category_id,
          subcategory_id ?? null,
          name,
          description || null,
          image || null,
          duration || null,
          workerCount(worker_count),
          rateType(rate_type),
          status || 'pending_rates',
          is_picker_option ? 1 : 0,
          default_partner_cost ?? null,
          markup_pct_override ?? null,
          serviceId,
        ]
      );

      if ((updateResult as any).affectedRows === 0) {
        await connection.rollback();
        connection.release();
        return res.status(404).json({ error: 'Service not found.' });
      }

      await connection.query('DELETE FROM service_pricing_rules WHERE service_id = ?', [serviceId]);
      for (const rule of pricing_rules) {
        await connection.query(
          `INSERT INTO service_pricing_rules (service_id, strategy, params) VALUES (?, ?, ?)`,
          [serviceId, rule.strategy, JSON.stringify(rule.params || {})]
        );
      }

      await connection.query('DELETE FROM service_booking_modes WHERE service_id = ?', [serviceId]);
      for (const mode of booking_modes) {
        await connection.query(
          `INSERT INTO service_booking_modes (service_id, mode, min_lead_time_hours, blackout_dates, recurrence_frequency, recurrence_discount_pct)
         VALUES (?, ?, ?, ?, ?, ?)`,
          [
            serviceId,
            mode.mode,
            mode.min_lead_time_hours ?? null,
            JSON.stringify(mode.blackout_dates || []),
            mode.recurrence_frequency ?? null,
            mode.recurrence_discount_pct ?? null,
          ]
        );
      }

      await connection.query('DELETE FROM service_variant_attributes WHERE service_id = ?', [serviceId]);
      for (const v of variants) {
        await connection.query(
          `INSERT INTO service_variant_attributes (service_id, attribute_key, attribute_value)
         VALUES (?, ?, ?)`,
          [serviceId, v.attribute_key, v.attribute_value ?? null]
        );
      }

      await connection.commit();
      return res.status(200).json({ message: 'Service updated successfully.' });
    } catch (err) {
      await connection.rollback();
      console.error('[PUT /api/catalog/services/:id]', err);
      return res.status(500).json({ error: 'Failed to update service.' });
    } finally {
      connection.release();
    }
  });

  router.delete('/services/:id', async (req, res) => {
    try {
      const [result] = await pool.query('DELETE FROM catalog_services WHERE id = ?', [req.params.id]);

      if ((result as any).affectedRows === 0) {
        return res.status(404).json({ error: 'Service not found.' });
      }

      return res.status(200).json({ message: 'Service deleted successfully.' });
    } catch (err) {
      console.error('[DELETE /api/catalog/services/:id]', err);
      return res.status(500).json({ error: 'Failed to delete service.' });
    }
  });

  // Two things can be offered as an add-on, so both are merged here: a row in
  // `addons` linked through `service_addons`, and a catalog service that lives in
  // one of the category's add-on subcategories (ceiling fan, oven, grilles, ...).
  // `key` disambiguates the two id spaces for the client.
  router.get('/services/:id/addons', async (req, res) => {
    try {
      const serviceId = req.params.id;
      const [linkedRows] = await pool.query(
        `SELECT a.id, a.name, a.customer_price
       FROM addons a
       JOIN service_addons sa ON a.id = sa.addon_id
       WHERE sa.service_id = ?
          OR sa.category_id = (SELECT category_id FROM catalog_services WHERE id = ?)
       ORDER BY a.name`,
        [serviceId, serviceId]
      );

      const [catalogRows] = await pool.query(
        `SELECT s.id, s.name, s.duration, s.worker_count, s.rate_type,
              s.default_partner_cost, s.markup_pct_override,
              pr.strategy as pricing_strategy, pr.params as pricing_params
       FROM catalog_services s
       JOIN catalog_subcategories sc ON s.subcategory_id = sc.id
       LEFT JOIN service_pricing_rules pr
         ON pr.id = (SELECT MIN(id) FROM service_pricing_rules WHERE service_id = s.id)
       WHERE sc.is_addon = 1
         AND s.status = 'live'
         AND s.id <> ?
         AND s.category_id = (SELECT category_id FROM catalog_services WHERE id = ?)
       ORDER BY s.name`,
        [serviceId, serviceId]
      );

      const data = [
        ...(linkedRows as any[]).map((a) => publicCatalogAddonDto({
          key: `addon:${a.id}`,
          source: 'addon',
          id: a.id,
          name: a.name,
          customer_price: a.customer_price,
          duration: null,
          worker_count: null,
          rate_type: null,
        })),
        ...(catalogRows as any[])
          .map((s) => publicCatalogAddonDto({
            key: `service:${s.id}`,
            source: 'service',
            id: s.id,
            name: s.name,
            customer_price: sellPrice({ ...s, pricing_params: safeJson(s.pricing_params, {}) }),
            duration: s.duration,
            worker_count: s.worker_count,
            rate_type: s.rate_type,
          }))
          // A quote-on-request item cannot be ticked on a fixed-price booking.
          .filter((s) => s.customer_price !== null),
      ];

      return res.status(200).json({ data });
    } catch (err) {
      console.error('[GET /api/catalog/services/:id/addons]', err);
      return res.status(500).json({ error: 'Failed to fetch add-ons.' });
    }
  });

  router.get('/services/:id/quote', async (req, res) => {
    try {
      const serviceId = req.params.id;
      const duration = Math.max(0, Number(req.query.duration_hours || 1));
      const partySize = Math.max(1, Number(req.query.party_size || 1));
      const startTime = String(req.query.start_time || '08:00');
      const addonIdsParam = req.query.addon_ids
        ? String(req.query.addon_ids)
            .split(',')
            .map((s) => Number(s.trim()))
            .filter((n) => !Number.isNaN(n))
        : [];

      const [serviceRows] = await pool.query(
        `SELECT s.*, c.name as category, c.variant_schema
       FROM catalog_services s
       JOIN catalog_categories c ON s.category_id = c.id
       WHERE s.id = ?`,
        [serviceId]
      );
      const services = serviceRows as any[];
      if (!services.length) {
        return res.status(404).json({ error: 'Service not found.' });
      }
      const service = services[0];

      const [ruleRows] = await pool.query(
        'SELECT * FROM service_pricing_rules WHERE service_id = ? ORDER BY id LIMIT 1',
        [serviceId]
      );
      const rules = ruleRows as any[];
      if (!rules.length) {
        return res.status(400).json({ error: 'No pricing rule configured for this service.' });
      }
      const rule = { ...rules[0], params: safeJson(rules[0].params, {}) };

      const { cost: ruleCost } = computeBaseCost(rule, duration, partySize, startTime);

      if (rule.strategy === 'custom_quote' || (rule.strategy !== 'flat' && ruleCost === null)) {
        return res.status(200).json(publicQuoteDto({ serviceId, customerPrice: null }));
      }

      const markup = markupPct(service.markup_pct_override);
      const baseSell = rule.strategy === 'flat'
        ? roundMoney(Number(rule.params?.amount))
        : Math.round(Number(ruleCost) * (1 + markup));
      if (!Number.isFinite(baseSell) || baseSell <= 0) {
        return res.status(400).json({ error: 'No valid customer price configured for this service.' });
      }

      let addonSell = 0;
      const addonItems: Array<{ id: number; name: string; customerPrice: number }> = [];

      if (addonIdsParam.length > 0) {
        const placeholders = addonIdsParam.map(() => '?').join(',');
        const [addonRows] = await pool.query(
          `SELECT a.* FROM addons a
         WHERE a.id IN (${placeholders})
           AND a.id IN (
             SELECT addon_id FROM service_addons
             WHERE (service_id = ? OR category_id = ?)
           )`,
          [...addonIdsParam, serviceId, service.category_id]
        );

        for (const a of addonRows as any[]) {
          const partnerCost = Number(a.partner_cost ?? 0);
          const sell = Number(a.customer_price ?? roundMoney(partnerCost * (1 + markup)));
          addonSell += sell;
          addonItems.push({ id: a.id, name: a.name, customerPrice: sell });
        }
      }

      const totalSell = Math.round(baseSell + addonSell);

      return res.status(200).json(publicQuoteDto({
        serviceId,
        customerPrice: totalSell,
        duration,
        partySize,
        startTime,
        addons: addonItems,
      }));
    } catch (err) {
      console.error('[GET /api/catalog/services/:id/quote]', err);
      return res.status(500).json({ error: 'Failed to calculate quote.' });
    }
  });
}
