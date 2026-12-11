// profile routes for the vendor router.
import { Router } from 'express';
import pool from '../../core/db';
import { canSeeVendorMoney } from '../../core/session';
import { requireVendorSession } from './shared';

export function register(router: Router) {
  // Vendor + seat profile — used by the portal shell (sidebar, user chip) on
  // every page, independent of whatever page-specific data is also loading.
  router.get('/me', async (req, res) => {
    try {
      const session = await requireVendorSession(req, res);
      if (!session) return;

      const [rows]: any = await pool.query(
        'SELECT id, name, categories, city, status, onboarding_status FROM vendors WHERE id = ?',
        [session.vendorId]
      );
      const vendor = rows?.[0];
      if (!vendor) return res.status(404).json({ error: 'Vendor not found.' });

      let categories: string[] = [];
      try {
        categories = typeof vendor.categories === 'string' ? JSON.parse(vendor.categories) : (vendor.categories || []);
        if (!Array.isArray(categories)) categories = [];
      } catch {
        categories = [];
      }

      return res.json({
        // onboarding: NULL = pre-wizard vendor, always 'approved'.
        vendor: {
          id: vendor.id, name: vendor.name, categories, city: vendor.city,
          status: vendor.status,
          onboarding: vendor.onboarding_status || 'approved',
        },
        user: { id: session.id, name: session.name, email: session.email, role: session.role },
        canSeeMoney: canSeeVendorMoney(session.role),
      });
    } catch (error) {
      console.error('[GET /api/vendor/me]', error);
      return res.status(500).json({ error: 'Failed to load vendor profile.' });
    }
  });
}
