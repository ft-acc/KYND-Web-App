// core routes for the vendors router.
import { Router } from 'express';
import bcrypt from 'bcryptjs';
import pool from '../../core/db';
import { parseCategories } from './shared';

export function register(router: Router) {
  // List every vendor with its owner seat and current team size, for the
  // Vendors table and the Vendor pricing page's vendor_name lookups.
  router.get('/', async (_req, res) => {
    try {
      const [rows]: any = await pool.query(
        `SELECT v.id, v.name, v.contact_email, v.mobile, v.city, v.categories, v.status, v.onboarding_status, v.created_at,
              vu.id AS owner_id, vu.name AS owner_name, vu.email AS owner_email,
              (SELECT COUNT(*) FROM service_providers sp WHERE sp.vendor_id = v.id) AS team_count
         FROM vendors v
         LEFT JOIN vendor_users vu ON vu.vendor_id = v.id AND vu.role = 'owner'
        ORDER BY v.created_at DESC`
      );
      const vendors = (rows as any[]).map((v) => ({
        id: v.id,
        name: v.name,
        contactEmail: v.contact_email,
        mobile: v.mobile,
        city: v.city,
        categories: parseCategories(v.categories),
        status: v.status,
        // NULL means the vendor predates the setup wizard — they're shown as
        // fully onboarded, never gated.
        onboardingStatus: v.onboarding_status || 'approved',
        createdAt: v.created_at,
        teamCount: Number(v.team_count) || 0,
        owner: v.owner_id ? { id: v.owner_id, name: v.owner_name, email: v.owner_email } : null,
      }));
      return res.json({ data: vendors });
    } catch (error) {
      console.error('[GET /api/vendors]', error);
      return res.status(500).json({ error: 'Failed to load vendors.' });
    }
  });

  // Prices for one vendor, including catalog services and flat-rate listings.
  router.get('/:id/services', async (req, res) => {
    const vendorId = Number(req.params.id);
    if (!Number.isSafeInteger(vendorId) || vendorId <= 0) {
      return res.status(400).json({ error: 'Invalid vendor ID.' });
    }
    try {
      const [[vendor]]: any = await pool.query(
        `SELECT id, name, city, contact_email AS contactEmail, mobile, status
         FROM vendors WHERE id = ?`,
        [vendorId]
      );
      if (!vendor) return res.status(404).json({ error: 'Vendor not found.' });

      const [rows]: any = await pool.query(
        `SELECT CONCAT('category-', vsc.id, '-', COALESCE(i.id, 0)) AS id,
              c.name AS category, sc.name AS subcategory,
              COALESCE(s.name, sc.name) AS name,
              COALESCE(NULLIF(s.rate_type, ''), s.duration) AS unit,
              i.price, vsc.status
         FROM vendor_service_categories vsc
         JOIN catalog_subcategories sc ON sc.id = vsc.subcategory_id
         JOIN catalog_categories c ON c.id = sc.category_id
         LEFT JOIN vendor_service_category_items i ON i.vendor_category_id = vsc.id
         LEFT JOIN catalog_services s ON s.id = i.catalog_service_id
        WHERE vsc.vendor_id = ?
        UNION ALL
       SELECT CONCAT('flat-', vsp.id) AS id, vsp.category, NULL AS subcategory,
              vsp.category AS name, vsp.unit, vsp.price, vsp.status
         FROM vendor_service_prices vsp
        WHERE vsp.vendor_id = ?
        ORDER BY category, subcategory, name, id`,
        [vendorId, vendorId]
      );
      return res.json({
        vendor,
        services: rows.map((row: any) => ({
          ...row,
          price: row.price === null ? null : Number(row.price),
        })),
      });
    } catch (error) {
      console.error('[GET /api/vendors/:id/services]', error);
      return res.status(500).json({ error: 'Failed to load vendor services and prices.' });
    }
  });

  // Onboard a new partner company: a `vendors` row plus its first login seat
  // (`vendor_users`, role 'owner') in one transaction, so a vendor is never left
  // without a way to sign into their own Partner OS console.
  router.post('/', async (req, res) => {
    const conn = await pool.getConnection();
    try {
      const { name, contactEmail, mobile, city, categories, owner } = req.body || {};
      const ownerEmail = String(owner?.email || '').trim().toLowerCase();

      if (!name?.trim() || !contactEmail?.trim() || !city?.trim()) {
        conn.release();
        return res.status(400).json({ error: 'Company name, contact email and city are required.' });
      }
      if (!owner?.name?.trim() || !ownerEmail || !owner?.password || String(owner.password).length < 8) {
        conn.release();
        return res.status(400).json({ error: "The owner's name, email and a password of at least 8 characters are required." });
      }
      const categoryList = Array.isArray(categories) ? categories.map(String).filter(Boolean) : [];

      await conn.beginTransaction();

      // New vendors start at 'pending' so the owner's first login lands in the
      // setup wizard (services -> prices -> team -> hours) before the dashboard
      // unlocks. Pre-wizard vendors keep NULL = approved.
      const [vendorResult]: any = await conn.query(
        `INSERT INTO vendors (name, contact_email, mobile, city, categories, status, onboarding_status)
       VALUES (?, ?, ?, ?, ?, 'active', 'pending')`,
        [name.trim(), contactEmail.trim().toLowerCase(), mobile?.trim() || null, city.trim(), JSON.stringify(categoryList)]
      );
      const vendorId = vendorResult.insertId;

      const passwordHash = await bcrypt.hash(String(owner.password), 10);
      await conn.query(
        `INSERT INTO vendor_users (vendor_id, name, email, password_hash, role, status)
       VALUES (?, ?, ?, ?, 'owner', 'active')`,
        [vendorId, owner.name.trim(), ownerEmail, passwordHash]
      );

      await conn.commit();
      return res.status(201).json({ success: true, vendorId });
    } catch (error: any) {
      try { await conn.rollback(); } catch { /* already rolled back */ }
      if (error?.code === 'ER_DUP_ENTRY') {
        return res.status(409).json({ error: 'A vendor or owner account with that email already exists.' });
      }
      console.error('[POST /api/vendors]', error);
      return res.status(500).json({ error: 'Failed to create vendor.' });
    } finally {
      conn.release();
    }
  });

  // Edit a vendor's own details, or activate/suspend their platform access —
  // suspending sets status='inactive', which already hides their listings from
  // /api/vendor-services/live and blocks the marketplace from offering them
  // new jobs (see routes/vendor-services.ts and dispatch logic).
  router.patch('/:id', async (req, res) => {
    try {
      const { name, contactEmail, mobile, city, categories, status, onboardingStatus } = req.body || {};
      if (status !== undefined && !['active', 'inactive'].includes(status)) {
        return res.status(400).json({ error: 'Invalid status.' });
      }
      // Manual override for the setup gate — e.g. letting a partner straight
      // into the dashboard without a live listing, or sending one back through
      // the wizard.
      if (onboardingStatus !== undefined && !['pending', 'submitted', 'approved'].includes(onboardingStatus)) {
        return res.status(400).json({ error: 'Invalid onboarding status.' });
      }

      const [existingRows]: any = await pool.query('SELECT id FROM vendors WHERE id = ?', [req.params.id]);
      if (!(existingRows as any[])[0]) {
        return res.status(404).json({ error: 'Vendor not found.' });
      }

      const fields: string[] = [];
      const params: any[] = [];
      if (name !== undefined) { fields.push('name = ?'); params.push(String(name).trim()); }
      if (contactEmail !== undefined) { fields.push('contact_email = ?'); params.push(String(contactEmail).trim().toLowerCase()); }
      if (mobile !== undefined) { fields.push('mobile = ?'); params.push(mobile ? String(mobile).trim() : null); }
      if (city !== undefined) { fields.push('city = ?'); params.push(String(city).trim()); }
      if (categories !== undefined) {
        fields.push('categories = ?');
        params.push(JSON.stringify(Array.isArray(categories) ? categories.map(String).filter(Boolean) : []));
      }
      if (status !== undefined) { fields.push('status = ?'); params.push(status); }
      if (onboardingStatus !== undefined) { fields.push('onboarding_status = ?'); params.push(onboardingStatus); }

      if (fields.length === 0) {
        return res.status(400).json({ error: 'Nothing to update.' });
      }

      params.push(req.params.id);
      await pool.query(`UPDATE vendors SET ${fields.join(', ')} WHERE id = ?`, params);
      return res.json({ success: true });
    } catch (error: any) {
      if (error?.code === 'ER_DUP_ENTRY') {
        return res.status(409).json({ error: 'Another vendor already uses that contact email.' });
      }
      console.error('[PATCH /api/vendors/:id]', error);
      return res.status(500).json({ error: 'Failed to update vendor.' });
    }
  });
}
