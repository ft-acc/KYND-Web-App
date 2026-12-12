# The KYND Backend Defect Sweep — A Field Guide for Junior Developers

*How four "small" bugs were hiding behind each other, why the fix touched the date
handling, the query patterns, the indexes **and** the test harness — and why we did
not throw the backend away.*

---

## 1. TL;DR

| Commit | What it fixes |
| --- | --- |
| `399af93` | `LOWER(sp.city) = LOWER(?)` could never use an index → generated `city_key` column |
| `6cfa022` | Timestamps written as **UTC** into columns that hold **Singapore wall-clock**; plus date arithmetic done by MySQL one round-trip per loop iteration |
| `5aa6f94` | Catalog skill-tag lookups re-read three tables per job row → memoised |
| `556ef79` | The two DB test scripts could not run on MySQL 8 and their fixtures had drifted → disposable databases |

Verified with `node --test` (28/28), `tsc --noEmit`, and a production deploy to
`kyndpro.com`.

Nothing in the public API changed. Every route, every response shape, every URL is
the same. What changed is **when the numbers are right**, **how many queries it
takes to be right**, and **whether we can prove it**.

### The earlier half of the same day

The sweep was eight commits, not four. This guide dissects the last four because they
are the ones whose failure mode is invisible in a diff; the first four are structural
and performance work you can see while reviewing. All eight shipped together.

| Commit | What it does |
| --- | --- |
| `d79e4d0` | Consolidates the foundation into `src/core/*` (six files), de-duplicates helpers, splits the mega-routers into folders — 118 files, but net **−52 lines** |
| `28fa9cf` | Aligns three test scripts whose assertions encoded rules the code no longer had |
| `fa612dd` | `compression()`, `src/core/cache.ts`, the three hot-path indexes, storefront code-splitting |
| `dd63d05` | `optimizePhotoUpload()` re-encodes job photos to WebP ≤1600px; adds the storage report |

- **`d79e4d0` — the refactor that made the rest possible.** `config.ts`, `db.ts`,
  `session.ts`, `rateLimit.ts`, `cache.ts` and `values.ts` became the only place a
  shared rule lives, and the five biggest routers became ~20-line assemblers calling
  `register(router)` from subfolders. Subtle but critical: every part registers on the
  **same** `Router` instance, so mount paths and `router.stack` order are unchanged —
  the test scripts introspect `stack` by exact path, and `router.use(subRouter)` would
  have silently broken them. It also deleted two stale work-report markdown files that
  claimed things about the codebase that were no longer true.
- **`28fa9cf` — the same disease as §7.3.** Three scripts asserted referral and
  booking-reference behaviour the code had deliberately changed. Tests that fail for
  the wrong reason get skipped, and skipped tests stop being a safety net.
- **`fa612dd` — the performance half.** `compression()` on every response, the catalog
  read cached for `CATALOG_CACHE_SECONDS` (with `private, no-store` for admin, because
  those responses carry partner cost and markup), the three indexes that §5 depends on
  (`booking_occurrences (provider_id, scheduled_at)`, `service_providers (city, status)`,
  `(city_key, status)`), and a storefront split into lazy routes so the ~1.1MB Ionic
  chunk is no longer on the critical path. CSS is deliberately excluded from
  `manualChunks`: grouping the Ionic stylesheet there makes the entry import that chunk
  and Vite then preloads Ionic on every page.
- **`dd63d05` — the bytes that grow forever.** On-site job photos were being stored at
  camera resolution in a `MEDIUMBLOB`. `optimizePhotoUpload()` now re-encodes them to
  WebP capped at 1600px (typically 80–90% smaller; GIFs and anything it cannot shrink
  are stored untouched), and `scripts/report-image-storage.mjs` prints what is actually
  in the database — row/byte totals, the largest rows, and any text column holding an
  embedded `data:image/…;base64` value. It exists because a SQL client rendering a BLOB
  as base64 looks exactly like "we stored base64", and we needed to know which it was.

---

## 2. The symptoms a user would have reported

1. *"I created a city at 9am and the list says 1am."* — timestamps eight hours off.
2. *"The vendor Home page takes 4 seconds."* — hundreds of tiny queries per page.
3. *"Availability checks got slow as we added providers."* — full table scan on
   `service_providers` for every check and every auto-assignment.
