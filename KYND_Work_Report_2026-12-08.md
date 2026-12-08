# KYND — Daily Engineering & Deployment Report (2026-12-08)

**Branch:** `main`  
**Commits:** `2e3f5e6` (launch decisions implementation & deploy) + follow-up commit (Foot Massage artwork & daily report)  
**Production Server:** `62.146.237.240` (`/var/www/KYND-Web-App`)

---

## 1. Stakeholder Decisions Recorded
- Recorded all stakeholder responses from `markdowntotext-202612071321.pdf` in `KYND_Open_Questions_and_Decisions.md`, including engineering recommendations:
  - **Email provider:** Resend (`Kynd <hello@kynd.sg>`).
  - **B2B portal split:** Subdomain split (`partner.kyndpro.com` for Partner OS, `agent.kyndpro.com` for Field Agent app) — cleanest and most future-proof since both are already separate SPAs.
  - **Catalog rename:** Rename both the Cleaning subcategory (`General Home Cleaning`) and all individual service rows (`General Home Cleaning 2hr`, etc.).

---

## 2. Payments & Automated Recurring Billing
- **Airwallex Card-on-File Monthly Renewals:**
  - Added `createAirwallexCustomer`, `listVerifiedPaymentConsents`, and `confirmPaymentIntentWithConsent` in `backend/db/src/lib/airwallex.ts`.
  - Created `backend/db/src/lib/recurringBilling.ts` with `addOneCalendarMonthSgt` (exact same date & wall-clock time next month in SGT), `ensureAirwallexCustomerId`, `resolveConsentIdForIntent`, and `runRecurringBillingBatch`.
  - Updated `POST /api/payments/create-intent` (`backend/db/src/routes/payments.ts`) and `src/pages/Checkout.jsx` to pass `customer_id` and `mode: 'recurring'` (`next_triggered_by: 'merchant'`) on recurring card checkouts.
  - Updated `POST /api/bookings` (`backend/db/src/routes/bookings.ts`) to store `billing_amount` (exact checkout value), `next_billing_at`, and `airwallex_consent_id`.
  - Added `POST /api/internal/charge-recurring` (`backend/db/src/routes/internal.ts`) backed by idempotent `recurring_billing_cycles` rows and MySQL `GET_LOCK('charge_recurring_billing', 0)`.
- **Cash After Service Cap (S\$250):**
  - Enforced `MAX_CASH_ORDER_TOTAL` (default `250`) in `backend/db/src/lib/pricing.ts`, `backend/db/src/routes/bookings.ts`, and `src/pages/Checkout.jsx` (one-time orders over S\$250 require card payment).

---

## 3. Offers, Discounts & Referrals
- **Offer Stacking with Recurring Plans:** Verified and preserved Month 1 promo/referral stacking with recurring plan discounts; included `recurrence` in checkout quote requests.
- **Auto-Apply Best Deal:** Added `pickBestOffer()` in `src/lib/offers.js` and auto-applied the highest-value eligible offer automatically at checkout in `src/pages/Checkout.jsx` with a discount summary line.
- **First-Booking-Only Referral Rule:** Enforced that referral codes can only be used on a referee's first non-cancelled booking in `backend/db/src/lib/referrals.ts` and `backend/db/src/lib/pricing.ts`.
- **S\$10 Referrer Reward on Completion Only:**
  - Added `referral_rewards` table and `awardReferralRewardOnCompletion()` in `backend/db/src/lib/referrals.ts`.
  - Triggered automatically when a booking or visit transitions to `completed` in `backend/db/src/routes/provider.ts`, `backend/db/src/lib/occurrences.ts`, and `backend/db/src/routes/vendor.ts` (prevents book-and-cancel abuse).
  - Earned credits are surfaced on `/api/auth/session` and `/api/auth/login` and redeemable as `referral_credit` (S\$10 off).

---

## 4. Transactional Emails & Email Verification Gate
- **Sender & Support Contact:** Updated default sender to `Kynd <hello@kynd.sg>` and footer reply address to `hello@kynd.sg` in `backend/db/src/lib/email.ts`.
- **Email Verification Gate on Signup:**
  - `POST /api/auth/signup` (`backend/db/src/routes/auth.ts`) generates a 24-hour SHA-256-hashed verification token, sets `email_verified = 0`, and sends `sendEmailVerificationEmail`.
  - Added `POST /api/auth/verify-email` and `POST /api/auth/resend-verification`.
  - Created `src/pages/VerifyEmail.jsx` and registered `/verify-email` in `src/App.jsx`.
  - Gated `POST /api/payments/create-intent` and `POST /api/bookings` (`403 EMAIL_NOT_VERIFIED`) with a clear verification banner and one-click resend button in `src/pages/Checkout.jsx`.

