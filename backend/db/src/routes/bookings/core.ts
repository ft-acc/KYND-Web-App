// core routes for the bookings router.
import { Router } from 'express';
import pool from '../../core/db';
import {
  getSession,
  requireCustomerOrAdminSession,
  requireCustomerSession,
} from '../../core/session';
import { cancelPaymentIntent, retrievePaymentIntent } from '../../lib/airwallex';
import { normalizeRecurrence } from '../../lib/recurrence';
import { createOccurrences, withOccurrences } from '../../lib/occurrences';
import { sgtDateTime } from '../../core/values';
import { priceOrder, PricingError, MAX_CASH_ORDER_TOTAL } from '../../lib/pricing';
import { addOneCalendarMonthSgt, resolveConsentIdForIntent } from '../../lib/recurringBilling';
import { redeemOneReferralCredit } from '../../lib/referrals';
import {
  attachFirstBookingDiscountToBooking,
  claimFirstBookingDiscount,
  getFirstBookingDiscountReservation,
  releaseAbandonedFirstBookingDiscount,
} from '../../lib/firstBookingDiscount';
import { approvedVendorQuote, assignVendorFinancials, VendorPricingError } from '../../lib/vendorFinance';
import {
  findExistingCardBooking,
  verifyCardPaymentForBooking,
  verifyStoredCardPayment,
  PaymentVerificationError,
} from '../../lib/paymentVerification';
import { loadCheckoutSnapshot } from '../../lib/paymentCheckouts';
import {
  isEmailConfigured,
  publicAppOrigin,
  sendBookingConfirmationEmail,
  sendCustomQuoteReadyEmail,
  sendPartnerRescheduleNoticeEmail,
  sendRescheduleConfirmationEmail,
} from '../../lib/email';
import {
  isSupportedBookingPayment, newBookingReference, normalizeBookingContact, parseIsoDateTime,
} from '../../lib/bookingInput';
// Offer inbox deferred until the multi-vendor stage.
// import { fanOutOffersForBooking } from '../../lib/offers';
// import { parseDurationMinutes } from '../../lib/providerSchedule';
import { skillTagsForService, providerSupportsServices } from '../../lib/providerSkills';
import {
  bookingDurationMinutes, providerWorkingHours, isFreeAt,
  findAvailableProvider, loadProviderSchedule, PROVIDER_CITY_MATCH,
} from '../../lib/providerSchedule';
import { existingCardBookingResponse, notifyProviderAssignment } from './shared';

