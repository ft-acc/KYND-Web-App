#!/usr/bin/env node
/**
 * Idempotent MySQL 8 migration for launch decisions:
 *  - users: airwallex_customer_id, email_verified, email_verification_token, email_verification_expires_at
 *  - bookings: airwallex_consent_id, next_billing_at, billing_amount, parent_booking_id, is_custom_quote, quote_status
 *  - service_subcategories & catalog_subcategories: bundle_discount_pct
 *  - recurring_billing_cycles table
 *  - referral_rewards table
 *
 * Usage (from backend/db):
 *   node scripts/migrate-launch-decisions.mjs          # dry-run
 *   node scripts/migrate-launch-decisions.mjs --apply  # apply migration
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

const COLUMNS = [
  ['users', 'airwallex_customer_id', 'VARCHAR(128) NULL'],
  ['users', 'email_verified', 'TINYINT(1) NOT NULL DEFAULT 1'],
  ['users', 'email_verification_token', 'VARCHAR(128) NULL'],
  ['users', 'email_verification_expires_at', 'DATETIME NULL'],
  ['bookings', 'airwallex_consent_id', 'VARCHAR(128) NULL'],
  ['bookings', 'next_billing_at', 'DATETIME NULL'],
  ['bookings', 'billing_amount', 'DECIMAL(10,2) NULL'],
  ['bookings', 'parent_booking_id', 'INT NULL'],
  ['bookings', 'is_custom_quote', 'TINYINT(1) NOT NULL DEFAULT 0'],
  ['bookings', 'quote_status', 'VARCHAR(32) NULL'],
  ['service_subcategories', 'bundle_discount_pct', 'INT NOT NULL DEFAULT 15'],
  ['catalog_subcategories', 'bundle_discount_pct', 'INT NOT NULL DEFAULT 15'],
];

const TABLES = [
  `CREATE TABLE IF NOT EXISTS recurring_billing_cycles (
     id INT AUTO_INCREMENT PRIMARY KEY,
     booking_id INT NOT NULL,
     cycle_seq INT NOT NULL,
     billing_at DATETIME NOT NULL,
     amount DECIMAL(10,2) NOT NULL,
     currency VARCHAR(8) NOT NULL DEFAULT 'SGD',
     payment_intent_id VARCHAR(128) NULL,
     status ENUM('pending','paid','failed') NOT NULL DEFAULT 'pending',
     error_message VARCHAR(255) NULL,
     created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
     updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
     UNIQUE KEY uq_rbc_booking_seq (booking_id, cycle_seq),
     KEY idx_rbc_status (status)
   ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
  `CREATE TABLE IF NOT EXISTS referral_rewards (
     id INT AUTO_INCREMENT PRIMARY KEY,
     referrer_user_id INT NOT NULL,
     referee_user_id INT NOT NULL,
     booking_id INT NOT NULL,
     amount DECIMAL(10,2) NOT NULL DEFAULT 10.00,
     status ENUM('available','redeemed') NOT NULL DEFAULT 'available',
     redeemed_booking_id INT NULL,
     created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
     redeemed_at DATETIME NULL,
     UNIQUE KEY uq_ref_reward_booking (booking_id),
     KEY idx_ref_reward_referrer (referrer_user_id, status)
   ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
];

try {
  const dbName = process.env.MYSQL_DATABASE || process.env.DB_NAME || 'urban_service';
  for (const [table, col, def] of COLUMNS) {
    const [existing] = await pool.query(
      `SELECT 1 FROM information_schema.COLUMNS
        WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? AND COLUMN_NAME = ? LIMIT 1`,
      [dbName, table, col]
    );
    if (existing.length) {
      console.log(`[ok] ${table}.${col} already exists`);
      continue;
    }
    if (!apply) {
      console.log(`[plan] ADD COLUMN ${table}.${col} ${def}`);
    } else {
      await pool.query(`ALTER TABLE \`${table}\` ADD COLUMN \`${col}\` ${def}`);
      console.log(`[added] ${table}.${col}`);
    }
  }

  for (const ddl of TABLES) {
    const name = ddl.match(/CREATE TABLE IF NOT EXISTS\s+(\w+)/i)?.[1] || 'table';
    if (!apply) {
      console.log(`[plan] CREATE TABLE IF NOT EXISTS ${name}`);
    } else {
      await pool.query(ddl);
      console.log(`[ok] ensured table ${name}`);
    }
  }

  if (!apply) {
    console.log('\nDry run complete. Re-run with --apply to execute migration.');
  }
} finally {
  await pool.end();
}
