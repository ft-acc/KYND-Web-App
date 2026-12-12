# Bundle Experience, Booking Workflow & Launch Polish — Implementation Plan

Status: **plan only, no code changed yet.** 22 tasks from the client checklist,
mapped to concrete files, schema and endpoints, in the order they should ship.

---

## 1. What already exists (do not rebuild)

| Need | Already in the repo | Gap |
|---|---|---|
| Multi-service cart | `src/context/CartContext.jsx`, `/cart` (`src/pages/Cart.jsx`) | no bundle context, no discount preview |
| 15% bundle discount | `src/lib/offers.js` (`bundle`, needs ≥3 services), `computeOfferDiscount()` in `backend/db/src/lib/pricing.ts` | no bundle identity, threshold is 3 services not "a bundle" |
| Configurable discount | `catalog_subcategories.bundle_discount_pct` (migration `migrate-launch-decisions.mjs`) | per-subcategory only, not per bundle |
| Semi-custom quote | `POST /api/bookings/package-quote`, `PATCH /api/bookings/:id/quote` (`backend/db/src/routes/bookings/quotes.ts`), `bookings.is_custom_quote` / `quote_status` | no ops UI, no customer accept/pay, no versioning |
| Quote email | `sendCustomQuoteReadyEmail()` in `backend/db/src/lib/email.ts` | link points at `/bookings/:id`, no accept action |
| Server-side pricing | `priceOrder()` (`src/lib/pricing.ts`) — recomputes everything from catalog | no booking fee, no bundle payload |
| Resume bar | `src/components/ResumeBookingBar.jsx` mounted in `src/layouts/MainLayout.jsx` | shows on every page, not on exit intent |
| Catalog admin | `superadmin/src/pages/{CatalogServices,ServiceSubcategories}.tsx` | no bundles / campaigns / requests screens |
| Coupons / promo codes | **nothing** — no `coupons`, `campaigns` or `promo_code` table exists | build from scratch |

The quote workflow is therefore *half-built*: the plan below finishes it rather
than adding a parallel system.

---

## 2. Architecture decisions

1. **Bundles are first-class catalog rows, not hardcoded pages.** A bundle is a
   named occasion (`moving-day`, `new-baby`, `cny-2027`) with ordered service
   slots. Everything (landing page, recommended services, optional add-on
   suggestions, discount %) is data, editable in Superadmin.
2. **Permanent vs promotional is a column, not a code path.**
   `bundles.is_promotional` + `bundles.campaign_id`. Campaigns own date windows,
   coupon codes and redemption caps; a bundle without a campaign is permanent.
3. **One pricing engine.** `priceOrder()` stays the single source of truth and
   gains `bundleId`, `campaignCode` and the booking fee. The client never sends
   prices; the checkout quote endpoint (`POST /api/payments/quote`) already
   reflects whatever `priceOrder()` returns.
4. **Booking fee is a line, not part of the service subtotal.**
   `bookings.booking_fee` + `bookings.total = services − discounts + fee`.
   Vendor earnings are computed from `items`, so the fee never leaks into a
   partner payout (`src/lib/vendorFinance.ts` reads item amounts only).
5. **Consultation ≠ booking.** A "not sure yet" request is a `bundle_requests`
   row (no money). Ops convert it into a `bookings` row with
   `is_custom_quote = 1`, which reuses the existing quote → email → accept path.
6. **Geo is advisory, never a gate.** Singapore-only messaging is a client-side
   banner fed by a soft `GET /api/geo`; no endpoint, session or payment check
   ever rejects a non-SG IP (VPN, overseas family booker, corporate proxy).
7. **Three steps, everywhere.** Single service and bundle both end in the same
   `/checkout` wizard: **1 Details → 2 Payment → 3 Review & pay**.

---

## 3. Data model

All DDL goes into `backend/db/db.sql` (MySQL 8, `CREATE TABLE IF NOT EXISTS`,
FK targets declared before dependants) **and** into an idempotent
`backend/db/scripts/migrate-bundles.mjs` (report by default, `--apply` to write)
so existing databases pick it up before the new build deploys. Clean import
table count rises from 51 to 58 (7 new tables).

