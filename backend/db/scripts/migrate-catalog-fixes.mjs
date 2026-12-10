#!/usr/bin/env node
/**
 * Idempotent catalog cleanup migration:
 *  1. Removes the stray "Gym Cleaning" subcategory and its child services.
 *  2. Sets Foot Massage's image/hero_image to /images/foot-massage.jpg and cleans placeholder copy.
 *  3. Updates Body Massage's image/hero_image to the female-only /images/body-massage.jpg.
 *
 * Usage (from backend/db):
 *   node scripts/migrate-catalog-fixes.mjs
 */
import dotenv from 'dotenv';
import mysql from 'mysql2/promise';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(__dirname, '..');
dotenv.config({ path: path.join(root, '.env.local') });
dotenv.config({ path: path.join(root, '.env') });

const pool = mysql.createPool({
  host: process.env.MYSQL_HOST || '127.0.0.1',
  port: Number(process.env.MYSQL_PORT || 3306),
  user: process.env.MYSQL_USER || 'root',
  password: process.env.MYSQL_PASSWORD || '',
  database: process.env.MYSQL_DATABASE || 'urban_service',
  waitForConnections: true,
  connectionLimit: 4,
});

try {
  // 1. Remove "Gym Cleaning" subcategory and any child services/rules
  const [gymSubs] = await pool.query(
    `SELECT id FROM catalog_subcategories WHERE LOWER(TRIM(name)) = 'gym cleaning'`
  );
  for (const sub of gymSubs) {
    const [svcs] = await pool.query(
      'SELECT id FROM catalog_services WHERE subcategory_id = ?',
      [sub.id]
    );
    const svcIds = svcs.map((s) => s.id);
    if (svcIds.length) {
      await pool.query('DELETE FROM service_booking_modes WHERE service_id IN (?)', [svcIds]);
      await pool.query('DELETE FROM service_pricing_rules WHERE service_id IN (?)', [svcIds]);
      await pool.query('DELETE FROM catalog_services WHERE id IN (?)', [svcIds]);
    }
    await pool.query('DELETE FROM catalog_subcategory_placements WHERE subcategory_id = ?', [sub.id]).catch(() => {});
    await pool.query('DELETE FROM catalog_subcategories WHERE id = ?', [sub.id]);
    console.log(`Removed Gym Cleaning subcategory #${sub.id} (${svcIds.length} child services).`);
  }

  // 2. Foot Massage image + description
  const [footRes] = await pool.query(
    `UPDATE catalog_subcategories
        SET image = COALESCE(NULLIF(TRIM(image), ''), '/images/foot-massage.jpg'),
            hero_image = COALESCE(NULLIF(TRIM(hero_image), ''), '/images/foot-massage.jpg'),
            description = CASE
              WHEN description IS NULL OR TRIM(description) = '' OR LOWER(TRIM(description)) = 'jhhbk'
              THEN 'Relaxing foot massage and reflexology. Female clients only, non-medical.'
              ELSE description
            END
      WHERE LOWER(TRIM(name)) = 'foot massage'`
  );
  console.log(`Updated Foot Massage subcategory rows: ${footRes.affectedRows}`);

  // 3. Body Massage female-only image
  const [bodyRes] = await pool.query(
    `UPDATE catalog_subcategories
        SET image = '/images/body-massage.jpg',
            hero_image = COALESCE(NULLIF(TRIM(hero_image), ''), '/images/body-massage.jpg')
      WHERE LOWER(TRIM(name)) = 'body massage'`
  );
  console.log(`Updated Body Massage subcategory rows: ${bodyRes.affectedRows}`);

  console.log('Catalog fixes migration completed.');
} finally {
  await pool.end();
}
