# KYND — Open Questions, Doubts & Product Decisions

This document lists the remaining product, commercial, operational, and technical questions across Phases 1–6 that need team alignment before production launch.

---

## 1. Payments & Recurring Billing

1. **Automated recurring monthly charges (Airwallex):**
   - Today, recurring bookings clearly state **“Billed monthly in advance by card”** and disallow Cash After Service, while Airwallex creates a single `PaymentIntent` for checkout.
   - **Question:** For Month 2 onward, do you want **automated card-on-file recurring charges** (Airwallex Payment Consents / Billing Subscriptions), or manual monthly payment links sent before the next cycle?
2. **Upfront billing calculation for custom/variable recurring plans:**
   - For Weekly (4 visits/mo), Every 2 weeks (2 visits/mo), and Monthly (1 visit/mo), the monthly total is straightforward.
   - **Question:** For irregular custom frequencies (e.g. *3 times/week* or *Mon–Fri*), should Month 1 charge the exact number of scheduled visits in the upcoming 30-day window, or a fixed 4-week multiplier?
3. **Airwallex credentials & environment:**
   - **Question:** Are Airwallex **demo (sandbox)** and **production** API keys (`AIRWALLEX_CLIENT_ID`, `AIRWALLEX_API_KEY`, `AIRWALLEX_WEBHOOK_SECRET`) ready to add to `backend/db/.env.local` and production env?
   - **Question:** Has the Airwallex webhook endpoint (`POST https://<domain>/api/payments/webhook`) been registered in the Airwallex dashboard?
4. **Cash After Service policy:**
   - We disabled Cash for recurring bookings and kept it for one-time bookings.
   - **Question:** Should Cash remain available for **all** one-time services (including high-value custom packages like *Party at Home*), or should there be a maximum order cap (e.g. cash only up to S\$200)?

---

## 2. Offers, Discounts & Referrals

1. **Offer stacking with recurring plans:**
   - **Question:** Can a customer apply a **one-time promo offer** (e.g., First Booking S\$10 off) or a **referral code** (S\$15 off) on the **first month** of a recurring plan *in addition* to the recurring plan discount (e.g. 15% off), or should one-time offers and recurring discounts be mutually exclusive?
2. **Referral code usage rules:**
   - Referral codes are currently unique per user (`KYND-XXXXXXXXXXXXXX`) and block self-referral.
   - **Question:** Should a referee only be able to use a referral code on their **very first booking**, or on any booking once?
   - **Question:** Does the **referrer** automatically earn a credit/voucher when their friend completes a booking, and if so, what is the reward amount and trigger (booking placed vs. booking completed)?
3. **Auto-applying the best discount code:**
   - Today, the Offer Modal highlights the highest-value applicable offer with a **`Best deal`** badge.
   - **Question:** In a later iteration, should the storefront **auto-apply** the best eligible offer automatically at checkout without the user opening the modal?

---

## 3. Transactional Email Integration

