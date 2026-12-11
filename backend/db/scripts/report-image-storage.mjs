// Read-only report: where the database bytes actually live, and whether any
// image is stored as base64 text instead of binary.
//
//   npm run build && node scripts/report-image-storage.mjs
//
// The app never writes base64: uploads are multipart, validated by magic bytes
// and inserted into images.data (MEDIUMBLOB). A SQL client that renders BLOBs as
// base64 therefore looks like "base64 in the database" even though the column
// holds raw bytes — this script proves which one you are looking at.
import { createRequire } from 'node:module';
import dotenv from 'dotenv';

dotenv.config({ path: '.env.local' });
dotenv.config({ path: '.env' });

const require = createRequire(import.meta.url);
const pool = require('../dist/core/db').default;

const mb = (bytes) => `${(Number(bytes || 0) / 1024 / 1024).toFixed(2)} MB`;

async function hasImagesTable() {
  const [[row]] = await pool.query(
    `SELECT COUNT(*) AS n FROM information_schema.TABLES
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'images'`
  );
  return Number(row.n) > 0;
}

async function imageTotals() {
  const [[totals]] = await pool.query(
    // `rows` is a reserved word in MySQL 8, so the count alias is image_rows.
    `SELECT COUNT(*) AS image_rows,
            COALESCE(SUM(size_bytes), 0) AS bytes,
            COALESCE(SUM(filename LIKE 'job-%' OR filename LIKE 'visit-%'), 0) AS private_rows,
            COALESCE(SUM(CASE WHEN filename LIKE 'job-%' OR filename LIKE 'visit-%'
                              THEN size_bytes ELSE 0 END), 0) AS private_bytes
       FROM images`
  );
  console.log('\n== images table ==');
  console.log(`rows: ${totals.image_rows} (${totals.private_rows} private job/visit)`);
  console.log(`stored bytes: ${mb(totals.bytes)} (${mb(totals.private_bytes)} private)`);

  const [largest] = await pool.query(
    'SELECT filename, mime_type, size_bytes FROM images ORDER BY size_bytes DESC LIMIT 10'
  );
  console.log('\nlargest 10:');
  for (const row of largest) {
    console.log(`  ${mb(row.size_bytes).padStart(9)}  ${row.mime_type.padEnd(12)} ${row.filename}`);
  }
}

// Anything whose first bytes are "data:image" is a base64 data URI written by
// hand or by an old tool — the upload routes can never produce one.
async function base64Images() {
  console.log('\n== base64 check ==');
  if (await hasImagesTable()) {
    const [[blobHits]] = await pool.query(
      // Compare the blob bytes directly: CAST(data AS CHAR) can fail on
      // non-UTF8 image bytes, and a real photo is not valid utf8mb4.
      "SELECT COUNT(*) AS n FROM images WHERE data LIKE 'data:image%'"
    );
    console.log(`images.data rows starting with 'data:image': ${blobHits.n}`);
  } else {
    console.log("images.data: table missing, nothing to check");
  }

  const [columns] = await pool.query(
    `SELECT TABLE_NAME AS t, COLUMN_NAME AS c, DATA_TYPE AS d
       FROM information_schema.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE()
        AND DATA_TYPE IN ('char', 'varchar', 'text', 'mediumtext', 'longtext')
      ORDER BY TABLE_NAME, COLUMN_NAME`
  );
  let hits = 0;
  for (const col of columns) {
    const sql = `SELECT COUNT(*) AS n FROM \`${col.t}\` WHERE \`${col.c}\` LIKE '%data:image/%base64%'`;
    try {
      const [[row]] = await pool.query(sql);
      if (row.n > 0) {
        hits += 1;
        console.log(`  ${col.t}.${col.c}: ${row.n} value(s) contain an embedded base64 image`);
      }
    } catch {
      // A column may be unreadable for this account (view/permission); skip it.
    }
  }
  if (!hits) console.log('no text column anywhere holds an embedded base64 image');
}

async function tableSizes() {
  const [rows] = await pool.query(
    `SELECT TABLE_NAME AS t,
            DATA_LENGTH AS d,
            INDEX_LENGTH AS i,
            TABLE_ROWS AS r
       FROM information_schema.TABLES
      WHERE TABLE_SCHEMA = DATABASE()
      ORDER BY DATA_LENGTH DESC
      LIMIT 10`
  );
  console.log('\n== largest tables (data / index / approx rows) ==');
  for (const row of rows) {
    console.log(`  ${mb(row.d).padStart(9)}  ${mb(row.i).padStart(9)}  ${String(row.r ?? 0).padStart(8)}  ${row.t}`);
  }
}

async function main() {
  // A database that predates the images table (or a fresh schema) must still
  // produce the rest of the report instead of dying on the first query.
  if (await hasImagesTable()) await imageTotals();
  else console.log('\n== images table ==\nmissing — nothing stored through /api/images/upload yet');
  await base64Images();
  await tableSizes();
  console.log('');
}

main()
  .catch((err) => {
    const code = err?.code || err?.errors?.[0]?.code;
    const hint = code === 'ECONNREFUSED' || code === 'ER_ACCESS_DENIED_ERROR'
      ? ' — check the MYSQL_* values in backend/db/.env (or .env.local) and that MySQL is running'
      : '';
    console.error(`[report-image-storage] ${code || ''} ${err?.sqlMessage || err?.message || err}${hint}`.trim());
    process.exitCode = 1;
  })
  .finally(() => pool.end());