```sql
-- Campaign = date window + optional coupon code. Declared before `bundles`
-- because bundles.campaign_id references it.
CREATE TABLE IF NOT EXISTS campaigns (
  id INT AUTO_INCREMENT PRIMARY KEY,
  code VARCHAR(40) NOT NULL UNIQUE,         -- CNY2027, XMAS2026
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
);

-- Occasion-based bundle definition.
CREATE TABLE IF NOT EXISTS bundles (
  id INT AUTO_INCREMENT PRIMARY KEY,
  slug VARCHAR(80) NOT NULL UNIQUE,
  name VARCHAR(120) NOT NULL,
  tagline VARCHAR(180),
  description TEXT,
  occasion VARCHAR(60) NOT NULL,            -- moving | new_baby | festive | reset | elder | ...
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
);

-- Recommended services inside a bundle (one row per slot).
CREATE TABLE IF NOT EXISTS bundle_items (
  id INT AUTO_INCREMENT PRIMARY KEY,
  bundle_id INT NOT NULL,
  catalog_service_id INT NULL,              -- exact variant, preferred
  subcategory_id INT NULL,                  -- fallback: pick a variant at checkout
  label VARCHAR(140),                       -- overrides the catalog name on the card
  note VARCHAR(255),                        -- "Recommended for a 3-room flat"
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
);

-- Optional "add this too" suggestions shown after the bundle picker.
CREATE TABLE IF NOT EXISTS bundle_suggestions (
  id INT AUTO_INCREMENT PRIMARY KEY,
  bundle_id INT NOT NULL,
  addon_id INT NULL,                        -- addons table
  catalog_service_id INT NULL,              -- or a catalog service
  label VARCHAR(140) NOT NULL,
  note VARCHAR(255),
  discount_pct DECIMAL(5,2) NULL,           -- suggestion-only price nudge
  sort_order INT NOT NULL DEFAULT 0,
  KEY idx_bundle_suggestions_bundle (bundle_id, sort_order),
  FOREIGN KEY (bundle_id) REFERENCES bundles(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS campaign_redemptions (
  id INT AUTO_INCREMENT PRIMARY KEY,
  campaign_id INT NOT NULL,
  user_id INT NULL,
  booking_id INT NULL,
  amount DECIMAL(10,2) NOT NULL DEFAULT 0,
  redeemed_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uniq_campaign_booking (campaign_id, booking_id),
  FOREIGN KEY (campaign_id) REFERENCES campaigns(id) ON DELETE CASCADE
);

-- "Help me plan it" consultation request (no money, no booking yet).
CREATE TABLE IF NOT EXISTS bundle_requests (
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
  household JSON,                           -- home size, kids, pets, elders
  selected_services JSON,                   -- services the customer ticked
  notes TEXT,
  status ENUM('new','contacted','quoted','converted','closed') NOT NULL DEFAULT 'new',
  booking_id INT NULL,                      -- set when converted to a quote
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY idx_bundle_requests_status (status, created_at),
  FOREIGN KEY (bundle_id) REFERENCES bundles(id) ON DELETE SET NULL,
  FOREIGN KEY (booking_id) REFERENCES bookings(id) ON DELETE SET NULL
);

-- Versioned quotations so a customer can accept one specific offer.
CREATE TABLE IF NOT EXISTS booking_quotes (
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
);
```

Columns added to `bookings` (guarded `information_schema` migrations, same
pattern as the existing blocks at the bottom of `db.sql`):

```sql
bundle_id INT NULL,
bundle_slug VARCHAR(80) NULL,
campaign_code VARCHAR(40) NULL,
booking_fee DECIMAL(10,2) NOT NULL DEFAULT 0,
booking_fee_paid_at DATETIME NULL,
bundle_discount DECIMAL(10,2) NOT NULL DEFAULT 0,
quote_total DECIMAL(10,2) NULL,            -- ops-approved total before accept
quote_expires_at DATETIME NULL,
quote_accepted_at DATETIME NULL
```

Fee policy lives in `backend/db/src/core/config.ts`
(`BOOKING_FEE_SGD`, default `100`; `BOOKING_FEE_SCOPE` = `off` | `bundle` |
`all`, default `off` so Slice 0 ships without charging anyone; the scope flips
to `bundle` when the checkout fee line lands) so the amount is configurable
without a code change but never client-supplied. Anything unrecognised falls
back to `off`, so a typo cannot start charging customers.

---

## 4. API surface

### Public / customer (`backend/db/src/routes/`)

