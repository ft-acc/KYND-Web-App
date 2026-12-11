// onboarding routes for the vendor router.
import { Router } from 'express';
import pool from '../../core/db';
import { canManageVendorTeam } from '../../core/session';
import { requireVendorSession, normalizeSgMobile, SG_MOBILE_RE, MEMBER_DEFAULT_HOURS } from './shared';

export function register(router: Router) {
  // ---- First-login setup wizard (vendors.onboarding_status) ----
  // Vendors a superadmin creates via POST /api/vendors start 'pending': the
  // portal gates them into a one-time wizard that reuses the service-categories
  // endpoints above (pick subcategories, price their items, set hours) plus the
  // two endpoints below (bulk team add, finish). "Finish" flips every editable
  // category to under_review and the vendor to 'submitted'; the superadmin's
  // approve/reject in routes/vendor-services.ts then resolves the vendor to
  // 'approved' (any category live) or back to 'pending' (everything rejected,
  // so they can fix and resubmit). Legacy vendors keep NULL = 'approved' and
  // none of this applies to them.

  // Wizard status + the counts the "You're set up" card summarises.
  router.get('/onboarding', async (req, res) => {
    try {
      const session = await requireVendorSession(req, res);
      if (!session) return;

      const [vendorRows]: any = await pool.query(
        'SELECT onboarding_status FROM vendors WHERE id = ?',
        [session.vendorId]
      );
      const vendor = vendorRows?.[0];
      if (!vendor) return res.status(404).json({ error: 'Vendor not found.' });

      const [[totals]]: any = await pool.query(
        `SELECT COUNT(DISTINCT vsc.id) AS category_count,
              COUNT(i.id) AS item_count,
              COALESCE(SUM(CASE WHEN i.price IS NOT NULL THEN 1 ELSE 0 END), 0) AS priced_count
         FROM vendor_service_categories vsc
         LEFT JOIN vendor_service_category_items i ON i.vendor_category_id = vsc.id
        WHERE vsc.vendor_id = ?`,
        [session.vendorId]
      );
      const [[team]]: any = await pool.query(
        'SELECT COUNT(*) AS n FROM service_providers WHERE vendor_id = ?',
        [session.vendorId]
      );

      return res.json({
        status: vendor.onboarding_status || 'approved',
        categoryCount: Number(totals?.category_count) || 0,
        pricedItems: Number(totals?.priced_count) || 0,
        totalItems: Number(totals?.item_count) || 0,
        teamCount: Number(team?.n) || 0,
      });
    } catch (error) {
      console.error('[GET /api/vendor/onboarding]', error);
      return res.status(500).json({ error: 'Failed to load setup progress.' });
    }
  });

  // The wizard's "Who's on your team?" step adds people with just a name and
  // phone — skills, hours and leave come later from the Team page. Members land
  // with an empty skill list (they can't be skill-matched to Kynd work until
  // skills are set), the platform's default open week, and no email — the
  // column is nullable for exactly this path. `certified` plants a
  // team_member_certs row so the "Kynd trained" badge works immediately.
  router.post('/onboarding/team', async (req, res) => {
    const conn = await pool.getConnection();
    try {
      const session = await requireVendorSession(req, res);
      if (!session) return;
      if (!canManageVendorTeam(session.role)) {
        return res.status(403).json({ error: 'Only owners and managers can add team members.' });
      }

      const input = Array.isArray(req.body?.members) ? req.body.members : [];
      const members: { name: string; mobile: string; certified: boolean }[] = [];
      for (const m of input) {
        const name = String(m?.name || '').trim();
        const phone = String(m?.phone || '').trim();
        if (!name && !phone) continue; // blank row — skip
        const mobile = normalizeSgMobile(phone);
        if (!name) {
          return res.status(400).json({ error: 'Every person needs a name.' });
        }
        if (!SG_MOBILE_RE.test(mobile)) {
          return res.status(400).json({ error: `Enter a valid Singapore mobile for ${name}: +65 followed by 8 digits starting with 8 or 9.` });
        }
        members.push({ name: name.slice(0, 255), mobile, certified: !!m?.certified });
      }
      if (members.length === 0) {
        return res.status(400).json({ error: 'Add at least one person, or skip this step.' });
      }

      // Re-running the step must not duplicate anyone — mobiles dedupe against
      // the vendor's existing members and within the batch itself.
      const [existingRows]: any = await conn.query(
        'SELECT mobile FROM service_providers WHERE vendor_id = ?',
        [session.vendorId]
      );
      const seen = new Set((existingRows as any[]).map((r) => r.mobile));
      const toInsert = members.filter((m) => !seen.has(m.mobile) && seen.add(m.mobile));

      const [vendorRows]: any = await conn.query('SELECT city FROM vendors WHERE id = ?', [session.vendorId]);
      const city = vendorRows?.[0]?.city || 'Singapore';

      await conn.beginTransaction();
      for (const m of toInsert) {
        const [result]: any = await conn.query(
          `INSERT INTO service_providers (vendor_id, name, email, mobile, services, city, status, working_hours)
         VALUES (?, ?, NULL, ?, '[]', ?, 'active', ?)`,
          [session.vendorId, m.name, m.mobile, city, JSON.stringify(MEMBER_DEFAULT_HOURS)]
        );
        if (m.certified) {
          await conn.query(
            `INSERT INTO team_member_certs (provider_id, name, issued_at, expires_at)
           VALUES (?, 'Kynd certified training', CURDATE(), NULL)`,
            [result.insertId]
          );
        }
      }
      await conn.commit();
      return res.status(201).json({ success: true, added: toInsert.length });
    } catch (error) {
      try { await conn.rollback(); } catch { /* already rolled back */ }
      console.error('[POST /api/vendor/onboarding/team]', error);
      return res.status(500).json({ error: 'Failed to add your team.' });
    } finally {
      conn.release();
    }
  });

  // "Finish setup": submit every editable category for review and park the
  // vendor on the decision page. Unlike POST /service-categories/:id/submit
  // there's no all-priced check — the wizard tells vendors a blank line means
  // "don't offer" — but at least one category and one priced line must exist,
  // otherwise there's nothing to approve.
  router.post('/onboarding/submit', async (req, res) => {
    const conn = await pool.getConnection();
    try {
      const session = await requireVendorSession(req, res);
      if (!session) return;
      if (!canManageVendorTeam(session.role)) {
        return res.status(403).json({ error: 'Only owners and managers can finish setup.' });
      }

      await conn.beginTransaction();
      const [[vendor]]: any = await conn.query(
        'SELECT onboarding_status FROM vendors WHERE id = ? FOR UPDATE',
        [session.vendorId]
      );
      if (vendor?.onboarding_status !== 'pending') {
        await conn.rollback();
        return res.status(409).json({ error: 'Setup was already submitted.' });
      }

      const [[totals]]: any = await conn.query(
        `SELECT COUNT(DISTINCT vsc.id) AS category_count,
              COALESCE(SUM(CASE WHEN i.price IS NOT NULL THEN 1 ELSE 0 END), 0) AS priced_count
         FROM vendor_service_categories vsc
         LEFT JOIN vendor_service_category_items i ON i.vendor_category_id = vsc.id
        WHERE vsc.vendor_id = ?`,
        [session.vendorId]
      );
      if (!Number(totals?.category_count)) {
        await conn.rollback();
        return res.status(400).json({ error: 'Pick at least one service category first.' });
      }
      if (!Number(totals?.priced_count)) {
        await conn.rollback();
        return res.status(400).json({ error: 'Add a price to at least one service before finishing setup.' });
      }

      await conn.query(
        `UPDATE vendor_service_categories SET status = 'under_review', review_note = NULL
        WHERE vendor_id = ? AND status IN ('draft', 'rejected')`,
        [session.vendorId]
      );
      await conn.query(
        `UPDATE vendors SET onboarding_status = 'submitted' WHERE id = ? AND onboarding_status = 'pending'`,
        [session.vendorId]
      );
      await conn.commit();
      return res.json({ success: true });
    } catch (error) {
      try { await conn.rollback(); } catch { /* already rolled back */ }
      console.error('[POST /api/vendor/onboarding/submit]', error);
      return res.status(500).json({ error: 'Failed to finish setup.' });
    } finally {
      conn.release();
    }
  });
}
