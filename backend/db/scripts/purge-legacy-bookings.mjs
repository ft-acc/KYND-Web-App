#!/usr/bin/env node
/**
 * Pre-launch cleanup script: purges legacy/test bookings and dependent rows
 * so production starts clean with short KYND-XXXXXX booking references.
 *
 * Usage (from backend/db):
 *   node scripts/purge-legacy-bookings.mjs                 # dry-run (all bookings)
 *   node scripts/purge-legacy-bookings.mjs --legacy-only   # dry-run (non-KYND-XXXXXX only)
 *   node scripts/purge-legacy-bookings.mjs --apply         # purge all test bookings
 *   node scripts/purge-legacy-bookings.mjs --legacy-only --apply
 */
import dotenv from 'dotenv';
import mysql from 'mysql2/promise';

dotenv.config({ path: '.env.local' });
dotenv.config();

const apply = process.argv.includes('--apply');
const legacyOnly = process.argv.includes('--legacy-only');

const pool = mysql.createPool({
  host: process.env.MYSQL_HOST || process.env.DB_HOST || '127.0.0.1',
  port: Number(process.env.MYSQL_PORT || process.env.DB_PORT || 3306),
  user: process.env.MYSQL_USER || process.env.DB_USER || 'root',
  password: process.env.MYSQL_PASSWORD ?? process.env.DB_PASSWORD ?? '',
  database: process.env.MYSQL_DATABASE || process.env.DB_NAME || 'urban_service',
});

try {
  const whereClause = legacyOnly
    ? "WHERE booking_id NOT REGEXP '^KYND-[A-Z0-9]{6}$'"
    : '';

  const [rows] = await pool.query(
    `SELECT id, booking_id, status, placed_at FROM bookings ${whereClause} ORDER BY id ASC`
  );

  console.log(`Matched ${rows.length} booking(s) for purge (${legacyOnly ? 'legacy-only' : 'all pre-launch bookings'}).`);
  if (rows.length > 0) {
    console.log('Sample:', rows.slice(0, 10));
  }

  if (!apply) {
    console.log('Dry run only. Re-run with --apply to delete these bookings.');
    process.exit(0);
  }
  if (!rows.length) {
    console.log('Nothing to delete.');
    process.exit(0);
  }

  const ids = rows.map((r) => r.id);
  const placeholders = ids.map(() => '?').join(',');
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const dependentTables = [
      ['recurring_billing_cycles', 'booking_id'],
      ['referral_rewards', 'booking_id'],
      ['referral_rewards', 'redeemed_booking_id'],
      ['first_booking_discount_redemptions', 'booking_id'],
      ['vendor_booking_financials', 'booking_id'],
      ['booking_occurrences', 'booking_id'],
      ['booking_messages', 'booking_id'],
      ['reviews', 'booking_id'],
    ];
    for (const [table, col] of dependentTables) {
      try {
        await conn.query(`DELETE FROM ${table} WHERE ${col} IN (${placeholders})`, ids);
      } catch (err) {
        if (err?.code !== 'ER_NO_SUCH_TABLE') throw err;
      }
    }
    await conn.query(`UPDATE bookings SET parent_booking_id = NULL WHERE parent_booking_id IN (${placeholders})`, ids).catch(() => {});
    const [del] = await conn.query(`DELETE FROM bookings WHERE id IN (${placeholders})`, ids);
    await conn.commit();
    console.log(`Purged ${del.affectedRows} booking(s) and their dependent records.`);
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
} finally {
  await pool.end();
}