| Method & path | Router | Notes |
|---|---|---|
| `GET /api/bundles` | new `bundles.ts` | live bundles only, with item counts + `fromPrice`; cached via `src/core/cache.ts` (`CATALOG_CACHE_SECONDS`), `Cache-Control: public` |
| `GET /api/bundles/:slug` | `bundles.ts` | full bundle: items (resolved against live catalog, priced through `pricingRules`), suggestions, campaign window, `discountPct`, `minServices` |
| `POST /api/bundles/:slug/price` | `bundles.ts` | body `{ items, addOns, scheduledAt }` → `priceOrder()` preview (subtotal, bundle discount, fee, total). Never trusts client money |
| `POST /api/bundle-requests` | `bundles.ts` | consultation request; validation mirrors `normalizeBookingContact`; returns `{ ref, status:'new' }`; emails ops (`ADMIN_WHATSAPP_NUMBER` alert optional) |
| `GET /api/bundle-requests/:ref` | `bundles.ts` | customer status lookup by ref (rate-limited) |
| `POST /api/bookings/:id/quote/accept` | `bookings/quotes.ts` | customer accepts the latest `sent` quote → booking becomes payable, returns checkout redirect |
| `POST /api/bookings/:id/quote/decline` | `bookings/quotes.ts` | optional note, `booking_quotes.status='declined'` |
| `GET /api/geo` | new `geo.ts` | `{ country, isSingapore, source }` from `CF-IPCountry` / `X-Vercel-IP-Country` / `X-Country-Code`, else `Accept-Language`; **advisory only** |

`/bundles*`, `/bundle-requests*` and `/geo` must be added to the public
allowlist in `backend/db/src/core/session.ts` (`apiAuthGate`) or anonymous
visitors get 401s. `POST /api/bundles/:slug/price` needs a customer session
only if it returns personalised offers — plan: anonymous allowed, no referral
lookups.

### Admin (`superadmin` → existing `/api/vendors`-style gate)

| Method & path | Notes |
|---|---|
| `GET/POST/PUT/DELETE /api/admin/bundles` (+ `/bundles/:id/items`, `/suggestions`) | `hasAdminAccess` gate; slug uniqueness, item ordering, publish/draft |
| `GET /api/admin/campaigns`, `POST/PUT /api/admin/campaigns/:id` | windows, caps, `status` transitions |
| `GET /api/admin/bundle-requests` (`?status=`), `PATCH /api/admin/bundle-requests/:id` | pipeline board |
| `POST /api/admin/bundle-requests/:id/convert` | creates a `bookings` row (`is_custom_quote=1`, `quote_status='pending_call'`) from the request and links it back |
| `PATCH /api/bookings/:id/quote` (extend existing) | now writes a `booking_quotes` version, sets `quote_total`/`quote_expires_at`, keeps the `history` audit entry, emails the link |

### Pricing changes (`backend/db/src/lib/pricing.ts`)

`priceOrder()` gains `bundleId` / `bundleSlug` / `campaignCode` and returns
`{ subtotal, bundleDiscount, campaignDiscount, discount, bookingFee, total, items, addOns }`:

- Bundle discount = `bundles.discount_pct` (15% default) when the order matches
  the bundle's `min_services`; falls back to the existing
  `catalog_subcategories.bundle_discount_pct` rule for non-bundle multi-service
  carts so the current behaviour is preserved.
- Campaign code validated in SQL (live window, cap not reached), discount
  applied to the service subtotal only; a bundle discount and a campaign code
  may stack, but two campaign codes never do (first wins, second rejected with
  a clear message).
- Booking fee appended **after** all discounts and excluded from
  `MAX_ORDER_TOTAL` markup maths; `BOOKING_FEE_SCOPE=all` charges it on
  single-service bookings too.
- Vendor finance untouched: `src/lib/vendorFinance.ts` reads `items`, so the fee
  and the bundle discount (a customer-side price) do not change a partner's
  approved rate. This matches the documented rule that customer discounts never
  move vendor earnings.

---

## 5. Storefront UX

### New routes (`src/App.jsx`, lazy-loaded like every other page)

- `/help` — **occasions hub**: "What are you planning?" grid of occasion cards
  (New Home, New Baby, Festive, Reset, Elder Care, Busy Week) + "Not sure?
  Request a consultation". Replaces the service-first entry point.
- `/bundles/:slug` — **bundle landing page** (`src/pages/BundleDetail.jsx`).
- `/plan/:ref` — consultation status / thank-you page.
- `/services` and `/help/:slug` stay untouched as the "browse everything"
  fallback, so deep links and SEO pages keep working.

