// npm run build && node scripts/migrate-provider-city-key.mjs [--apply]
//
// Roster matching used to compare `LOWER(sp.city) = LOWER(?)`, which cannot use
// an index because the column is wrapped in a function. The API now compares the
// generated `city_key` column instead, so this column and its index must exist
// BEFORE that build is deployed — until then every availability check and
// booking insert fails with ER_BAD_FIELD_ERROR. Idempotent: safe to re-run, and
// without --apply it only reports.
import { createRequire } from 'node:module';
import dotenv from 'dotenv';

dotenv.config({ path: '.env.local' });
dotenv.config({ path: '.env' });
const require = createRequire(import.meta.url);
const pool = require('../dist/core/db').default;
const apply = process.argv.includes('--apply');

const COLUMN_SQL = 'ALTER TABLE service_providers '
  + 'ADD COLUMN city_key VARCHAR(100) GENERATED ALWAYS AS (LOWER(TRIM(city))) STORED';
const INDEX_SQL = 'ALTER TABLE service_providers '
  + 'ADD KEY idx_service_providers_city_key_status (city_key, status)';

const count = async (sql) => {
  const [rows] = await pool.query(sql);
  return Number(rows?.[0]?.n || 0);
};

try {
  const hasColumn = await count(
    `SELECT COUNT(*) AS n FROM information_schema.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'service_providers'
        AND COLUMN_NAME = 'city_key'`
  ) > 0;
  const hasIndex = await count(
    `SELECT COUNT(*) AS n FROM information_schema.STATISTICS
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'service_providers'
        AND INDEX_NAME = 'idx_service_providers_city_key_status'`
  ) > 0;

  console.log(`[city-key] column service_providers.city_key: ${hasColumn ? 'present' : 'MISSING'}`);
  console.log(`[city-key] index idx_service_providers_city_key_status: ${hasIndex ? 'present' : 'MISSING'}`);

  // Providers whose stored city is not already lower-case/trimmed are the reason
  // the match has to be case-insensitive; the generated key handles them without
  // rewriting any row.
  const mixedCase = await count(
    `SELECT COUNT(*) AS n FROM service_providers
      WHERE city <> LOWER(TRIM(city))`
  );
  const total = await count('SELECT COUNT(*) AS n FROM service_providers');
  console.log(`[city-key] providers: ${total}, with non-normalised city text: ${mixedCase}`);

  if (hasColumn && hasIndex) {
    console.log('[city-key] schema already up to date; nothing to do');
  } else if (!apply) {
    console.log('[city-key] read-only run; re-run with --apply to create the missing pieces');
  } else {
    if (!hasColumn) {
      await pool.query(COLUMN_SQL);
      console.log('[city-key] added column city_key');
    }
    if (!hasIndex) {
      await pool.query(INDEX_SQL);
      console.log('[city-key] added index idx_service_providers_city_key_status');
    }
    const [keys] = await pool.query(
      `SELECT COUNT(*) AS total, COUNT(DISTINCT city_key) AS cities FROM service_providers`
    );
    console.log(`[city-key] done: ${keys[0].total} providers across ${keys[0].cities} distinct cities`);
  }
} catch (error) {
  const code = error?.code || error?.errors?.[0]?.code;
  const hint = code === 'ECONNREFUSED' || code === 'ER_ACCESS_DENIED_ERROR'
    ? ' — check the MYSQL_* values in backend/db/.env (or .env.local) and that MySQL is running'
    : '';
  console.error(`[city-key] ${code || error?.message || error}${hint}`);
  process.exitCode = 1;
} finally {
  await pool.end();
}