export function register(router: Router) {
  router.post('/', requireCustomerSession, async (req, res) => {
    let recoveryContext: {
      userId: number;
      paymentIntentId: string;
      requestedBookingId?: string;
    } | null = null;
    try {
      let body = req.body && typeof req.body === 'object' ? req.body : {};
      // Recovery: a paid card checkout whose browser state was lost sends only the
      // intent id; the order snapshot saved at create-intent time fills the rest.
      if (body.payment === 'card' && typeof body.paymentIntentId === 'string'
        && body.paymentIntentId.trim() && !Array.isArray(body.items)) {
        const snapshot = await loadCheckoutSnapshot(req.session!.id, body.paymentIntentId.trim());
        if (snapshot) {
          body = {
            ...snapshot.order,
            payment: 'card',
            paymentIntentId: body.paymentIntentId.trim(),
            bookingId: snapshot.bookingRef,
          };
        }
      }
      const {
        items,
        schedule,
        scheduledAt,
        cadence,
        recurrence,
        contact,
        notes,
        payment,
        referralCode,
        addOns,
        offer,
        paymentIntentId,
        bundleSlug,
        bundleId,
        campaignCode,
      } = body;
      // Never trust client-supplied booking status — new bookings always start upcoming.
      const status = 'upcoming';

      if (!Array.isArray(items) || !items.length || !contact || !payment) {
        return res.status(400).json({ error: 'Missing required fields' });
      }
      if (!['instant', 'scheduled', 'recurring'].includes(schedule)) {
        return res.status(400).json({ error: 'Invalid booking schedule.' });
      }

      if (typeof payment !== 'string' || payment.length > 64) {
        return res.status(400).json({ error: 'Invalid payment method.' });
      }
      if (!isSupportedBookingPayment(payment)) {
        return res.status(400).json({ error: 'Unsupported payment method.' });
      }
      if (schedule === 'recurring' && payment === 'cod') {
        return res.status(400).json({
          error: 'Recurring bookings require upfront card payment. Cash after service is available for one-time bookings only.',
        });
      }

      // Validate Singapore address: full name, phone, street, city, area and a 6-digit
      // postal code. This is a hard guard for any client that bypasses the storefront.
      const normalizedContact = normalizeBookingContact(contact);
      if (!normalizedContact) {
        return res.status(400).json({ error: 'Invalid contact details, Singapore mobile number, or postal code.' });
      }

      // Booking creation now requires an authenticated customer.
      const session = req.session;
      if (!session) return res.status(401).json({ error: 'Authentication required.' });
      const userId = session.id;
      if (isEmailConfigured()) {
        try {
          const [uRows]: any = await pool.query(
            'SELECT email_verified FROM users WHERE id = ? LIMIT 1',
            [userId]
          );
          if (uRows?.[0] && uRows[0].email_verified === 0) {
            return res.status(403).json({
              error: 'Please confirm your email address before placing a booking. Check your inbox for the verification link.',
              code: 'EMAIL_NOT_VERIFIED',
            });
          }
        } catch { /* pre-migration fallback */ }
      }
      const requestedPaymentIntentId = typeof paymentIntentId === 'string'
        ? paymentIntentId.trim()
        : null;
      if (payment === 'card' && requestedPaymentIntentId) {
        recoveryContext = {
          userId,
          paymentIntentId: requestedPaymentIntentId,
          requestedBookingId: typeof body.bookingId === 'string' ? body.bookingId : undefined,
        };
        const existing = await existingCardBookingResponse(
          recoveryContext.userId,
          recoveryContext.paymentIntentId,
          recoveryContext.requestedBookingId
        );
        if (existing) return res.status(200).json(existing);
      }

      const firstReservation = await getFirstBookingDiscountReservation(pool, userId);
      if (firstReservation?.status === 'reserved'
        && firstReservation.payment_intent_id !== requestedPaymentIntentId) {
        const released = await releaseAbandonedFirstBookingDiscount(
          pool,
          userId,
          { retrieve: retrievePaymentIntent, cancel: cancelPaymentIntent }
        );
        if (!released) {
          return res.status(409).json({
            error: 'A first-booking checkout is already reserved or has completed payment. Resume that checkout before creating another booking.',
          });
        }
      }

      // Server-side pricing — ignore client total / item prices.
      const requestedDate = schedule === 'instant' ? new Date() : parseIsoDateTime(scheduledAt);
      if (!requestedDate || (schedule !== 'instant' && requestedDate.getTime() <= Date.now())) {
        return res.status(400).json({ error: 'A valid future booking time is required.' });
      }

      const priced = await priceOrder({
        items,
        addOns,
        schedule,
        recurrence,
        offer,
        referralCode,
        userId,
        scheduledAt: schedule === 'instant' ? null : String(scheduledAt),
        paymentIntentId: requestedPaymentIntentId || undefined,
        bundleSlug: typeof bundleSlug === 'string' ? bundleSlug : null,
        bundleId: bundleId ?? null,
        campaignCode: typeof campaignCode === 'string' ? campaignCode : null,
      });
      const total = priced.total;
      const pricedItems = priced.items;
      const pricedAddOns = priced.addOns;

      if (payment === 'cod' && total > MAX_CASH_ORDER_TOTAL) {
        return res.status(400).json({
          error: `Cash after service is available for one-time orders up to S$${MAX_CASH_ORDER_TOTAL}. Please pay by card for this order.`,
        });
      }

      // Optional free-text instructions the customer leaves for the assigned partner.
      const trimmedNotes = typeof notes === 'string' ? notes.trim().slice(0, 500) : '';

      // A recurring booking carries its cadence: either a preset ('weekly') or a
      // custom frequency ('3 times/week'). Normalizing it here yields the visit
      // series the assignment engine below has to keep free.
      const firstVisit = requestedDate;
      const plan = schedule === 'recurring'
        ? normalizeRecurrence(recurrence, cadence, firstVisit)
        : null;
      if (schedule === 'recurring' && !plan) {
        return res.status(400).json({ error: 'A recurring booking needs a valid cadence.' });
      }

      let bookingId: string;
      let storedPaymentIntentId: string | null = null;
      if (payment === 'card') {
        const intentId = requestedPaymentIntentId || '';
        bookingId = await verifyCardPaymentForBooking({
          userId,
          paymentIntentId: intentId,
          expectedTotal: total,
        });
        if (body.bookingId != null
          && (typeof body.bookingId !== 'string' || body.bookingId !== bookingId)) {
          return res.status(409).json({ error: 'Payment does not match this booking.' });
        }
        storedPaymentIntentId = intentId.trim();
      } else if (paymentIntentId) {
        return res.status(400).json({ error: 'Payment intent is only valid for card bookings.' });
      } else {
        bookingId = newBookingReference();
      }

      const placedAt = new Date();
      const placedAtSgt = sgtDateTime(placedAt);

      // Direct assignment for the current single-vendor stage. Every booked
      // service must match the worker's skills; never fall back to an unskilled
      // or busy worker.
      const itemList = pricedItems;
      const serviceTags = await Promise.all(itemList.map((item) => skillTagsForService(item.name)));
      const visits = plan?.occurrences?.length ? plan.occurrences.map((iso) => new Date(iso)) : [firstVisit];
      const durationMin = bookingDurationMinutes(itemList);
      let provider: any = null;
      const conn = await pool.getConnection();
      let bookingDbId: number;
      try {
        await conn.beginTransaction();
        if (priced.offerId === 'first'
          && !await claimFirstBookingDiscount(conn, userId, storedPaymentIntentId)) {
          throw new PricingError(
            'This checkout no longer holds the first-booking discount. Please restart checkout.',
            409
          );
        }
        // Lock the city's eligible roster before checking schedules so concurrent
        // customer bookings cannot both claim the same free worker.
        const [rows]: any = await conn.query(
          `SELECT sp.id, sp.vendor_id, sp.name, sp.rating, sp.total_jobs, sp.avatar, sp.working_hours, sp.services
           FROM service_providers sp
           LEFT JOIN vendors v ON v.id = sp.vendor_id
          WHERE ${PROVIDER_CITY_MATCH} AND sp.status = 'active'
            AND (sp.vendor_id IS NULL OR v.status = 'active')
          ORDER BY sp.id ASC
          FOR UPDATE`,
          [normalizedContact.city]
        );
        // Acquire roster locks in id order, then retain the existing assignment
        // preference without making lock acquisition depend on changing ratings.
        rows.sort((a: any, b: any) =>
          Number(a.total_jobs || 0) - Number(b.total_jobs || 0)
          || Number(b.rating || 0) - Number(a.rating || 0)
          || Number(a.id) - Number(b.id)
        );
        const [result] = await conn.query(
          `INSERT INTO bookings (
          booking_id, items, total, schedule, scheduled_at, cadence, recurrence,
          contact_name, contact_phone, contact_address, contact_city, contact_pincode, contact_area,
          notes, payment, referral_code, payment_intent_id, placed_at, status, history, user_id,
          bundle_id, bundle_slug, campaign_code, bundle_discount, booking_fee
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            bookingId,
            JSON.stringify([
              ...pricedItems,
              ...pricedAddOns.map((a) => ({
                slug: a.serviceId ? `addon-service-${a.serviceId}` : `addon-${a.id}`,
                name: a.name,
                priceFrom: a.price,
                qty: 1,
                ...(a.serviceId
                  ? { addonServiceId: a.serviceId, catalogId: a.serviceId }
                  : { addonId: a.id }),
              })),
            ]),
            total,
            schedule,
            sgtDateTime(firstVisit),
            plan?.cadence || cadence || null,
            plan ? JSON.stringify(plan) : null,
            normalizedContact.name,
            normalizedContact.phone,
            normalizedContact.address,
            normalizedContact.city,
            normalizedContact.pincode,
            normalizedContact.area || null,
            trimmedNotes || null,
            payment,
            priced.referralCode,
            storedPaymentIntentId,
            placedAtSgt,
            status,
            JSON.stringify([{ at: placedAtSgt, type: 'created', note: 'Booking placed' }]),
            userId,
            priced.bundleId,
            priced.bundleSlug,
            priced.campaignCode,
            priced.bundleDiscount,
            priced.bookingFee
          ]
        );
        bookingDbId = (result as any).insertId;
        if (priced.offerId === 'first') {
          await attachFirstBookingDiscountToBooking(conn, userId, bookingDbId);
        }
        if (priced.offerId === 'referral_credit') {
          await redeemOneReferralCredit(userId, bookingDbId, conn);
        }
        const [[savedBooking]]: any = await conn.query('SELECT id, items, total FROM bookings WHERE id = ? FOR UPDATE', [bookingDbId]);
        const approved = new Map<number, boolean>();
        const candidates: any[] = [];
        for (const p of rows) {
          if (!providerSupportsServices(p, serviceTags)) continue;
          if (p.vendor_id && !approved.has(Number(p.vendor_id))) {
            try {
              await approvedVendorQuote(Number(p.vendor_id), savedBooking.items, conn, true);
              approved.set(Number(p.vendor_id), true);
            } catch (error) {
              if (!(error instanceof VendorPricingError)) throw error;
              approved.set(Number(p.vendor_id), false);
            }
          }
          if (!p.vendor_id || approved.get(Number(p.vendor_id))) candidates.push(p);
        }
        provider = await findAvailableProvider(candidates, visits, durationMin, conn);
        if (provider) {
          await assignVendorFinancials(conn, savedBooking, provider.vendor_id ?? null);
          await conn.query(
            'UPDATE bookings SET provider_id = ?, assigned_at = ? WHERE id = ?',
            [provider.id, sgtDateTime(new Date()), bookingDbId]
          );
          await conn.query('UPDATE service_providers SET total_jobs = total_jobs + 1 WHERE id = ?', [provider.id]);
        }
        if (plan) await createOccurrences(bookingDbId, provider?.id ?? null, plan, conn);
        if (storedPaymentIntentId) {
          // The booking now owns the order data; remove its duplicate PII snapshot
          // only after all booking rows are ready, in the same transaction.
          await conn.query(
            'DELETE FROM payment_checkouts WHERE payment_intent_id = ? AND user_id = ?',
            [storedPaymentIntentId, userId]
          );
        }
        await conn.commit();
      } catch (error) {
        await conn.rollback();
        throw error;
      } finally {
        conn.release();
      }
      if (provider) await notifyProviderAssignment(bookingDbId, provider.id);

      // For recurring card plans, record the exact checkout billing amount,
      // next monthly anniversary billing timestamp (same date & time next month),
      // and Airwallex PaymentConsent ID (if saved during checkout).
      if (schedule === 'recurring' && payment === 'card') {
        const nextBillingAt = addOneCalendarMonthSgt(placedAt);
        const consentId = storedPaymentIntentId
          ? await resolveConsentIdForIntent(storedPaymentIntentId, userId)
          : null;
        pool.query(
          `UPDATE bookings
            SET billing_amount = ?,
                next_billing_at = ?,
                airwallex_consent_id = COALESCE(?, airwallex_consent_id)
          WHERE id = ?`,
          [total, nextBillingAt, consentId, bookingDbId]
        ).catch((err) => {
          console.warn('[POST /api/bookings] recurring billing metadata update skipped:', err?.message || err);
        });
      }

      /* Offer inbox deferred until the multi-vendor stage.
      // Broadcast to any vendor Partner OS accounts eligible to serve this
      // booking (same city, live listing for one of the booked services). Runs
      // alongside the marketplace auto-assignment above, not instead of it —
      // first vendor to accept gets the job; a failure here must never fail
      // the booking itself.
      try {
        const visitStart = firstVisit && !Number.isNaN(firstVisit.getTime()) ? firstVisit : new Date();
        const totalDurationMin = itemList.reduce(
          (sum, it) => sum + parseDurationMinutes(it.duration) * (Number(it.qty) || 1),
          0
        ) || durationMin;
        await fanOutOffersForBooking({
          bookingDbId,
          catalogIds: [...new Set(itemList.map((it: any) => Number(it.catalogId)).filter(Boolean))],
          serviceLabel: itemList.map((it: any) => it.name).join(', '),
          city: normalizedContact.city,
          area: normalizedContact.area || null,
          windowStart: visitStart,
          windowEnd: new Date(visitStart.getTime() + totalDurationMin * 60000),
          price: total,
        });
      } catch (err) {
        console.error('[POST /api/bookings] offer fan-out failed', err);
      }
      */

      // Fire-and-forget booking confirmation email to the customer.
      if (session.email) {
        sendBookingConfirmationEmail({
          to: session.email,
          name: normalizedContact.name,
          bookingId,
          items: pricedItems,
          total,
          schedule,
          scheduledAt: schedule === 'instant' ? null : sgtDateTime(firstVisit),
          cadence: plan?.cadence || cadence || null,
          payment,
        }).catch((err) => console.error('[POST /api/bookings] confirmation email failed:', err));
      }

      return res.status(201).json({
        success: true,
        bookingId,
        placedAt: placedAtSgt,
        id: bookingDbId,
        provider,
        total,
        items: pricedItems,
        addOns: pricedAddOns,
        discount: priced.discount,
        bundleDiscount: priced.bundleDiscount,
        campaignDiscount: priced.campaignDiscount,
        bookingFee: priced.bookingFee,
        bundleSlug: priced.bundleSlug,
        campaignCode: priced.campaignCode,
        cadence: plan?.cadence || null,
        recurrence: plan
      });
    } catch (error) {
      if (recoveryContext) {
        try {
          const existing = await existingCardBookingResponse(
            recoveryContext.userId,
            recoveryContext.paymentIntentId,
            recoveryContext.requestedBookingId
          );
          if (existing) return res.status(200).json(existing);
        } catch (recoveryError) {
          console.error('[POST /api/bookings] idempotent payment retry failed:', recoveryError);
        }
      }
      if (error instanceof PricingError) {
        return res.status(error.status).json({ error: error.message });
      }
      if (error instanceof PaymentVerificationError) {
        return res.status(error.status).json({ error: error.message });
      }
      if ((error as any)?.code === 'ER_DUP_ENTRY') {
        const key = String((error as any)?.sqlMessage || (error as any)?.message || '');
        const reusedIntent = key.includes('idx_bookings_payment_intent');
        return res.status(409).json({
          error: reusedIntent
            ? 'This payment has already been used for a booking.'
            : 'This booking reference has already been used.',
        });
      }
      console.error('[POST /api/bookings]', error);
      return res.status(500).json({ error: 'Failed to create booking' });
    }
  });

  router.get('/', requireCustomerOrAdminSession, async (req, res) => {
    try {
      const session = req.session!;

      // Vendor-claimed bookings carry provider_id NULL (the marketplace slot is
      // released on offer accept), so resolve the assignee through the vendor
      // job; falling back to the vendor's name keeps the card from showing a
      // bare "A Pro" before a team member is assigned.
      let query = `
      SELECT b.*,
             COALESCE(sp.id, b.provider_id, vsp.id) AS provider_id,
             COALESCE(sp.name, vsp.name, v.name) AS provider_name,
             COALESCE(sp.rating, vsp.rating) AS provider_rating,
             COALESCE(sp.avatar, vsp.avatar) AS provider_avatar,
             COALESCE(sp.mobile, vsp.mobile) AS provider_mobile
      FROM bookings b
      LEFT JOIN service_providers sp ON b.provider_id = sp.id
      LEFT JOIN jobs vj ON b.vendor_job_id = vj.id
      LEFT JOIN service_providers vsp ON vj.assignee_provider_id = vsp.id
      LEFT JOIN vendors v ON b.vendor_id = v.id
      ORDER BY b.placed_at DESC
    `;
      const params: any[] = [];

      if (!['super_admin', 'admin'].includes(session.role || '')) {
        // Customer: show only their own bookings.
        query = `
        SELECT b.*,
               COALESCE(sp.id, b.provider_id, vsp.id) AS provider_id,
               COALESCE(sp.name, vsp.name, v.name) AS provider_name,
               COALESCE(sp.rating, vsp.rating) AS provider_rating,
               COALESCE(sp.avatar, vsp.avatar) AS provider_avatar,
               COALESCE(sp.mobile, vsp.mobile) AS provider_mobile
        FROM bookings b
        LEFT JOIN service_providers sp ON b.provider_id = sp.id
        LEFT JOIN jobs vj ON b.vendor_job_id = vj.id
        LEFT JOIN service_providers vsp ON vj.assignee_provider_id = vsp.id
        LEFT JOIN vendors v ON b.vendor_id = v.id
        WHERE b.user_id = ?
        ORDER BY b.placed_at DESC
      `;
        params.push(session.id);
      }

      const [rows] = await pool.query(query, params);
      return res.status(200).json({ data: await withOccurrences(rows as any[]) });
    } catch (error) {
      console.error('[GET /api/bookings]', error);
      return res.status(500).json({ error: 'Failed to fetch bookings' });
    }
  });
}
