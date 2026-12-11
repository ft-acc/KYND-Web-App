// services routes for the vendor router.
import { Router } from 'express';
import type { PoolConnection } from 'mysql2/promise';
import pool from '../../core/db';
import { canManageVendorTeam } from '../../core/session';
import { requireVendorSession, SERVICE_UNITS, WEEKDAYS, DEFAULT_HOURS, parseHours, hoursSummary } from './shared';

export function register(router: Router) {
  // Vendor's own category pricing — draft/under_review/live/rejected. Listed on
  // the customer storefront (GET /api/vendor-services/live) only once a
  // superadmin approves it; see routes/vendor-services.ts for that side.
  router.get('/services', async (req, res) => {
    try {
      const session = await requireVendorSession(req, res);
      if (!session) return;

      const [rows]: any = await pool.query(
        `SELECT id, category, unit, price, status, review_note, reviewed_at, created_at, updated_at
         FROM vendor_service_prices
        WHERE vendor_id = ?
        ORDER BY created_at DESC`,
        [session.vendorId]
      );
      return res.json({ services: rows });
    } catch (error) {
      console.error('[GET /api/vendor/services]', error);
      return res.status(500).json({ error: 'Failed to load your services.' });
    }
  });

  router.post('/services', async (req, res) => {
    try {
      const session = await requireVendorSession(req, res);
      if (!session) return;
      if (!canManageVendorTeam(session.role)) {
        return res.status(403).json({ error: 'Only owners and managers can manage pricing.' });
      }

      const { category, unit, price } = req.body || {};
      const priceNum = Number(price);
      if (!category || typeof category !== 'string' || !SERVICE_UNITS.includes(unit) || !Number.isFinite(priceNum) || priceNum <= 0) {
        return res.status(400).json({ error: 'A category, a valid unit and a price above 0 are required.' });
      }

      const [result]: any = await pool.query(
        `INSERT INTO vendor_service_prices (vendor_id, category, unit, price, status)
       VALUES (?, ?, ?, ?, 'draft')`,
        [session.vendorId, category.trim().slice(0, 100), unit, priceNum]
      );
      return res.status(201).json({ success: true, id: result.insertId });
    } catch (error) {
      console.error('[POST /api/vendor/services]', error);
      return res.status(500).json({ error: 'Failed to add service.' });
    }
  });

  // Edit a listing — only while it hasn't been submitted (draft) or was sent
  // back by the superadmin (rejected); a listing under review or already live
  // has to be withdrawn/resubmitted rather than silently changed underneath
  // the reviewer or customers who already see it.
  router.patch('/services/:id', async (req, res) => {
    try {
      const session = await requireVendorSession(req, res);
      if (!session) return;
      if (!canManageVendorTeam(session.role)) {
        return res.status(403).json({ error: 'Only owners and managers can manage pricing.' });
      }

      const { category, unit, price } = req.body || {};
      const priceNum = Number(price);
      if (!category || typeof category !== 'string' || !SERVICE_UNITS.includes(unit) || !Number.isFinite(priceNum) || priceNum <= 0) {
        return res.status(400).json({ error: 'A category, a valid unit and a price above 0 are required.' });
      }

      const [upd]: any = await pool.query(
        `UPDATE vendor_service_prices
          SET category = ?, unit = ?, price = ?
        WHERE id = ? AND vendor_id = ? AND status IN ('draft', 'rejected')`,
        [category.trim().slice(0, 100), unit, priceNum, req.params.id, session.vendorId]
      );
      if (upd.affectedRows === 0) {
        return res.status(404).json({ error: 'Listing not found, or it can no longer be edited.' });
      }
      return res.json({ success: true });
    } catch (error) {
      console.error('[PATCH /api/vendor/services/:id]', error);
      return res.status(500).json({ error: 'Failed to update service.' });
    }
  });

  router.post('/services/:id/submit', async (req, res) => {
    try {
      const session = await requireVendorSession(req, res);
      if (!session) return;
      if (!canManageVendorTeam(session.role)) {
        return res.status(403).json({ error: 'Only owners and managers can manage pricing.' });
      }

      const [upd]: any = await pool.query(
        `UPDATE vendor_service_prices
          SET status = 'under_review', review_note = NULL
        WHERE id = ? AND vendor_id = ? AND status IN ('draft', 'rejected')`,
        [req.params.id, session.vendorId]
      );
      if (upd.affectedRows === 0) {
        return res.status(404).json({ error: 'Listing not found, or it is already submitted.' });
      }
      return res.json({ success: true });
    } catch (error) {
      console.error('[POST /api/vendor/services/:id/submit]', error);
      return res.status(500).json({ error: 'Failed to submit service for review.' });
    }
  });

  router.delete('/services/:id', async (req, res) => {
    try {
      const session = await requireVendorSession(req, res);
      if (!session) return;
      if (!canManageVendorTeam(session.role)) {
        return res.status(403).json({ error: 'Only owners and managers can manage pricing.' });
      }

      const [upd]: any = await pool.query(
        `DELETE FROM vendor_service_prices WHERE id = ? AND vendor_id = ? AND status IN ('draft', 'rejected')`,
        [req.params.id, session.vendorId]
      );
      if (upd.affectedRows === 0) {
        return res.status(404).json({ error: 'Listing not found, or it can no longer be removed.' });
      }
      return res.json({ success: true });
    } catch (error) {
      console.error('[DELETE /api/vendor/services/:id]', error);
      return res.status(500).json({ error: 'Failed to remove service.' });
    }
  });

  // Catalog groups the "Add a service category" modal renders — every
  // top-level category and its subcategories (the exact cards/counts the
  // customer storefront uses), flagging the ones this vendor already offers so
  // the modal can grey them out instead of letting a duplicate be added.
  router.get('/catalog-options', async (req, res) => {
    try {
      const session = await requireVendorSession(req, res);
      if (!session) return;

      const [categories]: any = await pool.query(
        `SELECT id, name, sort_order FROM catalog_categories ORDER BY sort_order, name`
      );
      const [subcategories]: any = await pool.query(
        `SELECT sc.id, sc.category_id, sc.name, sc.sort_order,
              COUNT(s.id) AS service_count
         FROM catalog_subcategories sc
         LEFT JOIN catalog_services s ON s.subcategory_id = sc.id
        WHERE sc.is_addon = 0
        GROUP BY sc.id
        ORDER BY sc.sort_order, sc.name`
      );
      const [added]: any = await pool.query(
        `SELECT subcategory_id FROM vendor_service_categories WHERE vendor_id = ?`,
        [session.vendorId]
      );
      const addedIds = new Set(added.map((r: any) => r.subcategory_id));

      const groups = categories
        .map((c: any) => ({
          id: c.id,
          name: c.name,
          subcategories: subcategories
            .filter((sc: any) => sc.category_id === c.id)
            .map((sc: any) => ({
              id: sc.id,
              name: sc.name,
              serviceCount: Number(sc.service_count),
              alreadyAdded: addedIds.has(sc.id),
            })),
        }))
        .filter((g: any) => g.subcategories.length > 0);

      return res.json({ groups });
    } catch (error) {
      console.error('[GET /api/vendor/catalog-options]', error);
      return res.status(500).json({ error: 'Failed to load service categories.' });
    }
  });

  // A vendor's offered categories plus their pricing/hours progress, for the
  // "Services and hours" list page.
  router.get('/service-categories', async (req, res) => {
    try {
      const session = await requireVendorSession(req, res);
      if (!session) return;

      const [rows]: any = await pool.query(
        `SELECT vsc.id, vsc.subcategory_id, vsc.status, vsc.hours,
              vsc.review_note, vsc.reviewed_at, vsc.created_at,
              sc.name AS subcategory_name, c.name AS category_name,
              COUNT(i.id) AS item_count,
              SUM(CASE WHEN i.price IS NOT NULL THEN 1 ELSE 0 END) AS priced_count
         FROM vendor_service_categories vsc
         JOIN catalog_subcategories sc ON sc.id = vsc.subcategory_id
         JOIN catalog_categories c ON c.id = sc.category_id
         LEFT JOIN vendor_service_category_items i ON i.vendor_category_id = vsc.id
        WHERE vsc.vendor_id = ?
        GROUP BY vsc.id
        ORDER BY vsc.created_at ASC`,
        [session.vendorId]
      );

      const data = rows.map((r: any) => {
        const hours = parseHours(r.hours);
        const { daysLabel, hoursLabel } = hoursSummary(hours);
        return {
          id: r.id,
          subcategoryId: r.subcategory_id,
          name: r.subcategory_name,
          category: r.category_name,
          status: r.status,
          reviewNote: r.review_note,
          itemCount: Number(r.item_count),
          pricedCount: Number(r.priced_count),
          hours,
          daysLabel,
          hoursLabel,
        };
      });
      return res.json({ categories: data });
    } catch (error) {
      console.error('[GET /api/vendor/service-categories]', error);
      return res.status(500).json({ error: 'Failed to load your service categories.' });
    }
  });

  // Add one or more storefront subcategories as draft categories, seeding one
  // pricing item per catalog service under each so the vendor can price every
  // one individually (see vendor_service_category_items).
  router.post('/service-categories', async (req, res) => {
    const conn = await pool.getConnection();
    try {
      const session = await requireVendorSession(req, res);
      if (!session) { conn.release(); return; }
      if (!canManageVendorTeam(session.role)) {
        conn.release();
        return res.status(403).json({ error: 'Only owners and managers can manage pricing.' });
      }

      const ids = Array.isArray(req.body?.subcategoryIds)
        ? [...new Set(req.body.subcategoryIds.map((n: any) => Number(n)).filter((n: number) => Number.isInteger(n) && n > 0))]
        : [];
      if (ids.length === 0) {
        conn.release();
        return res.status(400).json({ error: 'Pick at least one service category.' });
      }

      const [validRows]: any = await conn.query(
        `SELECT id FROM catalog_subcategories WHERE id IN (${ids.map(() => '?').join(',')})`,
        ids
      );
      const validIds = new Set(validRows.map((r: any) => r.id));

      await conn.beginTransaction();
      const createdIds: number[] = [];
      for (const subcategoryId of ids) {
        if (!validIds.has(subcategoryId)) continue;
        const [result]: any = await conn.query(
          `INSERT IGNORE INTO vendor_service_categories (vendor_id, subcategory_id, status, hours)
         VALUES (?, ?, 'draft', ?)`,
          [session.vendorId, subcategoryId, JSON.stringify(DEFAULT_HOURS)]
        );
        if (!result.insertId) continue; // already added (unique key hit)
        createdIds.push(result.insertId);

        const [services]: any = await conn.query(
          `SELECT id FROM catalog_services WHERE subcategory_id = ?`,
          [subcategoryId]
        );
        for (const service of services) {
          await conn.query(
            `INSERT IGNORE INTO vendor_service_category_items (vendor_category_id, catalog_service_id) VALUES (?, ?)`,
            [result.insertId, service.id]
          );
        }
      }
      await conn.commit();
      return res.status(201).json({ success: true, createdIds });
    } catch (error) {
      try { await conn.rollback(); } catch { /* already rolled back */ }
      console.error('[POST /api/vendor/service-categories]', error);
      return res.status(500).json({ error: 'Failed to add service category.' });
    } finally {
      conn.release();
    }
  });

  router.delete('/service-categories/:id', async (req, res) => {
    try {
      const session = await requireVendorSession(req, res);
      if (!session) return;
      if (!canManageVendorTeam(session.role)) {
        return res.status(403).json({ error: 'Only owners and managers can manage pricing.' });
      }

      const [upd]: any = await pool.query(
        `DELETE FROM vendor_service_categories WHERE id = ? AND vendor_id = ? AND status IN ('draft', 'rejected')`,
        [req.params.id, session.vendorId]
      );
      if (upd.affectedRows === 0) {
        return res.status(404).json({ error: 'Category not found, or it can no longer be removed.' });
      }
      return res.json({ success: true });
    } catch (error) {
      console.error('[DELETE /api/vendor/service-categories/:id]', error);
      return res.status(500).json({ error: 'Failed to remove service category.' });
    }
  });

  // The individual catalog services under one of the vendor's categories, with
  // whatever price (if any) the vendor has entered so far.
  router.get('/service-categories/:id/items', async (req, res) => {
    try {
      const session = await requireVendorSession(req, res);
      if (!session) return;

      const [cat]: any = await pool.query(
        `SELECT id FROM vendor_service_categories WHERE id = ? AND vendor_id = ?`,
        [req.params.id, session.vendorId]
      );
      if (!cat.length) return res.status(404).json({ error: 'Category not found.' });

      const [items]: any = await pool.query(
        `SELECT i.id, i.catalog_service_id, i.price, s.name, s.rate_type, s.duration
         FROM vendor_service_category_items i
         JOIN catalog_services s ON s.id = i.catalog_service_id
        WHERE i.vendor_category_id = ?
        ORDER BY s.name`,
        [req.params.id]
      );
      return res.json({
        items: items.map((i: any) => ({
          id: i.id,
          catalogServiceId: i.catalog_service_id,
          name: i.name,
          unit: i.rate_type || i.duration || null,
          price: i.price === null ? null : Number(i.price),
        })),
      });
    } catch (error) {
      console.error('[GET /api/vendor/service-categories/:id/items]', error);
      return res.status(500).json({ error: 'Failed to load prices.' });
    }
  });

  // Bulk price update — only while the category hasn't been submitted (draft)
  // or was sent back (rejected), same editable window as vendor_service_prices.
  router.patch('/service-categories/:id/items', async (req, res) => {
    let db: PoolConnection | undefined;
    try {
      const session = await requireVendorSession(req, res);
      if (!session) return;
      if (!canManageVendorTeam(session.role)) {
        return res.status(403).json({ error: 'Only owners and managers can manage pricing.' });
      }

      db = await pool.getConnection();
      await db.beginTransaction();
      const [cat]: any = await db.query(
        `SELECT id, status FROM vendor_service_categories WHERE id = ? AND vendor_id = ? FOR UPDATE`,
        [req.params.id, session.vendorId]
      );
      if (!cat.length) return res.status(404).json({ error: 'Category not found.' });
      if (!['draft', 'rejected'].includes(cat[0].status)) {
        return res.status(409).json({ error: 'This category can no longer be edited — withdraw it first.' });
      }

      const items = Array.isArray(req.body?.items) ? req.body.items : [];
      for (const item of items) {
        const price = Number(item?.price);
        if (!Number.isFinite(price) || price <= 0) continue;
        await db.query(
          `UPDATE vendor_service_category_items SET price = ? WHERE id = ? AND vendor_category_id = ?`,
          [price, item.id, req.params.id]
        );
      }
      await db.commit();
      return res.json({ success: true });
    } catch (error) {
      console.error('[PATCH /api/vendor/service-categories/:id/items]', error);
      return res.status(500).json({ error: 'Failed to update prices.' });
    } finally {
      if (db) {
        // Also releases the lock for validation returns before commit.
        await db.rollback();
        db.release();
      }
    }
  });

  router.post('/service-categories/:id/submit', async (req, res) => {
    try {
      const session = await requireVendorSession(req, res);
      if (!session) return;
      if (!canManageVendorTeam(session.role)) {
        return res.status(403).json({ error: 'Only owners and managers can manage pricing.' });
      }

      const [counts]: any = await pool.query(
        `SELECT vsc.status,
              COUNT(i.id) AS item_count,
              SUM(CASE WHEN i.price IS NOT NULL THEN 1 ELSE 0 END) AS priced_count
         FROM vendor_service_categories vsc
         LEFT JOIN vendor_service_category_items i ON i.vendor_category_id = vsc.id
        WHERE vsc.id = ? AND vsc.vendor_id = ?
        GROUP BY vsc.id`,
        [req.params.id, session.vendorId]
      );
      const row = counts?.[0];
      if (!row) return res.status(404).json({ error: 'Category not found.' });
      if (!['draft', 'rejected'].includes(row.status)) {
        return res.status(409).json({ error: 'This category is already submitted.' });
      }
      if (Number(row.item_count) === 0 || Number(row.priced_count) < Number(row.item_count)) {
        return res.status(400).json({ error: 'Add a price for every service before submitting.' });
      }

      await pool.query(
        `UPDATE vendor_service_categories SET status = 'under_review', review_note = NULL WHERE id = ?`,
        [req.params.id]
      );
      return res.json({ success: true });
    } catch (error) {
      console.error('[POST /api/vendor/service-categories/:id/submit]', error);
      return res.status(500).json({ error: 'Failed to submit for approval.' });
    }
  });

  // Hours aren't gated behind review like pricing — a partner's open days/
  // hours can change any time, live category included. Body is the full
  // 7-day array the inline editor renders: [{ day, open, start, end }, ...].
  router.patch('/service-categories/:id/hours', async (req, res) => {
    try {
      const session = await requireVendorSession(req, res);
      if (!session) return;
      if (!canManageVendorTeam(session.role)) {
        return res.status(403).json({ error: 'Only owners and managers can manage hours.' });
      }

      const input = Array.isArray(req.body?.hours) ? req.body.hours : [];
      const timeRe = /^([01]\d|2[0-3]):[0-5]\d$/;
      const byDay = new Map(input.filter((e: any) => e && WEEKDAYS.includes(e.day)).map((e: any) => [e.day, e]));

      const hours = WEEKDAYS.map((day) => {
        const e: any = byDay.get(day) || {};
        return { day, open: Boolean(e.open), start: e.start, end: e.end };
      });
      const invalid = hours.some((h) => h.open && (!timeRe.test(h.start) || !timeRe.test(h.end) || h.start >= h.end));
      if (invalid || hours.every((h) => !h.open)) {
        return res.status(400).json({ error: 'Pick at least one open day with a valid start/end time.' });
      }

      const [upd]: any = await pool.query(
        `UPDATE vendor_service_categories SET hours = ? WHERE id = ? AND vendor_id = ?`,
        [JSON.stringify(hours.map((h) => (h.open ? h : { day: h.day, open: false, start: h.start || '08:00', end: h.end || '18:00' }))), req.params.id, session.vendorId]
      );
      if (upd.affectedRows === 0) return res.status(404).json({ error: 'Category not found.' });
      return res.json({ success: true });
    } catch (error) {
      console.error('[PATCH /api/vendor/service-categories/:id/hours]', error);
      return res.status(500).json({ error: 'Failed to update hours.' });
    }
  });
}
