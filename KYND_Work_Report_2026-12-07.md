# KYND — Daily Engineering & Deployment Report (7 Dec 2026)

## Executive Summary
Today we completed all **6 phases** of the customer-experience & platform roadmap, redesigned the homepage **Hero section for mobile and responsive breakpoints**, pushed all commits to `https://github.com/ft-acc/KYND-Web-App.git` (`main`), updated the production server’s git remote, applied the live catalog rename migration, and deployed & verified the full stack on `62.146.237.240`.

---

## 1. Phase-by-Phase Work Completed

### Phase 1 — Checkout Unblock & Quick UX Fixes
- **Fixed `"Checking price..."` deadlock** ([ServiceDetail.jsx](file:///c:/KYND-Web-App/src/pages/ServiceDetail.jsx), [Checkout.jsx](file:///c:/KYND-Web-App/src/pages/Checkout.jsx)):
  - Quote requests now wait cleanly for `sessionReady` after post-signup/login redirects and always reset `quoteLoading` when skipped.
  - Separated `quoteLoading` from `quoteFailed`: if pricing fails or doesn’t match, the CTA switches to an actionable **`Retry price check`** button instead of staying stuck on `"Checking price..."`.
- **Removed recurring calendar legend on Scheduled (one-time) mode** ([ServiceDetail.jsx](file:///c:/KYND-Web-App/src/pages/ServiceDetail.jsx)):
  - Hid `First visit` / `Repeat visits` legend in `ScheduledPanel` and in `SessionPlanPanel` when `plan.id === 'once'` (heading updated to `"Session date"`).
- **Homepage search & `"General Home Cleaning"` naming** ([Hero.jsx](file:///c:/KYND-Web-App/src/components/home/Hero.jsx), [rename-general-package.mjs](file:///c:/KYND-Web-App/backend/db/scripts/rename-general-package.mjs)):
  - Added multi-word token search, keyword aliases (`home cleaning`, `house cleaning`, `aircon`, `babysitter`, `massage`), and fixed the `meta` field bug (`s.category` / `s.subcategory`).
  - Added idempotent migration script `backend/db/scripts/rename-general-package.mjs` and applied it to production MySQL (renamed `catalog_subcategories.id=103` from `"General Package"` → `"General Home Cleaning"`).
- **Improved `"Apply a discount"` button UX** ([ServiceDetail.jsx](file:///c:/KYND-Web-App/src/pages/ServiceDetail.jsx)):
  - Restyled with a terracotta border, soft accent background, `Tag` icon, and `"View offers >"` cue so it clearly reads as an interactive button.
- **Added missing service icons** ([serviceIcon.js](file:///c:/KYND-Web-App/src/lib/serviceIcon.js)):
  - Added Lucide icons for **Foot Massage / Reflexology / Pedicure** (`Footprints`), **Massage / Spa / Wellness / Facial** (`Flower2`), **Hair / Salon** (`Scissors`), **Nails / Manicure** (`Hand`), **Aircon** (`AirVent`), **Office** (`Building2`), **Tutoring** (`GraduationCap`), **Party / Events** (`PartyPopper`), **Pets** (`PawPrint`), and **Moving** (`Package`).

### Phase 2 — Transactional Email Integration
- **Zero-dependency email module** ([email.ts](file:///c:/KYND-Web-App/backend/db/src/lib/email.ts)):
  - Supports **Resend** (`RESEND_API_KEY`), **Postmark** (`POSTMARK_SERVER_TOKEN`), and **SendGrid** (`SENDGRID_API_KEY`) via native `fetch`, with safe dry-run logging when unconfigured.
- **Wired email triggers** ([auth.ts](file:///c:/KYND-Web-App/backend/db/src/routes/auth.ts), [bookings.ts](file:///c:/KYND-Web-App/backend/db/src/routes/bookings.ts)):
  - **Signup confirmation / Welcome email** (includes customer’s unique referral code).
  - **Password reset email** (`POST /api/auth/forgot-password` & `POST /api/auth/reset-password` with 1-hour HMAC-signed reset token when configured).
  - **Booking confirmation email** (`POST /api/bookings`).
  - **Reschedule confirmation email** (`PATCH /api/bookings/:id`).
- **Environment docs updated** ([.env.example](file:///c:/KYND-Web-App/backend/db/.env.example)).

### Phase 3 — Recurring Billing UX, Offers Lock-In & Smart Rescheduling
- **Monthly-in-advance recurring billing & card-only enforcement** ([ServiceDetail.jsx](file:///c:/KYND-Web-App/src/pages/ServiceDetail.jsx), [Checkout.jsx](file:///c:/KYND-Web-App/src/pages/Checkout.jsx), [bookings.ts](file:///c:/KYND-Web-App/backend/db/src/routes/bookings.ts)):
  - Added clear **"Billed monthly in advance"** callout with per-visit and estimated monthly cost plus pause/cancel terms.
  - Hidden/disabled Cash After Service (`cod`) for recurring plans on the frontend and rejected with `400` on `POST /api/bookings` (kept for one-time bookings only).
- **One-time offers vs. repeat recurring discounts** ([ServiceDetail.jsx](file:///c:/KYND-Web-App/src/pages/ServiceDetail.jsx)):
  - Clarified in the Discount card and Offer modal that promo/referral codes are one-time use while recurring plan discounts apply automatically to every visit.
- **`Updated Schedule` tag on rescheduled bookings** ([BookingDetail.jsx](file:///c:/KYND-Web-App/src/pages/BookingDetail.jsx)):
  - Displays an amber **`Updated Schedule`** pill in the booking header and **When** card along with the `from … to …` reschedule note.
- **Smart Field Agent fallback on reschedule** ([bookings.ts](file:///c:/KYND-Web-App/backend/db/src/routes/bookings.ts)):
  - When the assigned Field Agent is busy at the new slot, both `PATCH /api/bookings/:id` and `PATCH /api/bookings/:id/occurrences/:occId` check the locked city roster for another qualified active Field Agent and reassign automatically (or flag `reassignNeeded: true` for ops cover) instead of blocking the customer.

### Phase 4 — Booking Drop-Off Recovery & Standard Pages CMS
- **Booking Drop-Off Recovery** ([bookingResume.js](file:///c:/KYND-Web-App/src/lib/bookingResume.js), [ResumeBookingBar.jsx](file:///c:/KYND-Web-App/src/components/ResumeBookingBar.jsx), [MainLayout.jsx](file:///c:/KYND-Web-App/src/layouts/MainLayout.jsx), [ServiceDetail.jsx](file:///c:/KYND-Web-App/src/pages/ServiceDetail.jsx), [BookingConfirmed.jsx](file:///c:/KYND-Web-App/src/pages/BookingConfirmed.jsx)):
  - Persists in-progress booking drafts and surfaces a floating **"Continue your booking"** bar with a one-tap **Resume** button and dismiss option when navigating away; auto-clears on booking confirmation.
- **Pages CMS (Backend + Superadmin + Storefront):**
  - Added `cms_pages` table to [db.sql](file:///c:/KYND-Web-App/backend/db/db.sql), new API router [pages.ts](file:///c:/KYND-Web-App/backend/db/src/routes/pages.ts), mounted in [index.ts](file:///c:/KYND-Web-App/backend/db/src/routes/index.ts), and allowlisted public `GET /pages` + `GET /pages/:slug` in [session.ts](file:///c:/KYND-Web-App/backend/db/src/http/session.ts).
  - Built Superadmin **Pages CMS** editor ([PagesCms.tsx](file:///c:/KYND-Web-App/superadmin/src/pages/PagesCms.tsx)) wired into [App.tsx](file:///c:/KYND-Web-App/superadmin/src/App.tsx) and [Sidebar.tsx](file:///c:/KYND-Web-App/superadmin/src/components/Sidebar.tsx) with live preview and reset-to-default.
  - Wired [About.jsx](file:///c:/KYND-Web-App/src/pages/About.jsx), [Legal.jsx](file:///c:/KYND-Web-App/src/pages/Legal.jsx), and [FAQ.jsx](file:///c:/KYND-Web-App/src/pages/FAQ.jsx) via [cmsPages.js](file:///c:/KYND-Web-App/src/lib/cmsPages.js) and [CmsContent.jsx](file:///c:/KYND-Web-App/src/components/CmsContent.jsx) with automatic fallback to built-in copy.

### Phase 5 — Reimagined Customizable Packages (*Party at Home* USP)
- **Customizable Package Builder** ([SubcategoryDetail.jsx](file:///c:/KYND-Web-App/src/pages/SubcategoryDetail.jsx)):
  - Groups curated package services into **core service families** and loads all live catalog variants — never assuming home size, headcount, duration, or treatment type upfront.
  - Lets customers toggle core services on/off, add extra catalog services via **“+ Add more services to this package”**, customize each service inline (optional home size suggestion, variant selector, contextual headcount stepper, per-service note), choose ASAP/Scheduled date & time, and unlock **15% bundle savings** on 3+ services.
- **Direct Multi-Service Package Checkout** ([Checkout.jsx](file:///c:/KYND-Web-App/src/pages/Checkout.jsx)):
  - Accepts custom package `items`, `offer`, and `notes` via navigation state and preserves them across `/login` redirects.

### Phase 6 — Terminology Lock-In, B2B Sign-In Split, Short Booking IDs & Polish
- **Short Booking IDs** ([bookingInput.ts](file:///c:/KYND-Web-App/backend/db/src/lib/bookingInput.ts)):
  - Simplified from `KYND-<32-char UUID>` to compact 6-character unambiguous IDs (`KYND-XXXXXX`).
- **Customer-only storefront Sign-In / Sign-Up** ([Login.jsx](file:///c:/KYND-Web-App/src/pages/Login.jsx), [Signup.jsx](file:///c:/KYND-Web-App/src/pages/Signup.jsx)):
  - Removed Partner/Field Agent role switcher tabs from default customer `/login` and `/signup`, keeping `?role=vendor` and `?role=provider` working for B2B links (`partner.kyndpro.com`).
- **Terminology Lock-In (`Field Agent` & `Partner`)** across customer-facing pages ([BookingDetail.jsx](file:///c:/KYND-Web-App/src/pages/BookingDetail.jsx), [ServiceDetail.jsx](file:///c:/KYND-Web-App/src/pages/ServiceDetail.jsx), [Legal.jsx](file:///c:/KYND-Web-App/src/pages/Legal.jsx), [Login.jsx](file:///c:/KYND-Web-App/src/pages/Login.jsx), [Signup.jsx](file:///c:/KYND-Web-App/src/pages/Signup.jsx)).
- **Best-Code Highlight** ([ServiceDetail.jsx](file:///c:/KYND-Web-App/src/pages/ServiceDetail.jsx)):
  - Automatically highlights the highest-value applicable offer in `OfferModal` with a **`Best deal`** badge.

### Mobile & Responsive Hero Redesign
- **Redesigned Hero** ([Hero.jsx](file:///c:/KYND-Web-App/src/components/home/Hero.jsx)):
  - Replaced the mobile full-viewport background overlay with a clean stacked layout: trust pill → fluid headline & subtitle → front-and-center search bar (downward scrollable dropdown) → 1-tap horizontally scrollable popular service chips → framed rounded `16:10` / `16:9` hero card with a `4.8★ · Trusted across Singapore` badge.
  - Added `Popular:` quick-pick chips and matching rounded photo framing on tablet/desktop.

---

## 2. Git Commits Pushed (`origin/main`)

| Commit | Summary |
|---|---|
| `194a4a4` | Implement Phases 1–6: checkout fixes, recurring UX, smart reschedule, Pages CMS, customizable package builder, email integration, and terminology |
| `ed87de5` | Include provider local `useBookingMessages` hook for Docker gateway build |
| `fc7397d` | Include `sharp` in `backend/db/package.json` and `package-lock.json` |
| `fe39b83` | Allow backend startup in production before Airwallex keys are configured |
| `e16a74a` | Redesign Hero section for mobile and responsive breakpoints |

---

## 3. Production Deployment & Live Verification (`62.146.237.240`)

- **Server path:** `/var/www/KYND-Web-App`
- **Git remote updated:** Switched server `origin` from `suraksha2/KYND-Web-App.git` to `https://github.com/ft-acc/KYND-Web-App.git` and set `main` to track `origin/main` at `e16a74a`.
- **Docker Compose stack rebuilt & verified:**
  - `kynd-web-app-web-1` — Running (`storefront: 200`, `superadmin: 200`)
  - `kynd-web-app-backend-1` — Running (`api_pages: 200`, `api_catalog: 200`)
  - `kynd-web-app-mysql-1` — Running (`healthy`)
- **Live DB updates:**
  - `cms_pages` table created automatically and serving all 5 standard pages.
  - Renamed `catalog_subcategories.id=103` from **`General Package`** → **`General Home Cleaning`**.

---

## 4. Documentation & Next Steps

- **Open product/commercial decisions:** Documented in [KYND_Open_Questions_and_Decisions.md](file:///c:/KYND-Web-App/KYND_Open_Questions_and_Decisions.md).
- **To activate live Email & Card Payments on production:** Add `RESEND_API_KEY` (or `POSTMARK_SERVER_TOKEN` / `SENDGRID_API_KEY`), `EMAIL_FROM`, and Airwallex credentials (`AIRWALLEX_CLIENT_ID`, `AIRWALLEX_API_KEY`, `AIRWALLEX_WEBHOOK_SECRET`) to `/var/www/KYND-Web-App/.env.docker` and restart `backend`.