---

## 5. Rescheduling & Field Agent Visibility
- **Hidden Post-Checkout Field Agent Identity:** Removed individual Field Agent name/avatar/rating displays from `src/pages/BookingConfirmed.jsx` and `src/pages/Bookings.jsx`, showing verified Kynd Partner delivery confirmation instead.
- **Customer + Partner Reschedule Notifications:** Updated `PATCH /api/bookings/:id` in `backend/db/src/routes/bookings.ts` to email both the customer and the Partner owner (`sendPartnerRescheduleNoticeEmail`) so the Partner manages crew assignment in Partner OS (which then alerts the Field Agent).

---

## 6. Semi-Custom Packages, Parent-Child Orders & Bundle Config
- **Quote-First Semi-Custom Packages:** Added `POST /api/bookings/package-quote` (creates unified parent booking with `is_custom_quote = 1, quote_status = 'pending_call'`) and `PATCH /api/bookings/:id/quote` (ops updates final quote + emails customer via `sendCustomQuoteReadyEmail`) in `backend/db/src/routes/bookings.ts`.
- **Unified Parent + Linked Child Bookings:** Added `POST /api/bookings/:id/split-children` to split multi-service packages into linked child bookings (`parent_booking_id`) per Partner with optional staggered start times.
- **Configurable Bundle Discount % (3+ Services):** Added `bundle_discount_pct` (default `15%`) across `db.sql`, `service-subcategories-db.ts`, `service-subcategories.ts`, `pricing.ts`, Superadmin `ServiceSubcategories.tsx`, and storefront `SubcategoryDetail.jsx`.

---

## 7. B2B Portal Split & Terminology Sweep
- **B2B Portal Links:** Added subtle **Partner Portal** and **Field Agent Portal** links to customer `src/pages/Login.jsx` (configurable via `VITE_PARTNER_PORTAL_URL` / `VITE_AGENT_PORTAL_URL`).
- **Subdomain Config:** Added `https://partner.kyndpro.com` and `https://agent.kyndpro.com` to `backend/db/src/http/cors.ts` and created `docker/nginx-subdomains.conf`.
- **Terminology Sweep:** Standardized copy to **Kynd**, **Partner**, and **Field Agent** in `backend/db/src/lib/whatsapp.ts`, `src/pages/BookingDetail.jsx`, `src/pages/Bookings.jsx`, `vendor/index.html`, `vendor/src/pages/Login.jsx`, and `superadmin/src/components/Sidebar.tsx`.

---

## 8. Catalog Hygiene, Artwork & Production Deployment (`62.146.237.240`)
- **Foot Massage Artwork:** Generated editorial lifestyle artwork and saved to `backend/db/public/images/foot-massage.jpg` (deployed live and wired into `rename-general-package.mjs`).
- **Schema & Migrations Applied on Production MySQL:**
  - Ran `migrate-launch-decisions.mjs --apply` — added all 12 new columns and created `recurring_billing_cycles` and `referral_rewards`.
  - Ran `rename-general-package.mjs --apply` — renamed all 6 `General Package ...` rows (`id=1008..1013`) to `General Home Cleaning ...`.
  - Ran `purge-legacy-bookings.mjs --apply` — purged all **16** pre-launch test bookings and dependent records cleanly.
- **Docker Rebuild & Health Checks:**
  - Pulled `origin/main` and rebuilt/restarted `kynd-web-app-backend-1` and `kynd-web-app-web-1` (zero MySQL downtime).
  - Verified HTTP `200` on `/`, `/api/cities`, and `/api/service-subcategories`.
- **Server Cron Jobs Installed (`/usr/local/sbin/kynd-cron.sh`):**
  - `*/15 * * * * /usr/local/sbin/kynd-cron.sh charge-recurring` (tested live → `{"due":0,"charged":0,"failed":0,"errors":[]}`).
  - `0 * * * * /usr/local/sbin/kynd-cron.sh dispatch-due`.

---

## 9. Remaining Ops / Env Items
- Add `RESEND_API_KEY`, `EMAIL_FROM="Kynd <hello@kynd.sg>"`, and `AIRWALLEX_WEBHOOK_SECRET` to `/var/www/KYND-Web-App/.env.docker` once provisioned (`INTERNAL_API_TOKEN`, `AIRWALLEX_ENV`, `AIRWALLEX_CLIENT_ID`, and `AIRWALLEX_API_KEY` are already set).
- Provision DNS A/CNAME records & SSL certificates for `partner.kyndpro.com` and `agent.kyndpro.com` using `docker/nginx-subdomains.conf`.
- Pending `@Muhammad`: final sign-off on the S\$250 Cash cap and per-category cancellation cutoff windows.
