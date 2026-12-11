# The Backend Defect Sweep

*A story about five bugs that were hiding behind each other — written for whoever
inherits this codebase next.*

---

## Before we start

This is not a changelog and it is not a pull-request description. It is the
explanation I wish someone had handed me: what was actually wrong in the KYND
backend, why it was wrong, how we found it, what we changed, what we measured
afterwards, and why we did **not** throw the thing away and start again.

It covers one working day — 11 December 2026 — in which eight commits went to
`main` and then to production at `kyndpro.com`. Four of those commits were
plumbing, and they are described in chapter 8. The other four were bug fixes, and
each of them took longer to *understand* than to *write*. That ratio is the whole
lesson.

Read it in order if you can. Chapter 2 sets up the mental model that makes
chapters 3 to 6 obvious, and chapter 7 is the argument against the rewrite
everybody wanted. If you only have ten minutes, read chapter 2 and chapter 11
(the checklist) and come back later.

One warning about tone: I am going to be blunt about the code that was there
before, including code I wrote. That is not blame. Every one of these bugs was
written by someone who was moving fast and reading the diff, not the semantics —
which is exactly what you will be doing next week. The point of the story is that
these particular mistakes are invisible to review, so the only real defence is to
put the rule somewhere a machine enforces.

---

## 1. The morning it went wrong

The first report was small and slightly funny. A city had been created in the
admin console at 9am, and the list showed 1am. Not the wrong day — the wrong
hour, consistently, eight hours early. Somebody sent a screenshot with "lol
timezone" and we all moved on to something more interesting.

Then the second report: the vendor Home page took about four seconds to load.
Not always, and not for everyone, but reliably for the vendors with the most
work. Four seconds is the point where a dashboard stops being a dashboard.

The third was from the sales side, which is never a good sign: availability
checks had "got slower" as more providers were added. Nobody could point at a
number, only at a feeling. But the feeling was right, and it was getting worse
in a way that had nothing to do with traffic and everything to do with data
volume.

And the fourth was mine. I tried to run the test scripts on a clean machine and
they exploded:

```
Error: ER_CANT_REOPEN_TABLE: Can't reopen table: 'bookings'
```

Which is a strange thing to be told by your own test suite. Worse: on the machine
where they *did* run, two of the finance tests were passing for a reason that
turned out to be false — they asserted a 15% platform fee that the code had
stopped charging months earlier. So we had tests that could not run, and tests
that lied when they did.

Four symptoms. Four unrelated-looking causes. What they had in common is the
thing worth writing down: **the code looked right.** Every one of them compiled,
reviewed, passed lint if we had had lint, and returned plausible JSON. Nothing
threw an exception. The values were just wrong, or slow, or unprovable.

That is the class of bug you cannot review your way out of. So the plan for the
day became: find the root of each one, fix it in the smallest possible way, and
then — this is the part we usually skip — leave a piece of machinery behind that
makes the same mistake hard to repeat.

---

## 2. Bug one: we did not agree on what a `DATETIME` holds

The 1am city is the easy one to explain and the hardest one to internalise, so
start here.

MySQL's `DATETIME` is a *picture of a clock*. It is not an instant in time. The
bytes `2026-12-11 09:00:00` mean "the wall clock said nine in the morning when we
wrote this" and nothing else. There is no timezone stored with it, no offset, no
UTC. If you later read those bytes in Berlin, they still say nine.

The application, meanwhile, has a rule it follows everywhere else: Kynd is a
Singapore business, every timestamp in the database is **Singapore wall-clock
time**. Fine. Simple. Except that JavaScript has no concept of "a wall clock
reading" — it has `Date`, which is an instant, and its favourite way to print an
instant is UTC.

So somewhere, months ago, someone needed "now, in the database format" and wrote
the obvious thing:

```js
const now = new Date().toISOString().slice(0, 19).replace('T', ' ');
```

Read that again with the two facts in mind. `toISOString()` returns UTC. Slice it,
swap the `T` for a space, and you have a perfectly formatted string that is
**eight hours in the past** in Singapore. It looks like a timestamp. It sorts like
a timestamp. It goes into a `DATETIME` column without a complaint. And every
screen that reads it back shows 1am for a 9am event.

That is the whole bug. Six copies of it across `cities-db.ts`,
`city-areas-db.ts` and `service-categories-db.ts`, in a codebase whose
`AGENTS.md` said, in a sentence written months earlier by the same team, "never
build a timestamp with `new Date().toISOString().slice(0, 19)`". The rule existed.
It was in a document. Nobody reads documents while writing a five-line insert.

The fix was not clever:

```js
// src/core/values.ts — the only place this is allowed to happen
export const sgtDateTime = (d: Date): string => /* SGT wall-clock, 'YYYY-MM-DD HH:MM:SS' */
```

…and then replacing all six call sites with `sgtDateTime(new Date())`, and
documenting it where the next person will actually look.

Two things about this that matter more than the fix.

**The first is the corollary nobody thinks about.** If a `DATETIME` is a picture
of a clock, then mysql2 gives you back a JS `Date` built in the *process*
timezone. Read a stored `09:00`, do arithmetic on it, write it back, and you have
silently shifted it by the local↔SGT offset. This is why the sweep also had to
touch *reading*: `src/core/values.ts` now owns `parseSgt` as well, and any date
that has to survive a round trip is selected as
`DATE_FORMAT(col, '%Y-%m-%d %H:%i:%s')` so the string never becomes a `Date` at
all. `src/lib/occurrences.ts` does both.