4. *"I can't run the tests on my machine."* — `ER_CANT_REOPEN_TABLE` on MySQL 8, and
   even where they ran, the finance expectations asserted a fee the code no longer
   charged.

Four symptoms, one theme: **the code looked right but was semantically wrong in ways
no compiler catches.** You cannot review your way out of that class of bug — you have
to encode the rule somewhere (a helper, a generated column, a test) so the next person
cannot get it wrong.

---

## 3. First, the mental model: what is actually in a `DATETIME` column?

Read this twice; it explains most of the sweep.

```
Column type      : DATETIME      → no timezone is stored. Ever.
What we store    : Singapore wall-clock ("2026-12-11 09:15:00" = 9:15am in SG)
What MySQL returns: a bare string — no offset
What mysql2 gives : a JS Date built in *the process timezone*
What JSON gives   : an ISO string in UTC
```

Three timezones are in play, and the value is only correct if you know which one you
are holding at each step:

```
Browser (SGT user)  "2026-12-11 09:15"
   │
   ▼
API process (container TZ = UTC, usually)
   │  must write "2026-12-11 09:15"  ← SGT wall-clock text
   ▼
MySQL DATETIME      "2026-12-11 09:15"
   │  read back → mysql2 makes Date(2026-12-11T09:15Z)  ← WRONG zone
   ▼
JSON → "2026-12-11T09:15:00.000Z" → browser renders 17:15 SGT  ← off by 8h
```

The bug that bit us is one line, repeated in three files:

```ts
// ❌ WRONG — this is UTC, not Singapore time
const now = new Date().toISOString().slice(0, 19).replace("T", " ");
```

`toISOString()` is *defined* to be UTC. At 09:15 SGT it produces `01:15`. The row is
inserted, the API answers `201 Created`, and eight hours later someone notices the
audit trail is a lie.

```ts
// ✅ RIGHT — format in SGT, write wall-clock text
import { sgtDateTime } from "../core/values";
const now = sgtDateTime(new Date())!;
```

### Rule

> A `DATETIME` column gets **`sgtDateTime(date)`** when you write, **`parseSgt(...)`**
> when you read and need a `Date`, and **`DATE_FORMAT(col, '%Y-%m-%d %H:%i:%s')`**
> when the value must survive a round trip unchanged.

Corollary: never take "today" from `new Date().toISOString().slice(0, 10)`. Between
00:00 and 08:00 SGT that is **still yesterday**. That exact bug was live in
`routes/vendor/home.ts` (`today.date`) and is now
`sgtDateTime(new Date())!.slice(0, 10)`.

**Why not just set the container TZ to Asia/Singapore?** Because it fixes today and
breaks silently tomorrow — one base-image change, one CI runner, one `TZ=` typo and
every stored date shifts by eight hours with no error. Explicit helpers are boring,
and boring is the point.

**The one legitimate `toISOString()`:** `src/lib/occurrences.ts` parses a stored
wall-clock string as `Date.parse(\`${last_at}Z\`)` ("wall-clock milliseconds") and turns
the result back with `toISOString().slice(0, 19)`. That pair is correct precisely
because it is *self-consistent* — both halves pretend the wall clock is UTC, so the
offset cancels. The rule is not "never use `toISOString`"; it is "never let a real
timezone and a pretend one meet".

---

## 4. Defect #2: doing calendar maths in the database, in a loop

The vendor Money page builds eight weekly buckets. The old code asked MySQL for each
bucket boundary:

```ts
// ❌ 8 round trips to compute 8 dates you already know
for (let i = 7; i >= 0; i--) {
  const [[wk]] = await pool.query(`SELECT DATE_SUB(?, INTERVAL ? WEEK) AS ws`, [weekStart, i]);
  const ws = String(wk.ws).slice(0, 10);
  const we = (sgtDateTime(new Date(new Date(`${ws}T00:00:00+08:00`).getTime() + 7 * 86400000)) || '').slice(0, 10);
  ...
}
```

This is the classic **N+1**: one query for the list, then one per row. Two problems,
and the second is worse than the first:

1. Eight extra round trips per request (Home: four more, plus seven `DAYOFWEEK`
   calls). On a VPS over a local socket that is "just" 30ms; over a network it is
   seconds.