Navigation (`src/components/Header.jsx`, `src/components/BottomNav.jsx`,
`src/components/home/Services.jsx`):
primary CTA becomes **"Find help for your moment"** → `/help`; the service grid
moves one level down under "Browse all services".

### Bundle landing page layout

1. **Hero** — occasion headline, one-sentence promise, hero image, `from S$X`
   (sum of required items, discount applied) and the `15% off` badge when the
   bundle carries a discount. Campaign bundles show the date window
   ("Book by 20 Dec for Christmas week").
2. **"What's included" service cards** — `BundleServicePicker`: each recommended
   service as a card with checkbox, qty stepper (bounded by `max_qty`), variant
   select when the slot is subcategory-only, "Recommended" note, optional slots
   marked `Optional`. Required slots are pre-ticked and cannot be unticked.
3. **Optional add-ons** — `BundleAddonSuggestions` ("People also add: deep
   clean of the balcony +S$40").
4. **Sticky summary bar** (`BundleSummaryBar`) — services count, subtotal,
   −15% bundle discount, **S$100 booking fee (non-refundable)**, total, and
   "Continue to details". Mirrors `ResumeBookingBar` styling and mobile offset.
5. **Trust + scope block** — background checks, insurance, and the
   Singapore-only availability notice (advisory, see §7 P3-4).
6. **"Rather have us plan it?"** — inline `BundleConsultationForm`.

State lives in `CartContext` (already multi-item) extended with
`{ bundleId, bundleSlug, bundleName, campaignCode, bookingFee }` persisted in
the existing cart storage key, so the cart, checkout and resume bar all agree.

### Checkout wizard (used by single services and bundles)

`src/pages/Checkout.jsx` becomes a three-step machine (`step: 1|2|3`) with a
progress header and per-step validation — **no new fields, only regrouping**:

| Step | Content | Validation |
|---|---|---|
| 1 Details | contact, service address, area/postal, instructions, preferred date for quotes | `isValidSingaporePhone`, 6-digit postal, city chosen |
| 2 Payment | card / cash-after-service, saved-card memory, offer & campaign code box | payment method chosen, quote priced without error |
| 3 Review & pay | read-only summary: items, bundle discount, campaign code, **booking fee line**, total, TnC checkbox, pay button | server quote token matches the current payload |

Single-service bookings enter the wizard at step 2 when
`ServiceDetail` already collected contact + address (draft restored from
`kynd.checkoutDraft`), so they still finish in **three taps of "Continue"**
(service page → details → payment → review). Deep-link `/checkout` keeps working.

### Quote review (`src/pages/BookingDetail.jsx`)

When `is_custom_quote = 1` and a `sent` quote exists: show the quote card
(line items, discounts, fee, total, expiry countdown, ops notes) with
**Accept & pay** (`POST /bookings/:id/quote/accept` → checkout with the locked
total) and **Request changes** (opens chat/notes). Declined or expired quotes
show the reason and a "Talk to us" action instead of a pay button.

---

## 6. Superadmin

| Screen | File | Purpose |
|---|---|---|
| Bundles | new `superadmin/src/pages/Bundles.tsx` (+ `BundleEditor.tsx`) | list/publish bundles, drag-order `bundle_items`, pick services from the catalog, mark optional/required, qty caps, per-bundle discount, attach a campaign |
| Bundle suggestions | inside the editor | add-ons and cross-sell services |
| Campaigns | new `superadmin/src/pages/Campaigns.tsx` | coupon codes, date windows, redemption caps, live/ended status |
| Bundle requests | new `superadmin/src/pages/BundleRequests.tsx` | pipeline by status, contact + household detail, **Convert to quote** |
| Orders → quote panel | extend `superadmin/src/pages/Orders.tsx` | on a `is_custom_quote` booking: edit line items/prices, apply bundle + campaign discount, set fee, expiry, **Send quote** (writes a `booking_quotes` version + email) |
| Navigation | `superadmin/src/components/Sidebar.tsx`, `Header.tsx` | add Bundles / Campaigns / Requests entries |

All calls go through `apiFetch()` from `superadmin/src/lib/api.ts` — never a
bare `fetch('/api/...')`.

---

## 7. Task-by-task

Each task lists the files it touches and how it is verified. "Done" means the
acceptance line holds, not just that the code exists.

### Priority 1 — Bundle experience

| # | Task | Files | Acceptance |
|---|---|---|---|
| P1-1 | Redesign bundle landing page around occasions/needs | `src/pages/BundleDetail.jsx` (new), `src/components/bundles/{BundleHero,BundleServicePicker,BundleAddonSuggestions,BundleSummaryBar}.jsx` (new), `src/lib/bundles.js` (new) | Occasion headline + "what's included" + total, no service taxonomy on the page; `GET /api/bundles/:slug` drives all copy |
| P1-2 | Service-first → solution-first navigation | `src/App.jsx`, `src/components/{Header,BottomNav}.jsx`, `src/components/home/{Hero,Services}.jsx`, `src/pages/Occasions.jsx` (new) | Home/nav primary path is "moment → bundle"; `/services` still reachable and linked |
| P1-3 | Recommended services inside each bundle | `bundles.ts`, `bundle_items`, picker component | Bundle page renders the ordered recommended slots from the DB, prices resolved server-side |
| P1-4 | Multi-service selection inside a bundle | `src/context/CartContext.jsx`, picker, `BundleSummaryBar` | Ticking several services updates the running total from `POST /api/bundles/:slug/price`; cart shows one bundle line group |
| P1-5 | Optional additional service suggestions | `bundle_suggestions`, `BundleAddonSuggestions.jsx`, `pricing.ts` add-on path | Suggestions appear under the picker, one tap to add, priced through the existing add-on rules |

### Priority 2 — Booking workflow

| # | Task | Files | Acceptance |
|---|---|---|---|
| P2-1 | Flat $100 non-refundable booking fee | `src/core/config.ts`, `src/lib/pricing.ts`, `bookings.booking_fee`, `Checkout.jsx`, `BookingConfirmed.jsx`, TnC copy | Fee is its own line on bundle page, checkout and receipt; charged once per booking; never discounted, never in vendor earnings |
| P2-2 | Consultation request submission flow | `POST /api/bundle-requests`, `src/pages/PlanRequest.jsx`, `BundleConsultationForm.jsx` | Anonymous request succeeds with SG phone + postal, returns `ref`; `/plan/:ref` shows status |
| P2-3 | Backend workflow to customise packages/pricing | `superadmin/src/pages/{BundleRequests,Orders}.tsx`, `PATCH /bookings/:id/quote`, `bundle-requests/:id/convert` | Ops converts a request → quote booking, edits items/prices/discounts/fee, saves a version |
| P2-4 | Customised quotation delivery | `booking_quotes`, `src/lib/email.ts` (`sendCustomQuoteReadyEmail` + accept CTA), `BookingDetail.jsx` | Email links to the quote; customer sees that exact version and its expiry |
| P2-5 | 15% bundle discount | `pricing.ts`, `bundles.discount_pct`, `src/lib/offers.js` | Discount applies only when the bundle's `min_services` is met, shows as "Bundle −15%", and is recomputed server-side |
| P2-6 | Review and complete final checkout | `Checkout.jsx` step 3, `POST /api/bookings`, payment verification | Accept → checkout → card/cash → confirmed; totals match the quote to the cent |

### Priority 3 — Website improvements

| # | Task | Files | Acceptance |
|---|---|---|---|
| P3-1 | "Continue your booking" only when leaving | `src/components/ResumeBookingBar.jsx`, `src/layouts/MainLayout.jsx`, `src/lib/bookingResume.js` | Bar never renders on first paint or while on the service page; appears on exit intent (desktop pointer leaves the top edge; mobile back-gesture/`popstate` or 25s inactivity after navigating away); dismissal suppresses it for 30 min |
| P3-2 | Single-service checkout in three steps | `Checkout.jsx`, `ServiceDetail.jsx` (pass prefill + `step=2`) | Step indicator always visible; no step exceeds one screen of fields; back preserves input |
| P3-3 | No excessive questions at bundle selection | `BundleDetail.jsx`, `BundleServicePicker` | Bundle page asks only occasion/date window; home size, pets and access notes are deferred to checkout step 1 or the consultation form |
| P3-4 | Singapore-only availability reminder | `GET /api/geo`, `src/components/SingaporeNotice.jsx` (new), bundle/checkout pages | Overseas visitors see one dismissible notice ("Kynd currently serves Singapore. You can book for family in SG."); domestic visitors never see it |
| P3-5 | VPN / overseas family bookers not blocked | audit `src/core/session.ts`, `config.ts`, payment verification, new `geo.ts` | No endpoint, CORS rule or payment check reads client IP; SG phone + address bookings succeed from any country; `/api/geo` fails open (`isSingapore: true` when unknown) |

### Priority 4 — Business & marketing

| # | Task | Deliverable |
|---|---|---|
| P4-1 | Initial occasion bundles | 6 permanent bundles seeded by `backend/db/scripts/seed-bundles.mjs` (not in `db.sql`): **New Home & Move-In**, **Move-Out & Handover**, **New Baby & Confinement**, **Weekly Reset (busy household)**, **Festive Prep**, **Elder Care & Companionship** |
| P4-2 | Festive concepts (Christmas, CNY, others) | Campaign drafts: `XMAS2026` (book by mid-Dec, service window 1–24 Dec), `CNY2027` (pre-CNY deep clean + post-visitor reset), `HARI2027`, `DEEPAVALI2027` — each a `campaigns` row plus a promotional bundle clone with its own discount and hero copy |
| P4-3 | Separate permanent bundles from promos/coupons | `bundles.is_promotional` + `campaigns` / `campaign_redemptions`; checkout accepts one campaign code on top of the bundle discount, never two codes; caps enforced in SQL |
| P4-4 | Homepage messaging "Trusted Help for Life's Moments" | `src/components/home/Hero.jsx`, `src/lib/site.js` description, `Seo` defaults, new occasion rail on Home |
| P4-5 | Babysitting / childcare availability | Catalog: new category + subcategories (babysitting, infant care, after-school) created `draft` with `custom_quote` pricing until partners are vetted; surfaced only as a "coming soon" slot in the New Baby bundle |
| P4-6 | Elder care / companionship | Same pattern: category + subcategories (companion visits, eldercare assistance, medical escort) as `custom_quote`, consult-only, no online checkout until compliance sign-off |

---

## 8. Execution order

Ship in slices; each slice is independently deployable and leaves the app
working.

**Progress (updated in-session)**

- Slice 0 — **done**: 7 tables + 9 `bookings` columns in `db.sql`,
  `scripts/migrate-bundles.mjs`, `BOOKING_FEE_SGD`/`BOOKING_FEE_SCOPE` +
  `bookingFeeFor()` in `config.ts`, `priceOrder()` returns
  `subtotal / discount / bundleDiscount / campaignDiscount / bookingFee / total`
  and accepts `bundleId` / `bundleSlug` / `campaignCode` (coupon resolved against
  the live `campaigns` row inside the pricing call). `tsc --noEmit` clean;
  `db.sql` now creates 58 tables; `AGENTS.md` updated.
- Slice 1 — **P3-1, P3-2, P3-4, P3-5 done**; P3-3 still open (needs
  `BundleDetail.jsx` from Slice 2). Storefront `npm run build` clean.
  - P3-1: bar renders only on exit intent (top-edge pointer exit, `popstate`,
    or 25 s idle away from the service page); dismiss hides it 30 min
    (`dismissBookingResume()` / `isResumeDismissed()`).
  - P3-2: `Checkout.jsx` is a 3-step wizard (Details → Payment → Review & pay)
    with a persistent step indicator, per-step validation, `Back` that keeps
    input, and a TnC gate on the final button. Entry at step 2 is honoured via
    `location.state.step` but nothing passes it yet — ServiceDetail/Cart still
    collect details on the checkout page.
  - P3-4/P3-5: `GET /api/geo` (public allowlist) answers from the
    `CF-IPCountry` edge header only and **fails open** (`isSingapore: true` when
    unknown); `SingaporeNotice` on checkout shows one dismissible line for
    explicit non-SG visitors. Audit: the only `req.ip` read in the API is
    `core/rateLimit.ts` (throttling, never gating).
- Slice 2 — **P1-1, P1-3, P1-4, P1-5 done (bundle read path)**; P1-2 partially
  (nav entry only, homepage hero copy is P4-4).
  - `backend/db/src/routes/bundles.ts` mounted at `/api/bundles`: `GET /`
    (live bundles, cached via `core/cache.ts` on `CATALOG_CACHE_SECONDS`),
    `GET /:slug` (items resolved against the live catalog, per-slot unit prices
    through `priceOrder()`, subcategory-only slots ship their live variants,
    suggestions priced from `addons.customer_price` or the catalog),
    `POST /:slug/price` (preview for the running total; only ids that belong to
    the bundle are accepted). `/bundles*` + the price POST are in the public
    allowlist in `core/session.ts`.
  - `backend/db/scripts/seed-bundles.mjs` — six occasion bundles + `XMAS2026` /
    `CNY2027` campaign drafts. Report by default, `--apply` to write; services
    are matched by name (exact, then longest `LIKE`) and unmatched slots are
    reported instead of failing, so it runs against any catalog state.
  - Storefront: `src/lib/bundles.js`, `/help` hub (`src/pages/Occasions.jsx`),
    `/bundles/:slug` (`src/pages/BundleDetail.jsx`) with
    `components/bundles/{BundleServicePicker,BundleAddonSuggestions,BundleSummaryBar}`,
    Header + BottomNav "Occasions" entries, `App.jsx` routes. "Continue" adds
    the ticked services to the cart and stashes `kynd.bundleDraft` in
    `sessionStorage`; the bundle discount/fee attach at checkout in Slice 3.
  - Verified: `tsc --noEmit` clean (API), `vite build` clean (storefront,
    `Occasions` + `BundleDetail` chunks emitted). Seed dry run not executed —
    no MySQL reachable in this environment.
- P3-3 — **done** with the same page: `/bundles/:slug` asks only which services
  and (later) the date; home size, pets and access notes stay at checkout step 1
  or with the consultant.
- Slice 3 — **P2-5 and the fee plumbing done (money path)**; the fee stays at 0
  until `BOOKING_FEE_SCOPE` is switched on (P2-1 policy sign-off, §10).
  - `priceOrder()` now resolves `bundleId` / `bundleSlug` against the live
    `bundles` row (a promotional bundle must also have a live campaign inside its
    window), discounts the **service** subtotal by `bundles.discount_pct`
    (clamped 0–50%) once at least `min_services` services are priced, and never
    discounts add-ons. It replaces the generic `offer=bundle` discount instead of
    stacking with it, and returns `bundleId` / `bundleSlug` / `campaignCode` so
    the caller knows what applied. A pre-migration database (missing
    `bundles`/`campaigns`) yields no discount instead of a 500.
  - `/payments/quote`, `/payments/create-intent` and `POST /api/bookings` accept
    and forward `bundleSlug` / `bundleId` / `campaignCode`; `POST /api/bookings`
    persists `bundle_id` / `bundle_slug` / `campaign_code` / `bundle_discount` /
    `booking_fee` and returns `bundleDiscount` / `campaignDiscount` /
    `bookingFee` / `bundleSlug` / `campaignCode`. The card-recovery snapshot
    (`ORDER_FIELDS` in `lib/paymentCheckouts.ts`) carries the same three inputs,
    so a recovered paid checkout re-prices identically.
  - Checkout: reads `kynd.bundleDraft` (`bundleSlug`, `campaignCode`, ticked
    `addOns`), sends it with every price call, lists add-ons in the summary,
    labels the discount "Bundle discount" (or the campaign code), shows the
    booking-fee line, and clears the draft after the booking exists.
    `BookingConfirmed` prints add-ons, discount and fee lines; `BundleDetail`
    now defaults a subcategory slot to its cheapest priced variant, rounds its
    pre-quote estimate to 2 dp, guards a missing discount field, and blocks the
    hand-off with a visible notice when a checked slot is quote-only instead of
    silently dropping it.
  - `seed-bundles.mjs` can now seed subcategory-only slots
    (`{ subcategory: 'General Home Cleaning' }` → `bundle_items.subcategory_id`,
    label included) and `Weekly Reset` uses one, so the variant-slot path is
    exercised by seed data. `GET /bundles/:slug` ships `subcategoryId` + `label`
    + live `options[]` for those slots and prices the cheapest option as the
    slot's `unitPrice` (no priced variant → `quoteOnly`).
  - `POST /api/bundles/:slug/price` is now throttled by the `bundle-price`
    policy in `core/rateLimit.ts` (60 per 15 min per IP, shared MySQL counter
    mounted ahead of the auth gate).
  - Verified: `tsc --noEmit` clean (API), `vite build` clean (storefront),
    `node --check scripts/seed-bundles.mjs`. Live DB steps still unrun: dry run →
    `migrate-bundles.mjs --apply` → `seed-bundles.mjs --apply`.
- P4-1/P4-2 authoring — **done** (bundles are created from the console now, not a
  seed script): `backend/db/src/routes/admin-bundles.ts` at `/api/admin/bundles`
  (`GET /`, `GET /options`, `POST /`, `PUT|PATCH|DELETE /:id`, `POST /campaigns`,
  `PATCH /campaigns/:id`) + `superadmin/src/pages/Bundles.tsx` (`/bundles`,
  sidebar "Occasions"). Every write calls `clearPublicBundleCache()`, so a
  publish is live on the storefront's next request. Verified on the deployed
  stack: options 200 (122 services / 22 subcategories), create 201, draft 404 in
  public, publish 200, duplicate slug 409, delete 200, cache TTL expiry 404, no
  residual rows. The seed script stays as an optional fixture. Still open:
  P2-2/P2-3/P2-4 (consultation → quote), P4-4 occasion rail on Home,
  P4-5/P4-6 draft categories, `BOOKING_FEE_SCOPE` sign-off (§10).

**Slice 0 — Foundations (no visible change)**
1. `campaigns`, `bundles`, `bundle_items`, `bundle_suggestions`,
   `campaign_redemptions`, `bundle_requests`, `booking_quotes` in `db.sql` +
   `scripts/migrate-bundles.mjs` (report → `--apply`).
2. `bookings` columns via guarded migrations.
3. `BOOKING_FEE_*` in `src/core/config.ts`; `priceOrder()` returns
   `subtotal / bundleDiscount / campaignDiscount / bookingFee / total`
   (fee defaults to 0 until P2-1 flips the scope on).
4. Typecheck: `cd backend/db && npx tsc -p tsconfig.json --noEmit`.
5. Update `AGENTS.md` (new tables, `/api/bundles`, fee config, 58-table count)
   in the same commit so the repo notes never drift.

**Slice 1 — Priority 3 quick wins** (highest perceived value, lowest risk)
P3-1 resume bar → P3-2 checkout wizard → P3-3 question trimming → P3-4/P3-5
geo notice + fail-open audit. Verify with `npm run build` in the storefront.

**Slice 2 — Bundle read path**
`bundles.ts` public routes + cache, `seed-bundles.mjs`, `src/lib/bundles.js`,
`/help` hub, `BundleDetail` with picker/suggestions/summary. No checkout change
yet (summary links to `/cart`).

**Slice 3 — Money path**
P2-5 discount wiring, P2-1 booking fee on, `POST /api/bundles/:slug/price`
driving the summary, checkout step 3 fee line, `BookingConfirmed` receipt.

**Slice 4 — Consultation + quotes**
P2-2 request flow → superadmin Bundle Requests → `convert` → P2-3 quote editor →
P2-4 `booking_quotes` version + email → P2-6 accept & pay. Reuses
`sendCustomQuoteReadyEmail` and `PATCH /bookings/:id/quote`.

**Slice 5 — Marketing**
P4-1/P4-2 seed content, P4-3 campaign code box at checkout, P4-4 homepage copy,
P4-5/P4-6 draft categories.

---

## 9. Verification

```bash
# API
cd backend/db && npm run build && npx tsc -p tsconfig.json --noEmit
node scripts/migrate-bundles.mjs            # report
node scripts/migrate-bundles.mjs --apply    # write
node --test scripts/test-provider-assignment.mjs
node --test scripts/test-vendor-finance.mjs   # fee must not change vendor net

# Storefront
npm run build            # storefront (dist/)
npm run build:all        # every app + API

# Superadmin (TypeScript)
cd superadmin && npx tsc -p tsconfig.json --noEmit
```

Manual smoke, per slice: anonymous `/help` → bundle → tick 2 services → total
shows −15% + S$100 fee → checkout 3 steps → cash booking → superadmin Orders
shows the fee; then a consultation request → convert → quote → email link →
accept → pay.

---

## 10. Open decisions (need client sign-off before Slice 3)

1. **Fee scope** — $100 per *bundle* booking (plan default) or per *every*
   booking including a single service? `BOOKING_FEE_SCOPE` makes it a config
   flip, but the checkout copy and the TnC wording depend on the answer.
2. **Fee vs discount order** — plan charges the fee after discounts (customer
   pays `services − 15% + 100`). Confirm it is not also reduced by the bundle
   discount.
3. **Stacking** — plan allows bundle discount + one campaign code, never two
   codes. Confirm if festive campaigns should instead *replace* the 15%.
4. **Refund of the fee** — non-refundable even if Kynd cancels? Plan: refundable
   only when Kynd cannot deliver; wording needed in `src/pages/Legal.jsx`
   (`TnC` + `CancellationPolicy` exports).
5. **Bundle minimum** — 2 services (`min_services`) to earn 15%, while the
   existing offer code requires 3. Confirm which threshold the marketing copy
   should state.
