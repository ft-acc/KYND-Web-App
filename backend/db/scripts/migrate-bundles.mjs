#!/usr/bin/env node
/**
 * Idempotent MySQL 8 migration for occasion bundles, campaigns and quotations:
 *  - tables: campaigns, bundles, bundle_items, bundle_suggestions,
 *            campaign_redemptions, bundle_requests, booking_quotes
 *  - bookings: bundle_id, bundle_slug, campaign_code, booking_fee,
 *              booking_fee_paid_at, bundle_discount, quote_total,
 *              quote_expires_at, quote_accepted_at
 *
 * Usage (from backend/db):
 *   node scripts/migrate-bundles.mjs          # report only
 *   node scripts/migrate-bundles.mjs --apply  # create tables / columns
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
  ['bookings', 'bundle_id', 'INT NULL'],
  ['bookings', 'bundle_slug', 'VARCHAR(80) NULL'],
  ['bookings', 'campaign_code', 'VARCHAR(40) NULL'],
  ['bookings', 'booking_fee', 'DECIMAL(10,2) NOT NULL DEFAULT 0'],
  ['bookings', 'booking_fee_paid_at', 'DATETIME NULL'],
  ['bookings', 'bundle_discount', 'DECIMAL(10,2) NOT NULL DEFAULT 0'],
  ['bookings', 'quote_total', 'DECIMAL(10,2) NULL'],
  ['bookings', 'quote_expires_at', 'DATETIME NULL'],
  ['bookings', 'quote_accepted_at', 'DATETIME NULL'],
];

// Declaration order matters: bundles references campaigns, and the rest
// reference bundles / bookings.
const TABLES = [
  `CREATE TABLE IF NOT EXISTS campaigns (
     id INT AUTO_INCREMENT PRIMARY KEY,
     code VARCHAR(40) NOT NULL UNIQUE,
     name VARCHAR(120) NOT NULL,
     kind ENUM('bundle','coupon') NOT NULL DEFAULT 'coupon',
     discount_pct DECIMAL(5,2) NULL,
     discount_amount DECIMAL(10,2) NULL,
     starts_at DATETIME NULL,
     ends_at DATETIME NULL,
     max_redemptions INT NULL,
     redemption_count INT NOT NULL DEFAULT 0,
     status ENUM('draft','live','ended') NOT NULL DEFAULT 'draft',
     created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
     updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
   ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
  `CREATE TABLE IF NOT EXISTS bundles (
     id INT AUTO_INCREMENT PRIMARY KEY,
     slug VARCHAR(80) NOT NULL UNIQUE,
     name VARCHAR(120) NOT NULL,
     tagline VARCHAR(180),
     description TEXT,
     occasion VARCHAR(60) NOT NULL,
     hero_image VARCHAR(255),
     hero_image_focus VARCHAR(20),
     card_image VARCHAR(255),
     icon VARCHAR(40),
     accent_color VARCHAR(20),
     discount_pct DECIMAL(5,2) NOT NULL DEFAULT 15.00,
     min_services TINYINT NOT NULL DEFAULT 2,
     is_promotional TINYINT NOT NULL DEFAULT 0,
     campaign_id INT NULL,
     status ENUM('draft','live','archived') NOT NULL DEFAULT 'draft',
     sort_order INT NOT NULL DEFAULT 0,
     created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
     updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
     KEY idx_bundles_status_sort (status, sort_order),
     KEY idx_bundles_occasion (occasion, status),
     FOREIGN KEY (campaign_id) REFERENCES campaigns(id) ON DELETE SET NULL
   ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
  `CREATE TABLE IF NOT EXISTS bundle_items (
     id INT AUTO_INCREMENT PRIMARY KEY,
     bundle_id INT NOT NULL,
     catalog_service_id INT NULL,
     subcategory_id INT NULL,
     label VARCHAR(140),
     note VARCHAR(255),
     is_required TINYINT NOT NULL DEFAULT 0,
     is_optional TINYINT NOT NULL DEFAULT 1,
     default_qty TINYINT NOT NULL DEFAULT 1,
     max_qty TINYINT NOT NULL DEFAULT 1,
     sort_order INT NOT NULL DEFAULT 0,
     UNIQUE KEY uniq_bundle_service (bundle_id, catalog_service_id),
     KEY idx_bundle_items_bundle (bundle_id, sort_order),
     FOREIGN KEY (bundle_id) REFERENCES bundles(id) ON DELETE CASCADE,
     FOREIGN KEY (catalog_service_id) REFERENCES catalog_services(id) ON DELETE CASCADE,
     FOREIGN KEY (subcategory_id) REFERENCES catalog_subcategories(id) ON DELETE SET NULL
   ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
  `CREATE TABLE IF NOT EXISTS bundle_suggestions (
     id INT AUTO_INCREMENT PRIMARY KEY,
     bundle_id INT NOT NULL,
     addon_id INT NULL,
     catalog_service_id INT NULL,
     label VARCHAR(140) NOT NULL,
     note VARCHAR(255),
     discount_pct DECIMAL(5,2) NULL,
     sort_order INT NOT NULL DEFAULT 0,
     KEY idx_bundle_suggestions_bundle (bundle_id, sort_order),
     FOREIGN KEY (bundle_id) REFERENCES bundles(id) ON DELETE CASCADE
   ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
  `CREATE TABLE IF NOT EXISTS campaign_redemptions (
     id INT AUTO_INCREMENT PRIMARY KEY,
     campaign_id INT NOT NULL,
     user_id INT NULL,
     booking_id INT NULL,
     amount DECIMAL(10,2) NOT NULL DEFAULT 0,
     redeemed_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
     UNIQUE KEY uniq_campaign_booking (campaign_id, booking_id),
     FOREIGN KEY (campaign_id) REFERENCES campaigns(id) ON DELETE CASCADE
   ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
  `CREATE TABLE IF NOT EXISTS bundle_requests (
     id INT AUTO_INCREMENT PRIMARY KEY,
     ref VARCHAR(40) NOT NULL UNIQUE,
     user_id INT NULL,
     bundle_id INT NULL,
     bundle_slug VARCHAR(80) NULL,
     occasion VARCHAR(60) NULL,
     contact_name VARCHAR(255) NOT NULL,
     contact_phone VARCHAR(20) NOT NULL,
     contact_email VARCHAR(255) NULL,
     contact_city VARCHAR(100) NOT NULL,
     contact_pincode VARCHAR(20) NOT NULL,
     preferred_from DATETIME NULL,
     preferred_to DATETIME NULL,
     household JSON,
     selected_services JSON,
     notes TEXT,
     status ENUM('new','contacted','quoted','converted','closed') NOT NULL DEFAULT 'new',
     booking_id INT NULL,
     created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
     updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
     KEY idx_bundle_requests_status (status, created_at),
     FOREIGN KEY (bundle_id) REFERENCES bundles(id) ON DELETE SET NULL,
     FOREIGN KEY (booking_id) REFERENCES bookings(id) ON DELETE SET NULL
   ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
  `CREATE TABLE IF NOT EXISTS booking_quotes (
     id INT AUTO_INCREMENT PRIMARY KEY,
     booking_id INT NOT NULL,
     version INT NOT NULL DEFAULT 1,
     items JSON NOT NULL,
     subtotal DECIMAL(10,2) NOT NULL,
     bundle_discount DECIMAL(10,2) NOT NULL DEFAULT 0,
     campaign_discount DECIMAL(10,2) NOT NULL DEFAULT 0,
     booking_fee DECIMAL(10,2) NOT NULL DEFAULT 0,
     total DECIMAL(10,2) NOT NULL,
     notes TEXT,
     status ENUM('sent','accepted','declined','expired','superseded') NOT NULL DEFAULT 'sent',
     expires_at DATETIME NULL,
     sent_at DATETIME NULL,
     accepted_at DATETIME NULL,
     created_by VARCHAR(120) NULL,
     created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
     UNIQUE KEY uniq_booking_quote_version (booking_id, version),
     FOREIGN KEY (booking_id) REFERENCES bookings(id) ON DELETE CASCADE
   ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
];

try {
  const dbName = process.env.MYSQL_DATABASE || process.env.DB_NAME || 'urban_service';

  for (const ddl of TABLES) {
    const name = ddl.match(/CREATE TABLE IF NOT EXISTS\s+(\w+)/i)?.[1] || 'table';
    const [existing] = await pool.query(
      `SELECT 1 FROM information_schema.TABLES
        WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? LIMIT 1`,
      [dbName, name]
    );
    if (existing.length) {
      console.log(`[ok] table ${name} exists`);
      continue;
    }
    if (!apply) {
      console.log(`[plan] CREATE TABLE IF NOT EXISTS ${name}`);
    } else {
      await pool.query(ddl);
      console.log(`[created] table ${name}`);
    }
  }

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

  if (apply) {
    for (const [label, sql] of [
      ['bundles', 'SELECT COUNT(*) AS n FROM bundles'],
      ['bundle_items', 'SELECT COUNT(*) AS n FROM bundle_items'],
      ['campaigns', 'SELECT COUNT(*) AS n FROM campaigns'],
      ['bundle_requests', 'SELECT COUNT(*) AS n FROM bundle_requests'],
    ]) {
      const [rows] = await pool.query(sql);
      console.log(`[count] ${label}: ${rows[0]?.n ?? 0}`);
    }
  } else {
    console.log('\nDry run complete. Re-run with --apply to execute migration.');
  }
} finally {
  await pool.end();
}