**The second is why we did not just set the container's timezone.** It was
suggested, and it is not stupid — `TZ=Asia/Singapore` would make the symptom go
away. It would also make the codebase correct only as long as every process, CI
runner, developer laptop and future base image agrees, and would break *silently*
the day one of them does not. Explicit helpers are boring. Boring is the point.

There is one place in the codebase where `toISOString()` is still, deliberately,
there. `src/lib/occurrences.ts` parses a stored wall-clock string as
`Date.parse(\`${last_at}Z\`)` — treating the wall clock as if it were UTC, giving
"wall-clock milliseconds" — does its day arithmetic on that number, and converts
back with `toISOString().slice(0, 19)`. Both halves pretend the clock is UTC, so
the offset cancels. It is correct precisely because it is self-consistent. The
rule was never "never use `toISOString`". It is: **never let a real timezone and a
pretend one meet in the same expression.**

---

## 3. Bug two: the loop that asked MySQL to count days

Once you know the timestamp rule, the second bug becomes visible in a diff, and
it is almost embarrassing how ordinary it looks:

```js
for (const day of days) {
  const [row] = await query(
    `SELECT DATE_ADD(?, INTERVAL 1 DAY) AS next_day, DAYOFWEEK(?) AS dow`,
    [day, day],
  );
}
```

Nothing about this is obviously wrong. MySQL knows about dates, the developer
needed dates, so the developer asked MySQL. The trouble is that it is a network
round trip *per iteration*, wrapped around a function whose whole job is to
produce a list of dates. Twenty visits meant twenty round trips. And it ran inside
a transaction, holding locks, while a customer waited for a booking confirmation.

There is a second, quieter problem. Those round trips also re-introduce the
timezone question. `DATE_ADD` on a wall-clock string is fine; `DAYOFWEEK` on a
`Date` that mysql2 built in the process timezone is not. The loop was both slow
and one refactor away from being wrong.

The fix moved the arithmetic back into JavaScript, where it belongs, and asked
the database exactly one question: *what is the last visit in this series?*

```js
const last = await one(`SELECT DATE_FORMAT(MAX(scheduled_at), '%Y-%m-%d %H:%i:%s') AS last_at …`);
const visits = nextWeekdayVisits(parseSgt(last.last_at), plan.days, missing);
```

The helpers that came out of that — `addDaysSgt`, `wallDow`, `shortLabel` — are
small, boring, and testable, and they are all in one place. `addDaysSgt` does its
arithmetic with `Date.UTC` and `getUTC*` precisely so that no local timezone ever
enters the calculation: build the wall clock as if it were UTC, add days, read it
back as if it were UTC. The pretend-timezone trick from chapter 2, used on
purpose, in a function with a comment explaining why.

We counted the effect instead of guessing at it: a series that used to issue one
statement per planned visit now issues one statement, and the per-visit cost is
microseconds of CPU instead of a round trip.

**The rule.** If a loop's body contains `await query(...)`, ask what the query is
for. If the answer is "arithmetic", do it in memory. If the answer is "a value I
could have fetched before the loop", fetch it before the loop. This is not a
performance micro-optimisation; it is the difference between a request that
degrades with the number of rows and one that does not.

---

## 4. Bug three: the index that could never be used

The third symptom was the vaguest one — "availability checks got slower as we
added providers" — and it turned out to be the most interesting bug of the day.

The code was matching a provider's city like this:

```sql
WHERE LOWER(sp.city) = LOWER(?)
```

Which is defensible. Cities are typed by humans in an admin form, so "Singapore"
and "singapore " both exist, and the developer wanted the comparison to be
forgiving. The `LOWER()` on both sides makes it forgiving. It also makes it
**impossible for MySQL to use an index on `city`**, because an index is a sorted
list of the *stored* values, and `LOWER(city)` is not a stored value. The planner
has one option left: read every row, compute `LOWER(city)` for each, compare. This
is the thing people mean when they say a predicate is "unsargable", and the
giveaway in `EXPLAIN` is `type: ALL`.

We looked at the three obvious ways out.

The first is to normalise the column on write — always store `LOWER(TRIM(city))`.
It works, and it is a trap, because it is a *convention*. Every insert, every
update, every admin form, every future script has to remember. One forgotten
`UPDATE` and the index quietly starts lying to you.

The second is a functional index, which MySQL 8 supports. Fine, but it only helps
queries that write the expression in exactly the same shape, and we had four
different call sites with slightly different whitespace handling.

The third, and the one we took, is a **generated column**:

```sql
ALTER TABLE service_providers
  ADD COLUMN city_key VARCHAR(100) GENERATED ALWAYS AS (LOWER(TRIM(city))) STORED;
```

MySQL computes it on write. No application code touches it. It cannot be
forgotten, because there is nothing to remember. The predicate becomes
`sp.city_key = LOWER(TRIM(?))`, which is a plain equality on an indexed column,
and the index is on `(city_key, status)` so it answers the whole check.

The four call sites now share one constant — `PROVIDER_CITY_MATCH` in
`src/lib/providerSchedule.ts` — so they cannot drift apart again.

### What it actually bought, measured

Here is the part I did not want to guess at. On production (`kyndpro.com`), the
old predicate and the new one produce different *plan shapes*, which is the real
evidence:

```
-- old: LOWER(city) = LOWER('Singapore')
type=index   key=idx_service_providers_city_status   rows=35   Using where; Using index

-- new: city_key = LOWER(TRIM('Singapore'))
type=ref     key=idx_service_providers_city_key_status  rows=26  Using index
```

`type=index` means "scan the whole index"; `type=ref` means "seek to the matching
entries". Same table, same data, one of them grows with the table and one does not.

Production only holds 35 providers, so that measurement cannot show a time
difference — there is nothing to scan. To get a number, I built a throwaway
50,000-row table with the same shape (including the generated column and both
indexes) inside the production MySQL container, and ran `EXPLAIN ANALYZE` on both
predicates in the same session:

```
old  -> Covering index scan on tmp_bench_p using idx_c
        (actual time=0.896..12.9 rows=50000 loops=1)
        Aggregate: count(0) (actual time=21.8..21.8 rows=1)

new  -> Covering index lookup on tmp_bench_p using idx_ck
        (city_key='city 42', status='active')
        (actual time=0.0123..0.0123 rows=0 loops=1)
        Aggregate: count(0) (actual time=0.0142..0.0142 rows=1)
```

**21.8 ms against 0.0142 ms — about 1,500× — and, more importantly, 50,000 rows
examined against 1.** The temporary table disappeared with the session; nothing
was left behind. The honest caveat: this is a synthetic table on production
hardware, not real traffic. The shape of the result is what matters, and the shape
is linear-versus-constant.

### The deploy that nearly went wrong

This is the part I would put on a poster. The new code reads `city_key`. If you
deploy that code to a database that does not have the column, every roster
lookup, every availability check and every booking insert fails with
`ER_BAD_FIELD_ERROR` — a 500 on the most important path in the product.

So `city_key` is a **two-phase deploy**: migrate, then build. On the VPS that
meant running the guarded `ALTER TABLE` (and three index additions) *before*
`docker compose up -d --build`, with `scripts/migrate-provider-city-key.mjs` to
report first and `--apply` to act. The script is idempotent, so running it twice is
harmless; running it *after* the deploy is not.

**The rule.** Never wrap an indexed column in a function. If you need
case-insensitive or trimmed matching, store the normalised value — preferably as a
generated column, so no write path can forget it. And if a commit reads a column
the database might not have yet, the commit message and the deploy runbook both
have to say "migrate first".

---

## 5. Bug four: the same three tables, once per row

The four-second vendor dashboard had a cause that I have now seen in four
different codebases, and I expect to see it again.

The Home endpoint returns "today's jobs", a "needs attention" list, and a money
summary. To decide whether a job's skills can be covered, it calls
`skillRequirementsForJob`. That function needs the catalog: which subcategory the
service belongs to, which skill tags that implies, and which tags the job's city
requires. Three lookups. Small, indexed, cheap — each one about a millisecond.

But it is called **per job row**, and a busy vendor has twenty of them. So the
request did sixty small, cheap queries. Each one is fine. Sixty of them, serialised
over a connection pool of ten, inside a request that also does the money merge, is
four seconds. The dashboard was not doing anything expensive; it was doing
something cheap sixty times.

This is the N+1 problem, and the reason it survives review is that every
individual line is correct. There is no line you can point at and say "this is the
bug". The bug is the loop you cannot see from inside any single line.

There are two classic fixes: batch the lookups into one `IN (...)` query, or
cache. Batching is right when the data is per-request. This data is *catalog* data
— subcategories, services, skill tags — which changes when an admin edits the
catalog, which is to say almost never. So we cached, and we made caching a
first-class thing rather than a `Map` in the corner of a file:

```ts
// src/core/cache.ts + src/lib/providerSkills.ts
const store = ttlCache<string[]>(CATALOG_CACHE_SECONDS * 1000, 512);
const tags = await cached(store, service, () => loadCatalogSkillTags(service, db));
```

`ttlCache()` / `cached()` are process-local, keyed, and expire after
`CATALOG_CACHE_SECONDS` (default 30, `0` disables). The same machinery now backs
`GET /api/catalog/services`, the one public endpoint that everybody hits, which
sends `Cache-Control: public, max-age=<ttl>, stale-while-revalidate=60` so the
browser and any CDN in front of us can help too.

Three details that turned out to matter:

**Admin requests must not read the cache.** The admin catalog response includes
partner cost and markup. Serving that from a cache shared with anonymous traffic
would be a data leak, so admin requests bypass the cache entirely and get
`private, no-store`. Cache invalidation by *identity*, not by key.

**Reads inside a transaction must not read the cache.** If a request is inside
`tx()` it may have just written catalog rows and needs to see them. Reads through
a transaction connection skip the cache; that is why the two DB-backed test
scripts pin `CATALOG_CACHE_SECONDS=0`, so their fixtures stay honest.

**A cache is a performance decision, so it needs a performance number.** The
sixty-queries-per-request shape became: the first job in a 30-second window does
three lookups, the other nineteen do none. On a warm process the dashboard's
catalog cost is a `Map.get`.

**The rule.** Any `await query(...)` inside a `map`, `for` or `forEach` over rows
is a design smell, even when the query is trivial. Decide: batch it, hoist it, or
cache it. And when you cache, write down who is allowed to see the cached value.

---

## 6. Bug five: tests that could not run, and tests that lied

This is the least glamorous bug and the one that made the other four possible to
fix safely, so it goes before the war stories about performance.

