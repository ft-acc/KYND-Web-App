#!/usr/bin/env node
/**
 * Idempotent catalog hygiene migration:
 *  1. Renames Cleaning subcategory "General Package" -> "General Home Cleaning"
 *  2. Renames individual service rows starting with "General Package" -> "General Home Cleaning..."
 *  3. Fixes Foot Massage placeholder description ("jhhbk") and assigns /images/foot-massage.png
 *
 * Usage (from backend/db):
 *   node scripts/rename-general-package.mjs          # dry-run
 *   node scripts/rename-general-package.mjs --apply  # apply changes
 */
import dotenv from 'dotenv';
import mysql from 'mysql2/promise';

dotenv.config({ path: '.env.local' });
dotenv.config();

const apply = process.argv.includes('--apply');

const pool = mysql.createPool({
  host: process.env.MYSQL_HOST || process.env.DB_HOST || '127.0.0.1',
  port: Number(process.env.MYSQL_PORT || process.env.DB_PORT || 3306),
  user: process.env.MYSQL_USER || process.env.DB_USER || 'root',
  password: process.env.MYSQL_PASSWORD ?? process.env.DB_PASSWORD ?? '',
  database: process.env.MYSQL_DATABASE || process.env.DB_NAME || 'urban_service',
});

try {
  const [subRows] = await pool.query(
    `SELECT sc.id, sc.name, c.name AS category_name
       FROM catalog_subcategories sc
       JOIN catalog_categories c ON c.id = sc.category_id
      WHERE LOWER(TRIM(sc.name)) = 'general package'
        AND LOWER(c.name) LIKE '%cleaning%'`
  );

  const [svcRows] = await pool.query(
    `SELECT s.id, s.name
       FROM catalog_services s
       JOIN catalog_categories c ON c.id = s.category_id
      WHERE LOWER(s.name) LIKE 'general package%'
        AND LOWER(c.name) LIKE '%cleaning%'`
  );

  const [footRows] = await pool.query(
    `SELECT id, name, description, image
       FROM catalog_services
      WHERE LOWER(name) LIKE '%foot massage%'`
  );

  console.log(`Matching subcategories: ${subRows.length}`);
  console.log(`Matching service rows:  ${svcRows.length}`);
  console.log(`Matching Foot Massage:  ${footRows.length}`);

  if (!apply) {
    console.log('Dry run only. Re-run with --apply to execute updates.');
    process.exit(0);
  }

  for (const row of subRows) {
    await pool.query(
      `UPDATE catalog_subcategories SET name = 'General Home Cleaning' WHERE id = ?`,
      [row.id]
    );
    console.log(`Renamed catalog_subcategories.id=${row.id} -> "General Home Cleaning"`);
  }

  for (const row of svcRows) {
    const nextName = String(row.name).replace(/^general package/i, 'General Home Cleaning');
    await pool.query(
      `UPDATE catalog_services SET name = ? WHERE id = ?`,
      [nextName, row.id]
    );
    console.log(`Renamed catalog_services.id=${row.id} ("${row.name}") -> "${nextName}"`);
  }

  const footDesc = 'Relaxing in-home foot massage and reflexology to relieve tension, boost circulation, and restore tired feet.';
  for (const row of footRows) {
    const needsDesc = !row.description || String(row.description).trim().length < 12 || /jhhbk/i.test(String(row.description));
    const needsImg = !row.image || !String(row.image).trim();
    if (needsDesc || needsImg) {
      await pool.query(
        `UPDATE catalog_services
            SET description = CASE WHEN ? THEN ? ELSE description END,
                image = CASE WHEN ? THEN '/images/foot-massage.png' ELSE image END
          WHERE id = ?`,
        [needsDesc ? 1 : 0, footDesc, needsImg ? 1 : 0, row.id]
      );
      console.log(`Updated Foot Massage catalog_services.id=${row.id} (desc=${needsDesc}, img=${needsImg})`);
    }
  }
} finally {
  await pool.end();
}
