// subcategories routes for the catalog router.
import { Router } from 'express';
import pool from '../../core/db';
import { safeJson } from '../../core/values';
import {
  publicCatalogAddonDto,
  publicCatalogServiceDto,
  publicQuoteDto,
} from '../../lib/publicCatalog';
import { homeSizesJson, officePricingJson, bookingBehavior, heroImageFocus } from './shared';

export function register(router: Router) {
  // Subcategories — the middle level between a category and its services.
  router.get('/subcategories', async (req, res) => {
    try {
      const categoryId = req.query.category_id ? Number(req.query.category_id) : null;
      if (req.query.category_id && Number.isNaN(categoryId)) {
        return res.status(400).json({ error: 'category_id must be a number.' });
      }

      // `placements` lists the other categories a subcategory is also shown
      // under, each with its position there; category_id stays the home one.
      const [rows] = await pool.query(
        `SELECT sc.id, sc.category_id, sc.name, sc.description, sc.is_addon, sc.home_sizes, sc.booking_behavior, sc.office_pricing, sc.image, sc.hero_image, sc.hero_image_focus, sc.sort_order,
              sc.created_at, sc.updated_at,
              c.name AS category,
              COUNT(s.id) AS service_count,
              (SELECT GROUP_CONCAT(CONCAT(p.category_id, ':', p.sort_order))
                 FROM catalog_subcategory_placements p WHERE p.subcategory_id = sc.id) AS placements
       FROM catalog_subcategories sc
       JOIN catalog_categories c ON sc.category_id = c.id
       LEFT JOIN catalog_services s ON s.subcategory_id = sc.id
       ${categoryId !== null
         ? `WHERE sc.category_id = ? OR EXISTS (
              SELECT 1 FROM catalog_subcategory_placements p
               WHERE p.subcategory_id = sc.id AND p.category_id = ?)`
         : ''}
       GROUP BY sc.id
       ORDER BY c.sort_order, c.name, sc.sort_order, sc.name`,
        categoryId !== null ? [categoryId, categoryId] : []
      );

      const data = (rows as any[]).map((sc) => ({
        ...sc,
        service_count: Number(sc.service_count),
        is_addon: Boolean(sc.is_addon),
        home_sizes: safeJson(sc.home_sizes, null),
        office_pricing: safeJson(sc.office_pricing, null),
        // "5:2,6:1" -> [{category_id: 5, sort_order: 2}, ...]. GROUP_CONCAT rather
        // than JSON_ARRAYAGG, which XAMPP's MariaDB 10.4 lacks.
        placements: sc.placements
          ? String(sc.placements).split(',').map((pair) => {
              const [category_id, sort_order] = pair.split(':').map(Number);
              return { category_id, sort_order };
            })
          : [],
      }));
      return res.status(200).json({ data });
    } catch (err) {
      console.error('[GET /api/catalog/subcategories]', err);
      return res.status(500).json({ error: 'Failed to fetch subcategories.' });
    }
  });

  router.get('/subcategories/:id', async (req, res) => {
    try {
      const [rows] = await pool.query(
        `SELECT sc.*, c.name AS category
       FROM catalog_subcategories sc
       JOIN catalog_categories c ON sc.category_id = c.id
       WHERE sc.id = ?`,
        [req.params.id]
      );
      const subcategories = rows as any[];
      if (!subcategories.length) {
        return res.status(404).json({ error: 'Subcategory not found.' });
      }
      const subcategory = {
        ...subcategories[0],
        home_sizes: safeJson(subcategories[0].home_sizes, null),
        office_pricing: safeJson(subcategories[0].office_pricing, null),
        is_addon: Boolean(subcategories[0].is_addon),
      };
      return res.status(200).json({ data: subcategory });
    } catch (err) {
      console.error('[GET /api/catalog/subcategories/:id]', err);
      return res.status(500).json({ error: 'Failed to fetch subcategory.' });
    }
  });

  router.post('/subcategories', async (req, res) => {
    try {
      const { category_id, name, description, is_addon, image, hero_image, hero_image_focus, sort_order, home_sizes, booking_behavior, office_pricing } = req.body;
      if (!category_id || !name?.trim()) {
        return res.status(400).json({ error: 'category_id and name are required.' });
      }

      const [result] = await pool.query(
        'INSERT INTO catalog_subcategories (category_id, name, description, is_addon, home_sizes, booking_behavior, office_pricing, image, hero_image, hero_image_focus, sort_order) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        [
          category_id,
          name.trim(),
          description?.trim() || null,
          is_addon ? 1 : 0,
          homeSizesJson(home_sizes),
          bookingBehavior(booking_behavior),
          officePricingJson(office_pricing),
          image?.trim() || null,
          hero_image?.trim() || null,
          heroImageFocus(hero_image_focus),
          Number(sort_order) || 0,
        ]
      );

      return res.status(201).json({ id: Number((result as any).insertId) });
    } catch (err: any) {
      if (err?.code === 'ER_DUP_ENTRY') {
        return res.status(409).json({ error: 'That subcategory already exists in this category.' });
      }
      console.error('[POST /api/catalog/subcategories]', err);
      return res.status(500).json({ error: 'Failed to create subcategory.' });
    }
  });

  router.put('/subcategories/:id', async (req, res) => {
    try {
      const { category_id, name, description, is_addon, image, hero_image, hero_image_focus, sort_order, home_sizes, booking_behavior, office_pricing } = req.body;
      if (!category_id || !name?.trim()) {
        return res.status(400).json({ error: 'category_id and name are required.' });
      }

      const [result] = await pool.query(
        `UPDATE catalog_subcategories
       SET category_id = ?, name = ?, description = ?, is_addon = ?, home_sizes = ?, booking_behavior = ?, office_pricing = ?, image = ?, hero_image = ?, hero_image_focus = ?, sort_order = ?
       WHERE id = ?`,
        [
          category_id,
          name.trim(),
          description?.trim() || null,
          is_addon ? 1 : 0,
          homeSizesJson(home_sizes),
          bookingBehavior(booking_behavior),
          officePricingJson(office_pricing),
          image?.trim() || null,
          hero_image?.trim() || null,
          heroImageFocus(hero_image_focus),
          Number(sort_order) || 0,
          req.params.id,
        ]
      );

      if ((result as any).affectedRows === 0) {
        return res.status(404).json({ error: 'Subcategory not found.' });
      }
      return res.status(200).json({ message: 'Subcategory updated successfully.' });
    } catch (err: any) {
      if (err?.code === 'ER_DUP_ENTRY') {
        return res.status(409).json({ error: 'That subcategory already exists in this category.' });
      }
      console.error('[PUT /api/catalog/subcategories/:id]', err);
      return res.status(500).json({ error: 'Failed to update subcategory.' });
    }
  });

  // Services under a deleted subcategory are kept and fall back to unassigned
  // (subcategory_id ON DELETE SET NULL), so this never destroys catalog rows.
  router.delete('/subcategories/:id', async (req, res) => {
    try {
      const [result] = await pool.query('DELETE FROM catalog_subcategories WHERE id = ?', [req.params.id]);
      if ((result as any).affectedRows === 0) {
        return res.status(404).json({ error: 'Subcategory not found.' });
      }
      return res.status(200).json({ message: 'Subcategory deleted successfully.' });
    } catch (err) {
      console.error('[DELETE /api/catalog/subcategories/:id]', err);
      return res.status(500).json({ error: 'Failed to delete subcategory.' });
    }
  });
}