The test suite is a set of `node --test` scripts under `backend/db/scripts/` —
`test-provider-assignment.mjs`, `test-vendor-finance.mjs` and the rest. On a fresh
machine they died immediately:

```
Error: ER_CANT_REOPEN_TABLE: Can't reopen table: 'bookings'
```

The cause is a MySQL 8 rule that is easy to trip over: a statement that references
the *same* temporary table twice is rejected. The scheduling and assignment
queries legitimately self-join `bookings` and `booking_occurrences` — a provider's
own overlapping visits, for example — so the moment the fixture was a `TEMPORARY`
table, the production query could not run against it. The suite was testing the
schema, not the queries, and it was failing at the schema.

The fix was to stop using temporary tables and give each run a **disposable real
database**: the script creates a scratch schema, points the lazy pool at it
through `MYSQL_DATABASE`, builds its fixtures there, and never touches application
rows. It needs `CREATE DATABASE` permission, which is a real cost — but the
alternative is tests that read and write production-shaped data, which is worse.

Then the second discovery, which was worse. Two of the finance assertions were
green because they asserted something false. They expected a 15% platform fee.
Months earlier, the vendor finance model had changed: the amount a vendor approves
for a service *is* the vendor's earnings, with no platform deduction —
`vendorAmounts(price)` returns `{ gross: price, feePct: 0, fee: 0, net: price }`.
The tests still encoded the old model, and they passed because they were checking
a helper that still existed and still computed 15%, in a corner of the code that
nothing called any more.