1. **Email provider choice:**
   - [email.ts](file:///c:/KYND-Web-App/backend/db/src/lib/email.ts) supports **Resend**, **Postmark**, and **SendGrid** out of the box via env vars.
   - **Question:** Which provider will you use, and are SPF / DKIM / DMARC DNS records configured for `kyndpro.com` (or `kynd.sg`) so emails don't land in spam?
2. **Sender address:**
   - **Question:** Should transactional emails send from `Kynd <noreply@kyndpro.com>`, `Kynd <hello@kynd.sg>`, or another address?
3. **Email verification gate on signup:**
   - Today, signup creates an active session immediately and sends a Welcome / Account Confirmation email so customers aren't blocked mid-checkout.
   - **Question:** Do you want to keep this frictionless flow (welcome email + immediate booking), or require clicking a verification link before a customer can book?

---

## 4. Rescheduling & Field Agent Assignment

1. **Fallback when no replacement Field Agent is immediately available:**
   - Today, when the assigned Field Agent isn't free at the new time, the API checks the locked city roster for another qualified Field Agent and auto-reassigns. If *no* Field Agent is immediately free, the reschedule still succeeds and flags `reassignNeeded: true` for ops to cover.
   - **Question:** Should rescheduling still succeed when no Field Agent is immediately free (letting ops assign cover manually), or should the customer be asked to pick another slot / double-confirm that a different Field Agent may be assigned?
2. **Customer & Partner notifications on reassignment:**
   - Customers receive an email when they reschedule.
   - **Question:** Should the **original** Field Agent / Partner also receive an automated WhatsApp/email cancellation notice when a reschedule moves a job to a replacement Field Agent?
3. **Free reschedule/cancel cutoff window:**
   - **Question:** Confirm the cutoff remains **2 hours before the scheduled slot** across all categories, or do packages / chefs / specialized services need a longer notice window (e.g. 24 hours)?

---

## 5. Customizable Packages ("Party at Home" USP)

1. **Staggered timing within one package:**
   - Currently, a customized package (e.g. Cleaning + Chef + Babysitter + Facial) shares one booking date/time slot.
   - **Question:** For *Party at Home*, do customers need **per-service start times** on the same day (e.g., Cleaning at 10:00 AM, Chef at 4:00 PM, Babysitter at 6:00 PM)?
2. **Multi-Partner fulfillment:**
   - Currently, `POST /api/bookings` assigns a single Field Agent who has skills for *all* items in the booking (otherwise leaves unassigned for admin handling).
   - **Question:** Since *Party at Home* spans different categories (Cleaning + Chef + Beauty + Childcare) supplied by **different Partners**, should a multi-service package automatically split into **linked child bookings per service/category** so each Partner & Field Agent gets dispatched independently while the customer sees one unified package order?
3. **Bundle discount rules:**
   - Currently, selecting **3 or more services** unlocks a **15% bundle discount**.
   - **Question:** Should the threshold be **2+ services** or **3+ services**, and should the discount percentage be configurable per package in Superadmin?

---

## 6. B2B Portal Split & Terminology

1. **`partner.kyndpro.com` domain & routing:**
   - Storefront `/login` and `/signup` are now customer-only by default (while `?role=vendor` and `?role=provider` still work for direct B2B links).
   - **Question:** When `partner.kyndpro.com` is provisioned, should it host both **Partner** (Vendor OS) and **Field Agent** (Provider app) logins, or separate entry points?
   - **Question:** Should we add a subtle footer link on the customer storefront pointing to `partner.kyndpro.com` (e.g. *"Partner with Kynd"* / *"Partner Portal"*), or keep it completely separate?
2. **Terminology sweep scope:**
   - Customer-facing storefront copy has been updated to **Field Agent** and **Partner**.
   - **Question:** Do you also want a full terminology sweep inside the **Partner OS (`vendor/`)**, **Field Agent app (`provider/`)**, **Superadmin (`superadmin/`)**, and **WhatsApp dispatch messages** (e.g. replacing any remaining *Pro / Provider / Vendor* labels)?

---

## 7. Catalog, CMS & Data Hygiene

1. **Running DB rename migration:**
   - [rename-general-package.mjs](file:///c:/KYND-Web-App/backend/db/scripts/rename-general-package.mjs) is ready to rename Cleaning’s `"General Package"` → `"General Home Cleaning"` in MySQL.
   - **Question:** Should we run this against staging/production MySQL once the DB is up, or rename it directly via Superadmin > Catalog?
   - **Question:** Should individual service rows named `"General Package 2hr (single)"` etc. also be renamed to `"General Home Cleaning 2hr"`, or keep only the subcategory renamed?
2. **Missing service artwork (e.g. Foot Massage):**
   - Fallback Lucide icons are now wired for Foot Massage (`Footprints`) and all other categories.
   - **Question:** Do you have photo/illustration assets to upload for **Foot Massage** (whose description in the SQL dump is also placeholder text `"jhhbk"`) and any other services currently missing images?
3. **CMS content ownership:**
   - Superadmin now has **Pages CMS** (`/superadmin/pages`) for About, Privacy Policy, Terms & Conditions, Cancellation Policy, and FAQ.
   - **Question:** Are there any additional standard pages (e.g. *Safety & Trust*, *How It Works*, *Partner Terms*) you want pre-registered in the CMS list?
4. **Booking ID migration:**
   - New bookings now generate short IDs (`KYND-XXXXXX`).
   - **Question:** Confirm existing historical bookings keep their original IDs untouched (recommended for accounting/payment reconciliation).
