# KYND — Open Questions, Doubts & Product Decisions

This document tracks product, commercial, operational, and technical decisions across Phases 1–6 before production launch.

> **Updated:** Stakeholder responses recorded below. Items marked **Decided** are ready for implementation; items marked **Pending** await final input from `@Muhammad` / Ops.

---

## 1. Payments & Recurring Billing

1. **Automated recurring monthly charges (Airwallex):**
   - Today, recurring bookings clearly state **“Billed monthly in advance by card”** and disallow Cash After Service, while Airwallex creates a single `PaymentIntent` for checkout.
   - **Decision (`Decided`):** Implement **automated recurring monthly charges** (Airwallex Payment Consents / Billing Subscriptions) charging the upcoming month on the exact anniversary date & time of the first purchase.
2. **Upfront billing calculation for custom/variable recurring plans:**
   - **Decision (`Decided`):** Charge the **exact checkout value** calculated transparently from the customer's selected schedule/visits. Keep the current checkout cost calculation logic.
3. **Airwallex credentials & environment:**
   - **Decision (`Engineering / Ops`):** Engineering team to configure sandbox & production `AIRWALLEX_CLIENT_ID`, `AIRWALLEX_API_KEY`, `AIRWALLEX_WEBHOOK_SECRET` in `backend/db/.env.local` / prod env and register `POST https://<domain>/api/payments/webhook` in the Airwallex dashboard.
4. **Cash After Service policy:**
   - **Decision (`Pending @Muhammad`):** Cap Cash After Service at **S\$250** for one-time bookings (recurring bookings remain card-only). Awaiting final alignment from `@Muhammad`.

---

## 2. Offers, Discounts & Referrals

1. **Offer stacking with recurring plans:**
   - **Decision (`Decided`):** **Allow stacking** — customers can apply a one-time promo or referral discount on Month 1 *in addition* to the recurring plan discount.
2. **Referral code usage rules:**
   - **Decision (`Decided`):**
     - Referee can use a referral code on their **first booking only**.
     - Referrer earns a **S\$10 discount/voucher** automatically **only after the referee's booking reaches `completed`** status (prevents book-and-cancel abuse).
3. **Auto-applying the best discount code:**
   - **Decision (`Decided`):** **Auto-apply** the highest-value eligible offer automatically at checkout (while still allowing customers to inspect or switch codes in the Offer Modal).

---

## 3. Transactional Email Integration

1. **Email provider choice:**
   - **Decision (`Decided — Engineering Choice`):** Use **Resend** (already integrated in [email.ts](file:///c:/KYND-Web-App/backend/db/src/lib/email.ts); cleanest SPF/DKIM/DMARC DNS setup, 3,000 free emails/month, built-in delivery logs). Configure DNS records on the active sending domain.
2. **Sender address:**
   - **Decision (`Decided`):** Send all transactional emails from **`Kynd <hello@kynd.sg>`** (or `hello@kyndpro.com` matching the verified sending domain) so replies go directly to the team.
3. **Email verification gate on signup:**
   - **Decision (`Decided`):** **Require email confirmation** (verification link/code) before booking to prevent mistyped email addresses.

---

## 4. Rescheduling & Field Agent Assignment

1. **Fallback when no replacement Field Agent is immediately available & Field Agent visibility:**
   - **Decision (`Decided`):**
     - With 1–2 partners at launch, keep **automatic assignment** without offering customer preference for specific Field Agents.
     - **Hide Field Agent identity post-checkout** on the customer storefront (confirm delivery based on their booking requirements instead).
     - Allow reschedules to proceed so the Partner/Ops can cover them.
2. **Customer & Partner notifications on reassignment:**
   - **Decision (`Decided`):** Notify **Customer** and **Partner** on reschedule/reassignment. Partner manages crew scheduling in Partner OS and assigns the Field Agent, which then triggers the **Field Agent alert**.
3. **Free reschedule/cancel cutoff window:**
   - **Decision (`Pending @Muhammad`):** Per-service-type cutoff windows to be negotiated with suppliers (`@Muhammad` FYA). Keep 2-hour default for now, and design cutoff windows to be configurable per category/subcategory.

---

## 5. Customizable Packages ("Party at Home" USP)

1. **Staggered timing & checkout flow for semi-custom packages:**
   - **Decision (`Decided`):** Treat as **semi-custom quote-first packages**:
     1. Customer selects desired services & durations.
     2. Ops calls the customer to confirm full details and staggered timings.
     3. Ops updates the final quote in the backend.
     4. Customer completes checkout and Kynd delivers.
2. **Multi-Partner fulfillment:**
   - **Decision (`Decided`):** **Unified parent order + linked child bookings** per Partner/service (not independent bookings), coordinated by Kynd ops.
3. **Bundle discount rules:**
   - **Decision (`Decided`):** **3+ services** unlocks the bundle discount, with the **discount % configurable in Superadmin**.

---

## 6. B2B Portal Split & Terminology

1. **`partner.kyndpro.com` & `agent.kyndpro.com` domain & routing:**
   - **Decision (`Decided — Engineering Clarification`):**
     - **Subdomain split (`partner.kyndpro.com` for Partner OS + `agent.kyndpro.com` for Field Agent app) is the cleanest, least complex, and most future-proof option.** Because `vendor/` and `provider/` are already separate SPAs, Nginx/Docker can serve each at its own subdomain root (`/`) with clean URLs, independent mobile PWA installability for Field Agents, and shared API access (`kyndpro.com/api`). Only requires 2 DNS records, SSL certs, and updating `ALLOWED_ORIGINS`.
     - Add a **subtle B2B portal link** inside the customer login page (and/or footer).
2. **Terminology sweep scope:**
   - **Decision (`Decided`):** Execute a full terminology sweep across **Partner OS (`vendor/`)**, **Field Agent app (`provider/`)**, **Superadmin (`superadmin/`)**, and **WhatsApp/email messages** to standardize on **Partner** and **Field Agent**.

---

## 7. Catalog, CMS & Data Hygiene

1. **Running DB rename migration:**
   - **Decision (`Decided — Engineering Choice`):** Run [rename-general-package.mjs](file:///c:/KYND-Web-App/backend/db/scripts/rename-general-package.mjs) on staging/prod DB **and** rename both the subcategory (`General Home Cleaning`, slug `general-home-cleaning`) and its individual service rows (`General Home Cleaning 2hr`, etc.) so storefront URLs and labels stay clean.
2. **Missing service artwork (e.g. Foot Massage):**
   - **Decision (`Decided`):** **Generate consistent artwork** for Foot Massage (and any other services missing images) matching existing catalog visuals, and replace the `"jhhbk"` placeholder description.
3. **CMS content ownership:**
   - **Decision (`Decided — Deferred`):** Keep the current 5 CMS pages for now; additional pages (*Safety & Trust*, *How It Works*, *Partner Terms*) will be decided later.
4. **Booking ID migration:**
   - **Decision (`Decided`):** **Purge legacy/test bookings** before production launch so all live bookings start clean with `KYND-XXXXXX` IDs.