A green test that asserts a retired rule is more dangerous than a red one,
because nobody looks at it. So we did the uncomfortable thing: we decided which
behaviour was correct (the current finance model, deliberately, because customer
discounts must not change a vendor's independently approved rate) and rewrote the
assertions to encode *that*, in the same commit as the code they describe.

After the sweep: **28 tests across 19 scripts, 28 passing**, each runnable on its
own from `backend/db` after `npm run build`. The assignment script covers the parts
I was most afraid of — replacement cover across vendors, permission checks,
single-visit versus whole-series reassignment, future occurrence ownership — which
is exactly the code I had just finished touching.

**The rule.** A test that cannot run is a comment. A test that passes for a reason
that is no longer true is a trap. When behaviour changes on purpose, the assertions
change in the same commit, and the commit message says which model won.

---

## 7. Why we did not rewrite it

Around lunchtime somebody said the sentence that always gets said: *"should we just
rewrite the backend?"*

It is a fair question. Four defects in one morning is a pattern, not bad luck. And
the temptation is real, because a rewrite is the only engineering task where the
hard part is invisible while you plan it.

Here is what the honest inventory looked like.

The API is a plain Express app, not a framework. `src/core/` is six files: config,
database pool, sessions, rate limiting, cache, and the value helpers. `src/routes/`
is one router per resource, mounted in one place. `src/lib/` is MySQL-backed domain
logic — pricing, payouts, WhatsApp, Airwallex, recurrence, occurrences,
assignment. It builds, it boots without a database reachable, and it answers every
route the four front-ends call. **18,400 lines of TypeScript across 98 files,
438 SQL statements, 51 tables, 19 test scripts.** The storefront, admin console,
provider app and vendor console all depend on the exact JSON shapes it returns,
including the odd ones.

Now the crucial observation: **not one of the four defects was structural.** There
was no wrong abstraction, no missing layer, no tangle of dependencies. Every bug
was a *fact about the world* that the code had gotten wrong:

- what a `DATETIME` means (chapter 2),
- where arithmetic belongs (chapter 3),
- how an index can be used (chapter 4),
- how often a lookup runs (chapter 5),
- and what the finance model actually is (chapter 6).

A rewrite does not fix any of those. A rewrite is a fresh opportunity to make the
same five mistakes, faster, because you will be writing new code under time
pressure with no tests yet. You would spend three months reproducing 18,400 lines
of behaviour — including the behaviours nobody documented, like "the vendor
console expects `dueAt` to be the earliest *open* occurrence on a recurring
booking" — and then discover that your new code has its own timezone bug.

The structural work that people actually wanted from a rewrite turned out to be
doable in place, and it was already happening. One of the day's commits
(`d79e4d0`) consolidated the five biggest routers — `vendor`, `auth`, `bookings`,
`catalog`, `vendors` — into ~20-line assemblers that call `register(router)` from a
folder of small files. **118 files touched, and the net line change was −52.** The
mounted paths, the registration order and even `router.stack` are unchanged, which
matters because the test scripts introspect `stack` by exact path. That is what
disciplined refactoring looks like: a big diff, a tiny delta, and nothing outside
the process can tell.

So the decision was: **fix the five facts, leave the architecture alone, and spend
the leftover effort on the machinery that keeps the facts from drifting.** That is
what chapters 8 to 11 are about.

If you are ever in this position, the test I would apply is this. Ask what a
rewrite would do differently *in code you cannot point at today*. If the answer is
"it would be cleaner", you are about to trade a working system for an unproven one.
If the answer is "the data model is wrong and cannot be migrated", rewrite. We were
in the first case, and the five bugs would have come with us.

---

## 8. The other half of the day: the four commits nobody asked for

The five bugs above are four commits. The day had eight. The other four are the
ones that never appear in a bug report and are the reason the fifth bug does not
happen next month.

**`d79e4d0` — consolidate the core, split the mega-routers.** Five routers
(`vendor`, `auth`, `bookings`, `catalog`, `vendors`) were single files of a
thousand lines each, with helper functions copy-pasted between them. They are now
folders of small files behind a 20-line assembler. `src/core/` went from a sprawl
to six named files with one job each, and the duplicated `roundMoney`, `slugify`,
`safeJson`, `parseJsonColumn` and `minutesFromTime` helpers were collapsed into
`src/core/values.ts` — never re-declare them locally. 118 files, net −52 lines, and
the API surface did not move by a byte.

**`28fa9cf` — realign the assertions.** The referral and booking-reference tests
encoded behaviour that had changed on purpose. This is the chapter-6 lesson
applied to two more suites: decide which model is current, then make the test say
it.

**`fa612dd` — compression, cache, indexes, bundle.** Four things that all belong
to "make the same hardware do less work": `compression()` on every API response;
the `ttlCache` from chapter 5; three indexes for the read paths that had none
(`booking_occurrences (provider_id, scheduled_at)` — the FK index only covered the
first column — plus `service_providers (city, status)` and `(city_key, status)`);
and code-splitting the storefront so a first-time visitor does not download the
whole application to look at the home page.

**`dd63d05` — shrink the photos.** On-site job photos are the bytes that grow
without bound: every visit, every partner, forever. `optimizePhotoUpload()`
re-encodes them to WebP capped at 1600px before the insert, typically 80–90%
smaller, and leaves GIFs and anything it cannot shrink untouched. The same commit
added `scripts/report-image-storage.mjs`, which prints row/byte totals, the ten
largest rows, every text column holding an embedded `data:image/…;base64` value,
and the largest tables — because the first thing to know about a storage problem is
where it actually is. (It is `MEDIUMBLOB` of raw bytes, by the way. A SQL client
that renders blobs as base64 makes it *look* like base64 in the database. It is
not.)

None of those four has a user-visible symptom. Together they are why the fifth
chapter of this story is "and then nothing broke for a while" instead of "and then
the disk filled up".

---

## 9. What we measured

I am suspicious of performance claims that arrive without a number, so here are
the numbers, including the ones that are weaker than I would like.

| What | Before | After |
|---|---|---|
| City match, 50k-row table | 21.8 ms, 50,000 rows scanned | 0.0142 ms, 1 row |
| City match, prod plan | `type=index` (full index scan) | `type=ref`, `Using index` |
| Provider visits by date | FK index, then filesort | `idx_occurrence_provider`, `Using index` |
| Storefront first load (JS) | 1,336 KB raw / 308 KB gzip, one chunk | 277 KB raw / 86 KB gzip, split |
| Storefront JS files shipped | 34 files | 134 files (lazy) |
| Vendor Home catalog lookups | 3 per job row (60 for 20 jobs) | ≤3 per 30 s window |
| Job photo bytes | as uploaded | typically 80–90% smaller |

A few words about how those were produced, because the method is part of the
claim.

**The index numbers are real timings, on a synthetic table.** The production
database holds 35 providers, which is not enough data to show a difference — the
old query scans the whole index in microseconds because the whole index is 35
entries. So I created a throwaway 50,000-row table with the same shape inside the
production MySQL container and ran `EXPLAIN ANALYZE` on both predicates in the same
session. It reported `actual time=21.8 ms, rows=50000` for the old predicate and
`actual time=0.0142 ms, rows=1` for the new one. The table was temporary and died
with the session. What this proves is the *shape*: one query's cost grows with the
table, the other's does not. What it does not prove is what any individual customer
will feel.

**The bundle numbers are file sizes.** Both are the real build output of their
tree: the stale checkout ships one 1,336 KB entry chunk; the current tree ships a
99 KB entry plus a 178 KB vendor chunk, and loads Ionic (1.29 MB, the biggest thing
in the app) only on the three pages that actually render Ionic components. On a
slow phone that is the difference between a spinner and a page.

**The HTTP numbers are wall-clock over the public internet**, three samples each
from a laptop, against `kyndpro.com`:

```
/                        1.81 s / 0.91 s / 0.88 s
/api/catalog/services    0.89 s / 0.72 s / 0.80 s
/vendor/                 0.39 s / 0.38 s / 0.32 s
/admin/                  0.34 s / 0.38 s / 0.34 s
```

Those include the round trip from here to the VPS, TLS, nginx and — for `/` — the
SSR pass, so treat them as "the site is reachable and not pathological", not as a
benchmark. The honest limitation: **I could not produce a head-to-head HTTP
comparison**, because the old checkout is not deployed anywhere and the production
database is nearly empty (35 providers, 0 bookings, 0 occurrences). Everything
above is a per-unit measurement — one query, one bundle, one request — rather than
a before-and-after load test. That is enough to say the direction is right and not
enough to promise a number in a sales deck.

### The same comparison, expressed against `__odler`

Chapter 12 compares the two trees as code. Here is the same comparison as
performance, and every row is either a file size on disk, a header read off the
live host, or a query timed on a real MySQL. Nothing is projected:

| | `__odler` (`68f213c`) | current | ratio |
|---|---|---|---|
| Storefront JS before first paint | 1,336 KB raw / 308 KB gzip, one chunk | 277 KB raw / 86 KB gzip | 4.8× / 3.6× smaller |
| JS files shipped | 34, unsplit | 134, route-split | Ionic 1.29 MB now lazy |
| `GET /api/catalog/services` on the wire | 90,667 bytes, plain | 4,989 bytes, gzip | 18× |
| The same endpoint's SQL | 1 join per request | 1 join per 30 s per replica | memoised |
| City roster match | `LOWER(city) = LOWER(?)`, index unusable | `city_key = LOWER(TRIM(?))`, covering seek | 21.8 ms → 0.0142 ms at 50k rows |
| Provider visits by date | FK index, then filesort | `idx_occurrence_provider`, `Using index` | no filesort |
| Job photo bytes | stored exactly as uploaded | WebP, 1600 px cap | 80–90% smaller |
| Evidence it works | no assertions anywhere | 19 scripts, 28 assertions | |

The two size rows are the ones a customer feels, because they are the only rows
that happen on a phone over 4G before anything is drawn. The API row is the second
most felt: 90 KB of catalog JSON is not slow to generate, it is slow to *carry*, and
one `compression()` middleware — added in `fa612dd`, nothing else changed about that
response — removes 94% of it. The index row is the one that will matter in a year,
when there are fifty thousand visits instead of none.

One honest caveat I found while checking those headers, which is worth writing down
because it is the kind of thing that quietly undoes a fix. The backend sends
`Cache-Control: public, max-age=30, stale-while-revalidate=60` for anonymous
catalog reads, and the bundled gateway on `127.0.0.1:8080` passes that through
intact. From the public hostname the same response arrives as
`Cache-Control: no-store`, so the layer terminating TLS in front of the gateway is
overriding it. The in-process memo still does its job — the query still runs once
per 30 s per replica — but the browser-cache half of that commit is currently
switched off in production. It is a one-line change at the edge, and until it is
made, do not claim the catalog is cacheable.

And the limit that keeps all of this honest: `__odler` is not deployed, so nobody
has run both trees against the same traffic. These are per-unit comparisons, not a
load test, and the production database holds 35 providers and no bookings, which is
why the index difference had to be shown on a synthetic table.

---

## 10. The deploy, step by step, including the part that matters

The sweep is worth nothing if it cannot be shipped, and this deploy had one
genuinely dangerous step, so here is the runbook as it was actually executed on
`62.146.237.240` (`/var/www/KYND-Web-App`).

```
1.  git pull --ff-only                     # fast-forward to 21170e1
2.  node scripts/migrate-provider-city-key.mjs           # report only
3.  node scripts/migrate-provider-city-key.mjs --apply   # add column + 3 indexes
4.  docker compose up -d --build           # backend + web images rebuilt
5.  smoke: /  /admin/  /provider/  /vendor/  /api/catalog/services
```

Step 2 and 3 are the interesting ones. `city_key` is a **generated column**: the
new application code selects it, so the column has to exist before the new code
runs, not after. Get the order wrong and every roster query, availability check and
booking insert returns 500 with `ER_BAD_FIELD_ERROR` — on the money path, during
business hours.

The migration script is written to survive that mistake being made twice: it checks
`information_schema` first, reports what it found, does nothing without `--apply`,
and is idempotent when applied. It also reports how many provider rows carry
non-normalised city text, because that number is the real measure of how much the
`LOWER(TRIM())` predicate was papering over.

A note on the `ALTER TABLE`: `ADD COLUMN IF NOT EXISTS` is MariaDB-only. MySQL 8
needs the `information_schema` check plus `PREPARE`/`EXECUTE`, which is exactly what
the guarded migrations at the bottom of `db.sql` do. If you copy a migration
snippet from a blog and it uses `IF NOT EXISTS` on a column, it will fail on this
database — and because `mysql` aborts on the first error, a half-applied schema is
the usual result.

Then the ordinary parts, which are worth doing anyway because they are how you find
out that the deploy did not actually work:

- rebuild images rather than restarting them, because `VITE_API_BASE` is inlined at
  **build** time — a restart does not change it, a rebuild does;
- `public/images` must not be a volume, or a named volume masks the committed
  artwork baked into the image and every file added by a later push 404s forever;
- after the containers are healthy, load all four SPAs and one API endpoint that
  touches the changed code — for this sweep that is `/api/catalog/services`
  (cache + compression) and any availability check (the index);
- check the logs for a *new* class of error rather than for silence: a lazy MySQL
  pool means the API boots happily with no database at all, so "the container is up"
  is not evidence of anything.

What we did not do: no blue-green, no canary, no rollback plan beyond "`git revert`
and rebuild", which takes about three minutes. For a system with this much traffic
that is proportionate. The moment it stops being proportionate is the moment the
schema migration becomes destructive, and that is a different conversation.

---

## 11. What maintenance costs now

A fix that makes the code faster but harder to change is not a fix. So this is the
part I would want if I were picking the project up on Monday: what is cheap, what is
expensive, and what has to be done on a schedule.

**What is cheap.** Adding a route. The pattern is boring on purpose: a file in
`src/routes/<resource>/`, a `register(router)` call from the assembler, a literal
path registered before any `/:id` sibling, and — if the storefront calls it
anonymously — one line in the public allowlist in `src/core/session.ts`. If you
forget the allowlist entry, the endpoint 401s in the browser and works in Postman,
which is a fifteen-minute mystery every single time. Add it to the checklist in your
head.

**What is expensive.** Anything that changes a JSON shape. Four front-ends consume
this API: the storefront, the admin console, the provider app and the vendor
console. They are separate packages with separate builds, and each one reads fields
you would not guess at — `subcategory_office_pricing` on the catalog response,
`dueAt` as the earliest *open* occurrence on a recurring booking, `categoryTags`
shipped alongside vendor jobs so the "Assign to" picker can apply the same skill
expansion the server does. Change one of those and something silently stops
rendering. The safest habit is to add fields, never to repurpose them.

**What is genuinely dangerous.** Schema migrations that the new code depends on
(chapter 4), and anything touching `bookings.status` — that is a state machine with
a defined order, and the front-ends encode it too. `db.sql` is the source of truth,
schema only, no seed rows; 51 tables on a clean import. When you add an index for a
hot path, declare it in the `CREATE TABLE` block **and** add a guarded migration at
the bottom of the file, so an existing database picks it up without a rebuild.

**What runs on a schedule.** These are the things that quietly stop working if a
cron entry is lost:

- `POST /api/internal/dispatch-due`, hourly — WhatsApps partners about visits
  starting within 24 hours, and sweeps for *missed* work past its grace period. It
  is the only thing that notifies; the auto-assignment inside `POST /api/bookings`
  does not.
- `POST /api/internal/run-payouts`, weekly — closes Mon–Sun vendor weeks into
  `pending` payouts and keeps an accrual row for the open week.
- `POST /api/internal/expire-offers`, every minute — only needed when vendor offer
  fan-out is re-enabled; it is currently deferred, and the tables are retained.
- `node scripts/report-image-storage.mjs`, monthly, by hand — prints image row and
  byte totals, the ten largest rows, and any text column holding an embedded
  `data:image/…;base64` value. Run it before the disk tells you.

**The traps, collected.** If you remember nothing else from this document, remember
these five, because each one cost us a bug:

1. A `DATETIME` is a wall clock, not an instant. Write with `sgtDateTime`, read with
   `parseSgt`, and select `DATE_FORMAT(col, '%Y-%m-%d %H:%i:%s')` when a date has to
   survive a round trip. Never `toISOString().slice(0, 19)` for "now", and never
   `toISOString().slice(0, 10)` for "today" — between 00:00 and 08:00 SGT that is
   still yesterday.
2. Never wrap an indexed column in a function. If you need normalised matching, use
   a generated column, not a convention.
3. Any `await query(...)` inside a loop over rows is a bug waiting for a bigger
   table. Batch it, hoist it, or cache it.
4. Cache entries need an owner: who is allowed to read them. Admin responses carry
   partner cost and markup and must never share a cache with anonymous traffic.
5. MySQL 8 rejects a statement that references the same temporary table twice. Test
   fixtures use disposable real databases, not `TEMPORARY` tables.

### The pull-request checklist

Ten questions. If any of them is "no", the change is not finished.

1. Does anything I wrote build a timestamp by hand instead of using
   `sgtDateTime` / `parseSgt`?
2. Is there an `await query(...)` inside a `map`, `for` or `forEach` over rows?
3. Does any `WHERE` clause wrap an indexed column in `LOWER()`, `DATE()`, `TRIM()`
   or `CONCAT()`?
4. If I added a column or index, is there a guarded, idempotent migration, and does
   the commit say whether it must run **before** the deploy?
5. If I cached something, who is allowed to see it, and how does it expire?
6. Did I change a response shape that one of the four front-ends reads?
7. Do the tests I touched still describe *current* behaviour — not the behaviour
   they were written against?
8. Does the change work when the database is empty, and when it has 50,000 rows?
9. If this fails at 2am, what does the log line say, and can the next person find
   the row it was working on?
10. Is there a sentence in `AGENTS.md` that would have prevented this bug? If yes,
    add it, or the same bug comes back with a different author.

That last one is not a joke. Four of the five bugs in this story had a rule that
existed somewhere in prose and was ignored at the keyboard. The fix that sticks is
the one that is enforced by a generated column, a shared helper, or a test — not the
one that is written down and hoped for.

---

## 12. The other folder on the disk

There is a second copy of this project on the machine:
`D:\KYND-Web-App__odler` — note the double underscore. For a while it was the
folder people opened by accident, and it deserves a chapter, because it is not a
backup. It is a fork.

Here is what it is. Same product, older tree: HEAD `68f213c`, dated 3 October 2026,
**53 commits behind** what we deployed today. A diff against the current tree
touches **384 files, +49,481 / −7,833**. And — the part that made me stop and check
twice — its `origin` is a *different repository*:

```
D:\KYND-Web-App          -> ft-acc/KYND-Web-App
D:\KYND-Web-App__odler   -> suraksha2/KYND-Web-App
```

Two remotes, one product, both checked out on the same laptop. A commit pushed from
the wrong window goes to the wrong repository and nobody notices until a deploy
ships the wrong tree. That is not a code bug, it is an operational landmine, and the
only fix is to know which folder is which.

What the old tree is missing is exactly the sweep:

| | `__odler` (`68f213c`) | current (`main`) |
|---|---|---|
| `service_providers.city_key` | absent | generated `LOWER(TRIM(city)) STORED` |
| Hot-path indexes | none of the three | `(provider_id, scheduled_at)`, `(city, status)`, `(city_key, status)` |
| `toISOString().slice(0, 19)` | 9 occurrences | 1, deliberate and self-consistent |
| `compression()` / `ttlCache` | absent | in `server.ts` / `src/core/cache.ts` |
| `optimizePhotoUpload` | absent | WebP, 1600px cap, 80–90% smaller |
| Backend TypeScript | 48 files, 6,099 lines, 120 `SELECT`s | 98 files, 18,400 lines, 438 `SELECT`s |
| Test scripts | 2 ops scripts, no assertions | 19 `test-*.mjs`, 28 assertions passing |
| `vendor/` Partner OS app | absent | present |
| `server-ssr.mjs` prerender | absent | present |
| `db.sql` | 766 lines, plus 4 loose dumps at the repo root | one 1,557-line file, schema only |
| Uncommitted edits | 5 files | clean |

The line-count and `SELECT` gaps are not "more code is better". They are what three
months of product look like: the vendor Partner OS, payouts, statements,
assignment options, image optimisation, the prerender pipeline, and the tests. The
old tree is not a worse version of the current one — it is an *earlier* one, with a
different history, and it will never be fast-forwarded into this one. Chapter 9 has
the same comparison expressed as numbers you can feel on a phone: 1,336 KB of
JavaScript against 277 KB, 90 KB of JSON against 5 KB, a full index scan against a
seek.

So the rule, which I would tape to the monitor: **`__odler` is an archive, not a
checkout.** Never build from it, never deploy from it, never push from it. If you
need to see what the code looked like before a change, do not open the folder —
ask git:

```bash
git show 68f213c:backend/db/src/lib/occurrences.ts
git log --oneline -- backend/db/src/core/values.ts
```

That answers the question against the *real* history, in the *real* repository,
without a second working tree that can drift, get edited, and quietly become
someone's source of truth.

One more thing worth saying plainly. The sweep was not a diff against that folder.
It was a diff against *behaviour* — what the API did versus what it was supposed to
do. Finding nine copies of the timestamp bug in the old tree is a nice confirmation,
not the reason the fix exists. If you ever catch yourself reasoning "the other
folder does it differently, so this must be the new way", stop: one of the two is
simply older, and the one with the tests is the one to trust.

---

## 13. Where to look next

If you have just been handed this repository, read these in this order and stop
when you understand the shape. It is about ninety minutes of reading and it will
save you a week.

1. `backend/db/src/core/values.ts` — the SGT helpers and the shared money/slug/JSON
   helpers. Everything in chapter 2 lives here, and the file is small enough to read
   in one sitting. Do it first.
2. `backend/db/src/core/db.ts` — the single lazy pool, and `query` / `one` / `exec`
   / `tx` / `withLock`. Note that `connectionLimit` is per **process**: N replicas
   multiply it against MySQL's `max_connections`.
3. `backend/db/src/core/session.ts` — signed tokens, the httpOnly cookies, and
   `apiAuthGate`, which holds the public-endpoint allowlist. This is the file that
   explains every mysterious 401.
4. `backend/db/src/core/cache.ts` — `ttlCache` / `cached`, fifty lines, and the
   reason chapter 5 was possible.
5. `backend/db/src/lib/occurrences.ts` — the recurring-booking series: writes,
   top-ups, notification windows, and the one legitimate `toISOString` pair in the
   codebase.
6. `backend/db/src/lib/providerSchedule.ts` — working hours, leave, conflicts, and
   `PROVIDER_CITY_MATCH`. If a booking is unassigned, the answer is in here.
7. `backend/db/src/routes/index.ts` — the whole API surface on one screen. Literal
   paths before `/:id`; that ordering is load-bearing.
8. `backend/db/scripts/test-provider-assignment.mjs` — the closest thing we have to
   a specification of the assignment rules, including the parts nobody wrote down.

Then the commands you will actually type, from `backend/db`:

```bash
npm run build                                   # tsc -> dist/
npx tsc -p tsconfig.json --noEmit               # typecheck without emitting
node --test scripts/test-provider-assignment.mjs   # one suite, disposable DB
node scripts/migrate-provider-city-key.mjs      # report before you --apply
node scripts/report-image-storage.mjs           # where the bytes went
```

And from the repository root, `npm run dev:all` — one origin on `:5173` with the
storefront, admin, provider and vendor consoles, and the API proxied at `/api`. It
is the fastest way to see all four front-ends against one backend, and the fastest
way to discover that a response shape you changed broke a page you never opened.

---

## Closing

Eight commits. 137 files. +12,011 / −10,648. 28 tests, all passing. Deployed the
same day, and nothing fell over.

The interesting part is not any of those numbers. It is that four of the five bugs
were invisible to code review — not obscure, not subtle in the sense of "clever",
just *plausible*. `toISOString()` is a reasonable thing to reach for when you need a
timestamp. Asking the database to add a day is a reasonable thing to do when you
need the next day. `LOWER(city)` is a reasonable way to be forgiving about
whitespace. Calling a three-millisecond lookup per row is reasonable until the
table grows. A test that asserts 15% is reasonable until the model changes.

None of those decisions looks wrong on the line it is written on. That is the whole
reason this document exists: the defence is not vigilance, because vigilance fails
at 11pm. The defence is a helper that only does it one way, a generated column that
no write path can forget, a cache with an owner, a test that encodes the current
model, and a checklist you actually run.

The other folder on the disk is older and will stay older. The architecture is the
one we had, deliberately. What changed is that five facts about the world are now
written down in code instead of in somebody's head — which is the only kind of fix
that survives the person who wrote it.

If you find the sixth bug, write the sixth chapter.












