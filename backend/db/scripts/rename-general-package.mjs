#!/usr/bin/env node
/**
 * Idempotent migration: renames the Cleaning subcategory "General Package" to
 * "General Home Cleaning" so storefront search and navigation reflect its real name.
 *
 * Usage (from backend/db):
 *   node scripts/rename-general-package.mjs          # dry-run
 *   node scripts/rename-general-package.mjs --apply  # apply rename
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
  const [rows] = await pool.query(
    `SELECT sc.id, sc.name, c.name AS category_name
       FROM catalog_subcategories sc
       JOIN catalog_categories c ON c.id = sc.category_id
      WHERE LOWER(TRIM(sc.name)) = 'general package'
        AND LOWER(c.name) LIKE '%cleaning%'`
  );

  if (!rows.length) {
    console.log('No "General Package" subcategory found under Cleaning (already renamed or absent).');
    process.exit(0);
  }

  console.log(`Found ${rows.length} matching subcategory row(s):`, rows);

  if (!apply) {
    console.log('Dry run only. Re-run with --apply to rename to "General Home Cleaning".');
    process.exit(0);
  }

  for (const row of rows) {
    await pool.query(
      `UPDATE catalog_subcategories SET name = 'General Home Cleaning' WHERE id = ?`,
      [row.id]
    );
    console.log(`Renamed catalog_subcategories.id=${row.id} ("${row.name}") -> "General Home Cleaning".`);
  }
} finally {
  await pool.end();
}