2. `new Date("2026-12-11")` is parsed as **UTC midnight**, then rendered in the
   process timezone — so the *label* and the *bucket* could disagree. Invisible until
   someone in another timezone opens the page.

Shifting a calendar date by whole days is timezone-free arithmetic. Do it in one
place:

```ts
// backend/db/src/routes/vendor/shared.ts
export function addDaysSgt(value: unknown, days: number): string {
  const raw = value instanceof Date ? sgtDateTime(value) || '' : String(value ?? '');
  const [y, m, d] = raw.slice(0, 10).split('-').map(Number);
  if (!y || !m || !d) return '';
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/** Day of week for an SGT wall-clock date (0 = Sunday, matching DAYOFWEEK-1). */
export function wallDow(value: unknown): number {
  const raw = value instanceof Date ? sgtDateTime(value) || '' : String(value ?? '');
  const [y, m, d] = raw.slice(0, 10).split('-').map(Number);
  if (!y || !m || !d) return 0;
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}
```

```ts
// ✅ one anchor query, then pure arithmetic
const [[forecastAnchor]] = await pool.query(
  `SELECT DATE_ADD(DATE_SUB(CURDATE(), INTERVAL WEEKDAY(CURDATE()) DAY), INTERVAL 7 DAY) AS next_monday`
);
for (let i = 0; i < 4; i++) {
  const weekStart = addDaysSgt(forecastAnchor.next_monday, 7 * i);
  const weekEnd = addDaysSgt(weekStart, 7);
  ...
}
```

Note the `Date.UTC(...)` + `getUTC*()` pairing: build the date in a zone you control,
read it back in the *same* zone. That is what makes `addDaysSgt` immune to the
server's `TZ`. `wallDow` also replaced a `DAYOFWEEK(...)` query per day.

The same commit fixed the labels. `new Date(weekStartI).toLocaleDateString('en-SG', …)`
was formatting a mysql2 `Date` (process timezone) with no `timeZone` option, so a
"week of 8 Dec" label could render as 7 Dec. Now:

```ts
export function shortLabel(d: string): string {
  return asSgtDate(d).toLocaleDateString('en-SG', { day: 'numeric', month: 'short', timeZone: 'Asia/Singapore' });
}
```

`asSgtDate` parses the bare string as `+08:00` and `timeZone: 'Asia/Singapore'` forces
the render. Both halves are needed; either alone still drifts.

### Rule

> If a date is only being **moved** (add days/weeks, next Monday, day-of-week), do it
> in JS with the shared helper. Only ask MySQL when the answer depends on data. Never
> mix: no `sgtDateTime(new Date(...))` chains in a loop, no `new Date('YYYY-MM-DD')`.

---

## 5. Defect #3: the index that could never be used

Roster matching looked like this:

```sql
-- ❌ sargable? no. The column is wrapped in a function.
SELECT ... FROM service_providers sp
 WHERE LOWER(sp.city) = LOWER(?) AND sp.status = 'active'
```

`LOWER(city)` is evaluated per row, so MySQL cannot seek an index on `city` — it
scans **every provider**, on every availability check and every auto-assignment. The
intent was right (city text is inconsistently cased and padded); the implementation
made the index unusable. This is called an *unsargable* predicate and it is the most
common SQL performance bug written by application developers.

Options we considered:

| Option | Verdict |
| --- | --- |
| Normalise `city` on write, compare with `=` | Needs a backfill **and** a write path nobody can bypass (imports, SQL clients, migrations). Rejected. |
| `LOWER(city) = LOWER(?)` + a functional index | Works on MySQL 8, but the DDL is easy to forget and covers exactly one expression. |
| **Generated column + plain equality** | ✅ Chosen. |

```sql
ALTER TABLE service_providers
  ADD COLUMN city_key VARCHAR(100) GENERATED ALWAYS AS (LOWER(TRIM(city))) STORED,
  ADD KEY idx_service_providers_city_key_status (city_key, status);
```

The predicate becomes `sp.city_key = LOWER(TRIM(?))`. The **right-hand side** may be
any expression you like — it is computed once — while the left side is a plain column
and the index is used.

Three lessons:

1. **A generated column is maintained by the database.** No write path can forget it,
   and there is no backfill: existing rows get their key the instant the column is
   created.
