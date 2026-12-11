// categories routes for the catalog router.
import { Router } from 'express';
import pool from '../../core/db';
import { safeJson } from '../../core/values';
import {
  publicCatalogAddonDto,
  publicCatalogServiceDto,
  publicQuoteDto,
} from '../../lib/publicCatalog';

export function register(router: Router) {
  router.get('/categories', async (_req, res) => {
    try {
      // subcategory_count lets the storefront skip the drill-down for categories
      // that have nothing underneath them yet. Add-on groups do not count: they
      // are never shown in the grid. Subcategories placed here from another
      // category count too.
      const [rows] = await pool.query(
        `SELECT c.id, c.name, c.description, c.image, c.sort_order, c.variant_schema, c.created_at, c.updated_at,
              (SELECT COUNT(*) FROM catalog_subcategories sc
                WHERE sc.is_addon = 0
                  AND (sc.category_id = c.id OR EXISTS (
                    SELECT 1 FROM catalog_subcategory_placements p
                     WHERE p.subcategory_id = sc.id AND p.category_id = c.id))) AS subcategory_count
       FROM catalog_categories c
       ORDER BY c.sort_order, c.name`
      );
      const data = (rows as any[]).map((c) => ({
        ...c,
        subcategory_count: Number(c.subcategory_count),
        variant_schema: safeJson(c.variant_schema, []),
      }));
      return res.status(200).json({ data });
    } catch (err) {
      console.error('[GET /api/catalog/categories]', err);
      return res.status(500).json({ error: 'Failed to fetch categories.' });
    }
  });

  router.get('/categories/:id', async (req, res) => {
    try {
      const [rows] = await pool.query('SELECT * FROM catalog_categories WHERE id = ?', [req.params.id]);
      const categories = rows as any[];
      if (!categories.length) {
        return res.status(404).json({ error: 'Category not found.' });
      }
      return res.status(200).json({ data: { ...categories[0], variant_schema: safeJson(categories[0].variant_schema, []) } });
    } catch (err) {
      console.error('[GET /api/catalog/categories/:id]', err);
      return res.status(500).json({ error: 'Failed to fetch category.' });
    }
  });

  router.post('/categories', async (req, res) => {
    try {
      const { name, description, image, sort_order, variant_schema } = req.body;
      if (!name?.trim()) {
        return res.status(400).json({ error: 'Category name is required.' });
      }

      const [result] = await pool.query(
        'INSERT INTO catalog_categories (name, description, image, sort_order, variant_schema) VALUES (?, ?, ?, ?, ?)',
        [
          name.trim(),
          description?.trim() || null,
          image?.trim() || null,
          Number(sort_order) || 0,
          JSON.stringify(variant_schema || []),
        ]
      );

      return res.status(201).json({ id: Number((result as any).insertId) });
    } catch (err) {
      console.error('[POST /api/catalog/categories]', err);
      return res.status(500).json({ error: 'Failed to create category.' });
    }
  });

  router.put('/categories/:id', async (req, res) => {
    try {
      const { name, description, image, sort_order, variant_schema } = req.body;
      if (!name?.trim()) {
        return res.status(400).json({ error: 'Category name is required.' });
      }

      const [result] = await pool.query(
        'UPDATE catalog_categories SET name = ?, description = ?, image = ?, sort_order = ?, variant_schema = ? WHERE id = ?',
        [
          name.trim(),
          description?.trim() || null,
          image?.trim() || null,
          Number(sort_order) || 0,
          JSON.stringify(variant_schema || []),
          req.params.id,
        ]
      );

      if ((result as any).affectedRows === 0) {
        return res.status(404).json({ error: 'Category not found.' });
      }
      return res.status(200).json({ message: 'Category updated successfully.' });
    } catch (err) {
      console.error('[PUT /api/catalog/categories/:id]', err);
      return res.status(500).json({ error: 'Failed to update category.' });
    }
  });
}
