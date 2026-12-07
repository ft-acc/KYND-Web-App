# KYND QA & TESTING TODO LIST

## CONTENT & BRANDING
- [ ] KYND-001 – Update Privacy Policy *(Pending – Awaiting revised content from client; currently placeholder text in `src/pages/Legal.jsx`)*
- [ ] KYND-002 – Update Terms & Conditions *(Pending – Awaiting revised content from client; currently draft in `src/pages/Legal.jsx`)*
- [ ] KYND-003 – Update FAQs *(Pending – Awaiting revised content from client; currently stale copy in `src/pages/FAQ.jsx` and `src/components/home/Faq.jsx`)*
- [x] KYND-004 – Meta description and About content
- [x] KYND-005 – Add images to Services page *(Updated `src/pages/Services.jsx` and `src/components/home/Services.jsx` with `[img, groupImg, heroImg]` fallbacks)*
- [x] KYND-006 – Add approved KYND favicon
- [x] KYND-007 – Create branded 404 page

## BOOKING JOURNEY
- [x] KYND-008 – Replace "Instant" with "ASAP"
- [x] KYND-009 – Remove default booking option selection
- [x] KYND-010 – Fix Confirm Booking redirect to login
- [x] KYND-011 – Review and fix sign-up & booking experience
- [x] KYND-012 – Expand Singapore area list *(Expanded to 44 active Singapore areas via `backend/db/migrations/027-expand-singapore-areas.sql` and updated `GET /api/cities/by-name/:name`)*

## PACKAGES
- [ ] KYND-013 – Implement service packages *(Awaiting package details from client)*

## OFFERS & VOUCHERS
- [x] KYND-014 – Investigate and fix offers functionality
- [x] KYND-015 – Make voucher usage rules configurable

## PAYMENTS & NOTIFICATIONS
- [ ] KYND-016 – Verify registration confirmation email *(Blocked – No email provider/SMTP configured in backend)*
- [ ] KYND-017 – Verify transactional email notifications *(Blocked – No email provider/SMTP configured in backend; `/api/auth/forgot-password` returns 503)*
- [ ] KYND-018 – Verify push notifications *(Blocked – No Web Push / FCM / service worker implementation yet)*
- [ ] KYND-019 – Complete Airwallex configuration *(Code/env fixes done: added `cadence`/`notes` to `ServiceDetail.jsx` payment intent and documented `VITE_AIRWALLEX_ENV`; awaiting `AIRWALLEX_CLIENT_ID` and `AIRWALLEX_API_KEY`)*
- [ ] KYND-020 – Test Airwallex end-to-end payment flows *(Blocked – Awaiting Airwallex demo/prod credentials for live hosted checkout test)*

## PORTALS & ACCESS
- [x] KYND-021 – Standardise role terminology *(Unified Pro/Provider/Customer/Superadmin/Vendor seat labels across Storefront, Admin, Superadmin, and Vendor portals)*
- [x] KYND-022 – Fix portal login issues
- [x] KYND-023 – Fix portal URLs and routing
- [x] KYND-024 – Ensure client can review portals *(Fixed Admin/Vendor cookie collision with `admin_session_vendor`, removed stray `vendor/public/_debug-login.html`, documented `/vendor/` in `README.md`)*

## QA & RELEASE
- [x] KYND-025 – Offers & voucher regression testing *(18/18 passing across `test-first-booking-discount.mjs`, `test-referrals.mjs`, `test-recurring-pricing.mjs`)*
- [ ] KYND-026 – Payment & notification regression testing *(Server-side payment verification 4/4 passing via `test-payment-verification.mjs`; live Airwallex HPP, email, and push testing pending external credentials/setup)*