2. **Put the matching rule in one constant.** All roster lookups share
   `PROVIDER_CITY_MATCH` (`src/lib/providerSchedule.ts`), used by `/api/availability`,
   `POST /api/bookings` and the reassignment paths, so the call sites cannot drift.
3. **Schema changes gate the deploy.** The API throws `ER_BAD_FIELD_ERROR` the moment
   it runs against a database without `city_key`, so the migration runs **before** the
   new build, not after.

That is not theoretical — it happened during this deploy. Production had no
`city_key`, so we applied it first:

```bash
# on the VPS, BEFORE `docker compose up -d --build`
ALTER TABLE service_providers
  ADD COLUMN city_key VARCHAR(100) GENERATED ALWAYS AS (LOWER(TRIM(city))) STORED;
ALTER TABLE service_providers ADD KEY idx_service_providers_city_key_status (city_key, status);
```

(`backend/db/scripts/migrate-provider-city-key.mjs` is the supported path: it reports,
then `--apply` runs the same statements, idempotently.)

---

## 6. Defect #4: the same three catalog tables, once per row

`skillRequirementsForJob()` decides whether a worker is qualified for a job. It is
called **per job row** — vendor job lists, offer lists, assignment pickers. Inside, it
resolved service names to skill tags by reading the catalog:

```ts
// ❌ runs per job row; canonicalSkillTags() alone unions three tables
const [rows] = await db.query(
  `SELECT name FROM catalog_services
    UNION SELECT name FROM catalog_subcategories
    UNION SELECT name FROM catalog_categories`
);
```

A page with 80 rows issued hundreds of queries for data that changes only when an
admin edits the catalog. The fix reuses the cache that already existed for
`GET /api/catalog/services` (`src/core/cache.ts`), so there is one caching mechanism,
not two:

```ts
let tagCache: TtlCache<string[]> | null = null;
let tagCacheSeconds = -1;

function catalogCacheSeconds(): number {
  return envInt('CATALOG_CACHE_SECONDS', 30, 0, 600);   // 0 = always fresh
}

// The TTL is re-read on every call (config must not be pinned at import time), so a
// changed CATALOG_CACHE_SECONDS rebuilds the store instead of keeping the old window.
function skillTagCache(): TtlCache<string[]> {
  const seconds = catalogCacheSeconds();
  if (!tagCache || tagCacheSeconds !== seconds) {
    tagCache = ttlCache<string[]>(seconds * 1000, 512);
    tagCacheSeconds = seconds;
  }
  return tagCache;
}

const cacheable = (db: unknown): boolean => db === pool;
```

Three details that are easy to get wrong and worth copying:

1. **Never cache a transaction.** `cacheable(db)` is `db === pool`. A caller that
   passes its own `PoolConnection` wants *its* view — including uncommitted rows — so
   those reads go straight to MySQL. Caching them would leak half-finished state into
   the process-wide cache.
2. **Copy on read.** `return [...await cached(...)]` — the cache hands out its own
   array, and a caller that `push`es to it would corrupt the cache for everyone.
3. **Re-read the env per call.** The house rule is that nothing reads `process.env` at
   import time (dotenv runs after the module graph is evaluated). The
   `tagCacheSeconds !== seconds` guard honours that, and it makes
   `CATALOG_CACHE_SECONDS=0` in a test genuinely disable caching.

### Rule

> Before adding a `Map` for caching, look at `src/core/cache.ts`. Before adding a query
> inside a loop, ask whether the loop is over rows you just fetched — if so, fetch the
> lookup table once and join in memory.

---

## 7. Defect #5: the tests that could not run, and the tests that lied

This is the part juniors skip, and it is the part that lets the other four bugs exist.

### 7.1 `ER_CANT_REOPEN_TABLE`

Both DB scripts (`scripts/test-provider-assignment.mjs`,
`scripts/test-vendor-finance.mjs`) built their fixtures in `CREATE TEMPORARY TABLE`.
That worked for simple cases on older engines, but MySQL 8 rejects any statement that
references the **same** temporary table twice:

```
ERROR 1137 (HY000): Can't reopen table: 'bookings'
```

The schedule and assignment queries legitimately self-join `bookings` and
`booking_occurrences`, so the tests could not run against the engine we actually
deploy on. A test suite that cannot run is not a safety net; it is a rumour.

### 7.2 The fix: a disposable database, not a monkeypatch

The old approach stubbed `pool.query` / `pool.getConnection` so the app's helpers would
hit the fixtures. That misses every helper that opens its **own** connection or
transaction (`completeNextOccurrence`) or takes a MySQL named lock
(`runVendorPayoutBatch`) — exactly the code the finance test exists to cover.

The new approach gives the process a real, empty schema:

```js
// create the scratch schema with a plain connection (no app code involved)
const conn = await mysql.createConnection({ host, port, user, password, dateStrings: true });
const dbName = `test_provider_assignment_${process.pid}_${Date.now()}`;
await conn.query(`CREATE DATABASE \`${dbName}\``);

// point the *lazy* pool at it BEFORE the app opens a connection
process.env.MYSQL_DATABASE = dbName;
```

`src/core/db.ts` builds its pool lazily and rebuilds it when the config changes, so
setting `MYSQL_DATABASE` before the first `pool.getConnection()` redirects **every**
module — including the ones that grab their own connection — with zero monkeypatching.

Teardown is `conn.release()` → `pool.end()` → `DROP DATABASE` → `connection.end()`.
No leftover schema, no fixture rows in the app database, and the script needs only
`CREATE DATABASE` permission.

### 7.3 The fixtures had drifted, and the expectations were wrong

Once the finance test actually ran, it failed — and both failures were real signals:

- `priceOrder()` joins `catalog_categories` and `catalog_subcategories` and reads
  `is_addon` / `office_pricing` / `house_pricing`. The old fixtures never created those
  tables, so the test had been asserting against a catalog shape that no longer existed.
- The expectations encoded a **15% platform fee** that `vendorFinance` / `pricing` no
  longer apply. The approved vendor rate *is* the vendor's earnings:

```ts
// vendorAmounts(price) — no platform fee deduction
{ gross: price, feePct: 0, fee: 0, net: price }
```

Hence `quote {gross: 80, net: 80}`, payouts `120` / `90`, weekly total `200`. The old
numbers were not "close enough to fix by loosening the assertion" — they described a
business rule we had already changed.

> When a test fails after a refactor, decide **which** one is wrong: the code or the
> expectation. Never the assertion operator.

### 7.4 Running them

```bash
cd backend/db
npm run build                      # the scripts import ../dist/core/db
node --test scripts/test-provider-assignment.mjs scripts/test-vendor-finance.mjs
# tests 28 / pass 28 / fail 0
```

They read `MYSQL_HOST` / `MYSQL_PORT` / `MYSQL_USER` / `MYSQL_PASSWORD` and need
`CREATE DATABASE` permission. On Windows, pass env vars through
`cmd /c "set X=1&& …"`; PowerShell `$env:` does not always reach the child process.

---

## 8. So why did we "rewrite the backend"?

We didn't. And it is worth being precise about that, because "let's rewrite the
backend" is the most expensive sentence in software.

What we rewrote was **the parts that were wrong**, in place:

| Area | Change | Files touched |
| --- | --- | --- |
| Time handling | UTC writes → `sgtDateTime`; new `addDaysSgt` / `wallDow` / `shortLabel` | 6 |
| Query shape | per-iteration date SQL → one anchor query + arithmetic | 3 routes |
| Indexing | `LOWER(city)` → generated `city_key` + `PROVIDER_CITY_MATCH` | 5 |
| Caching | per-row catalog reads → `ttlCache` with transaction bypass | 1 |
| Test harness | temporary tables + stubs → disposable databases | 2 scripts |

No route was renamed, no response shape changed, no ORM was introduced, no framework
replaced. The Express app stayed a plain Express app, because that structure is a
feature: `src/core/*` is six files that every route depends on, and that is exactly
where an invariant like "DATETIME means SGT wall-clock" belongs.

### Why a full rewrite was rejected

1. **Five frontends depend on the exact JSON.** Storefront, admin, provider, vendor and
   superadmin all read these endpoints. A rewrite is a simultaneous breaking change to
   five consumers with no versioned API to absorb it.
2. **It is live.** Real bookings, real payouts, real partners. A rewrite would need a
   dual-write/dual-read window — weeks of risk to fix bugs that were each one commit.
3. **The bugs were local, not architectural.** None of them was caused by the app's
   shape. Each was a wrong primitive used in the right place: a UTC formatter, a loop
   asking the database to do arithmetic, an index the planner could not use, a lookup
   repeated per row, a fixture that no longer matched the schema. Replacing the
   architecture would have reproduced all five.
4. **There was no safety net.** The DB tests did not run. Rewriting without tests means
   rewriting without a way to know you finished. Fixing the harness first (§7) is what
   made the rest safe to touch — that ordering was deliberate.

### What we changed instead: encode the rule

Every fix moved a rule from "everyone remembers" to "the code cannot do it wrong":

- one helper for writing timestamps (`sgtDateTime`) instead of six copies of `toISOString`;
- one constant for the city match (`PROVIDER_CITY_MATCH`) instead of four predicates;
- a **generated** column instead of a normalisation convention;
- one cache module (`src/core/cache.ts`) instead of a new `Map` per endpoint;
- `AGENTS.md` documents each invariant next to the feature it protects, so the next
  developer reads it before writing the same bug.

That is the real output of this sweep: not "we fixed five bugs", but "five classes of
bug are now hard to reintroduce".

---

## 9. The deploy we actually ran

Production is a Contabo VPS running the Docker stack at `https://kyndpro.com`
(`DEPLOYMENT_DOCKER.md`), repo at `/var/www/KYND-Web-App`.

```bash
# 1. ship the code
git pull --ff-only                      # 0682cc7 → 556ef79

# 2. schema BEFORE the new build — the API 500s on a DB without city_key
ALTER TABLE service_providers
  ADD COLUMN city_key VARCHAR(100) GENERATED ALWAYS AS (LOWER(TRIM(city))) STORED;
ALTER TABLE service_providers ADD KEY idx_service_providers_city_key_status (city_key, status);
ALTER TABLE service_providers ADD KEY idx_service_providers_city_status (city, status);
ALTER TABLE booking_occurrences ADD KEY idx_occurrence_provider (provider_id, scheduled_at);

# 3. rebuild + restart
docker compose --env-file .env.docker up -d --build

# 4. verify
curl -I https://kyndpro.com/                       # 200
curl -I https://kyndpro.com/api/catalog/services   # 200 + JSON
docker compose logs backend --tail 20              # no ER_BAD_FIELD_ERROR / TypeError
```

Result: storefront, `/admin/`, `/provider/`, `/vendor/`, `/superadmin/login` and
`/api/catalog/services` all 200; backend booted clean (only the pre-existing
"Airwallex keys unset → card payments 503" notice).

**The ordering in step 2 is not optional.** `git pull` + rebuild without the column
would have taken every availability check and every booking insert down with
`ER_BAD_FIELD_ERROR`. Any commit that reads a column the database may not have is a
*two-phase* deploy: migrate, then build.

---

## 10. Review checklist for the next backend change

- [ ] **Timestamps:** writing with `sgtDateTime(...)`, reading with `parseSgt(...)`,
      using `DATE_FORMAT` when a date must round-trip. No `toISOString()` on a
      `DATETIME` path, no `new Date('YYYY-MM-DD')`.
- [ ] **"Today":** `sgtDateTime(new Date())!.slice(0, 10)` — not
      `toISOString().slice(0, 10)`.
- [ ] **Loops:** does anything inside a `for`/`map` hit the database? If the loop is over
      rows I already fetched, join in memory; if I need one anchor value, query once.
- [ ] **Indexes:** is an indexed column wrapped in `LOWER()`/`DATE()`/`IFNULL()`? Make it
      sargable — generated column, stored normalised value, or compare the other way
      round.
- [ ] **Shared rules:** used `PROVIDER_CITY_MATCH`, `roundMoney`/`money`, `slugify`,
      `safeJson` from `src/core/values.ts` instead of re-declaring them?
- [ ] **Caching:** does this endpoint need `src/core/cache.ts`, and does it skip the cache
      when it runs inside a transaction?
- [ ] **Config:** is `process.env` read inside a function (never at import time)?
- [ ] **Schema:** does the new code read a column/table that might not exist yet? Then the
      migration runs first, and the PR says so.
- [ ] **Tests:** do the DB scripts still pass (`node --test scripts/*.mjs`)? Did I change a
      *business rule*? Then the expectation changes **with** the code, in the same commit.
- [ ] **Docs:** does `AGENTS.md` still describe reality? If the rule is new, write it down
      next to the feature it protects.

---

## 11. How this differs from the `KYND-Web-App (Suraksha's original codebase)` checkout

There is a second copy of this project on the same machine:
`D:\KYND-Web-App (Suraksha' original codebase)`. Same lineage, same four SPAs, same API. For the sake of this document we will call it as __odler. It is
simply an **old checkout**: HEAD `68f213c` *"Merge kynd-web/main into main"*, 3 Oct
2026, **53 commits behind** the tree this guide describes (384 files changed,
+49,481 / −7,833 between the two).

Treat it as an archive. Do not copy code out of it, do not deploy it, and do not run
the migrations from it.

| Area | `__odler` (`68f213c`, Oct 3) | Here (`5337d00`, Dec 11) |
| --- | --- | --- |
| Foundation | `src/http/{cors,session}.ts`, `src/lib/mysql.ts`, `src/lib/sgt.ts`, one ad-hoc `authRateLimit` inside `routes/auth.ts` | `src/core/{config,db,session,rateLimit,cache,values}.ts`, every env read lazily, shared rate-limit policies |
| Routes | 27 flat files, mega-routers | 30 files, five of them folders registering on the same `Router` |
| Schema | `db.sql` 766 lines **plus** four loose dumps at the repo root (`db_new.sql`, `new__db.sql`, `urban_service.sql`, `urban_service (15).sql`) | one `db.sql`, 1,557 lines, schema only, guarded migrations at the bottom |
| Indexes | none for the hot paths — `city_key` does not exist | generated `city_key` + three hot-path indexes (§5) |
| Time writes | **9** × `toISOString().slice(0, 19)` writing UTC into wall-clock columns | 1, the deliberate wall-clock-ms pair in §3 |
| Tests | 2 operational scripts (`create-admin`, `set-provider-password`), no `test` script in `package.json` | 19 `test-*.mjs` suites (§7) |
| Performance | no `compression()`, no `ttlCache()`, no `optimizePhotoUpload()` | all three present |
| Apps | storefront, admin, provider, superadmin | + `vendor/` Partner OS |
| Rendering | SPA only — no `server-ssr.mjs` | streaming SSR prerender (`src/entry-server.jsx`) |
| Docs | `AGENTS.md`, 157 lines | 466 lines |
| Working tree | 5 uncommitted edits (`mysql.ts`, `docker-compose.yml`, two `BookingMessaging.jsx`, `useUnreadMessages.js`) | clean |

The interesting part is not "the old one is worse". It is **which of these are the same
defect**: §3's bug is alive nine times in that tree, §5's column is missing entirely,
§7's harness does not exist. That is why the sweep was a diff against *behaviour*, not
a diff against the other folder.

Two traps worth knowing:

1. **The old tree has edits that were never committed** — the five modified files above.
   Fixing something there produces work that dies with the folder, and nobody can
   review it. If a fix is needed, it belongs here, in a commit.
2. **Both folders share history but not remotes.** `origin` in `__odler` points at
   `suraksha2/KYND-Web-App`; here it points at `ft-acc/KYND-Web-App`. A `git push` from
   the wrong window pushes to the wrong repository.

You almost never need to open it. `git show 68f213c:backend/db/src/lib/mysql.ts` from
this repo prints any old file, at any commit, without the stale folder being involved.

---

## 12. What to read next


- `AGENTS.md` — the living spec: API layout, SGT rules, recurring bookings, vendor
  finance, deploy notes.
- `backend/db/src/core/values.ts` — `sgtDateTime`, `parseSgt`, `money`, `roundMoney`,
  `slugify`, `safeJson`. Every one of these exists because something was duplicated.
- `backend/db/src/core/db.ts` — the single lazy pool, `query` / `one` / `exec` / `tx` /
  `withLock`.
- `backend/db/src/core/cache.ts` — `ttlCache()` / `cached()`.
- `backend/db/scripts/test-provider-assignment.mjs` — a worked example of the disposable
  database pattern.
- The `D:\KYND-Web-App__odler` folder is an **archive** of the same product, 53 commits
  behind (§11). Read it never; `git show 68f213c:<path>` it whenever you need history.

*Sweep completed 2026-12-11 — 8 commits, 137 files, 28/28 tests, deployed to
`kyndpro.com`.*





