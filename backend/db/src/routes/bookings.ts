import { Router } from 'express';
import type { PoolConnection } from 'mysql2/promise';
import pool from '../lib/mysql';
import { sendProviderAssignmentWhatsApp } from '../lib/whatsapp';
import { hasAdminAccess } from '../lib/auth';
import {
  getSession,
  requireCustomerOrAdminSession,
  requireCustomerSession,
} from '../http/session';
import { handleBookingAssignment } from '../lib/bookingAssignment';
import { cancelPaymentIntent, retrievePaymentIntent } from '../lib/airwallex';
import { normalizeRecurrence } from '../lib/recurrence';
import { createOccurrences, withOccurrences, topUpOccurrences } from '../lib/occurrences';
import { sgtDateTime, parseSgt } from '../lib/sgt';
import { priceOrder, PricingError, MAX_CASH_ORDER_TOTAL } from '../lib/pricing';
import { addOneCalendarMonthSgt, resolveConsentIdForIntent } from '../lib/recurringBilling';
import { redeemOneReferralCredit } from '../lib/referrals';
import {
  attachFirstBookingDiscountToBooking,
  claimFirstBookingDiscount,
  getFirstBookingDiscountReservation,
  releaseAbandonedFirstBookingDiscount,
} from '../lib/firstBookingDiscount';
import { approvedVendorQuote, assignVendorFinancials, VendorPricingError } from '../lib/vendorFinance';
import {
  findExistingCardBooking,
  verifyCardPaymentForBooking,
  verifyStoredCardPayment,
  PaymentVerificationError,
} from '../lib/paymentVerification';
import { loadCheckoutSnapshot } from '../lib/paymentCheckouts';
import {
  isEmailConfigured,
  publicAppOrigin,
  sendBookingConfirmationEmail,
  sendCustomQuoteReadyEmail,
  sendPartnerRescheduleNoticeEmail,
  sendRescheduleConfirmationEmail,
} from '../lib/email';
import {
  isSupportedBookingPayment, newBookingReference, normalizeBookingContact, parseIsoDateTime,
} from '../lib/bookingInput';
// Offer inbox deferred until the multi-vendor stage.
// import { fanOutOffersForBooking } from '../lib/offers';
// import { parseDurationMinutes } from '../lib/providerSchedule';
import { skillTagsForService, providerSupportsServices } from '../lib/providerSkills';
import {
  bookingDurationMinutes, providerWorkingHours, isFreeAt,
  findAvailableProvider, loadProviderSchedule,
} from '../lib/providerSchedule';

const router = Router();

function parseStoredJson(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

async function existingCardBookingResponse(
  userId: number,
  paymentIntentId: string,
  requestedBookingId?: string
) {
  const booking = await findExistingCardBooking(userId, paymentIntentId);
  if (!booking || (requestedBookingId && requestedBookingId !== booking.booking_id)) return null;

  await verifyStoredCardPayment({
    userId,
    paymentIntentId,
    merchantOrderId: booking.booking_id,
    expectedTotal: Number(booking.total),
  });

  return {
    success: true,
    bookingId: booking.booking_id,
    id: Number(booking.id),
    placedAt: booking.placed_at,
    total: Number(booking.total),
    items: parseStoredJson(booking.items),
    cadence: booking.cadence,
    recurrence: parseStoredJson(booking.recurrence),
    provider: booking.provider_id
      ? {
        id: Number(booking.provider_id),
        name: booking.provider_name,
        rating: booking.provider_rating,
        total_jobs: booking.provider_total_jobs,
        avatar: booking.provider_avatar,
        working_hours: parseStoredJson(booking.provider_working_hours),
        services: parseStoredJson(booking.provider_services),
      }
      : null,
  };
}

async function notifyProviderAssignment(bookingDbId: number, providerId: number) {
  const [bookingRows]: any = await pool.query(
    `SELECT b.booking_id, b.items, b.total, b.schedule, b.scheduled_at, b.cadence,
            b.contact_name, b.contact_phone, b.contact_address,
            b.contact_area, b.contact_city, b.contact_pincode, b.notes, b.payment
     FROM bookings b WHERE b.id = ?`,
    [bookingDbId]
  );
  const [providerRows]: any = await pool.query(
    'SELECT name, mobile FROM service_providers WHERE id = ?',
    [providerId]
  );
  if (!bookingRows?.length || !providerRows?.length) return;

  const booking = bookingRows[0];
  const provider = providerRows[0];
  let serviceName = 'Service';
  try {
    const items = typeof booking.items === 'string' ? JSON.parse(booking.items) : booking.items;
    if (Array.isArray(items) && items.length > 0) {
      serviceName = items.map((item: any) => item.name || item.serviceName || 'Service').join(', ');
    }
  } catch { /* empty */ }

  await sendProviderAssignmentWhatsApp(provider.mobile, provider.name, {
    bookingId: booking.booking_id,
    serviceName,
    scheduledAt: booking.scheduled_at,
    schedule: booking.schedule,
    cadence: booking.cadence,
    contactName: booking.contact_name,
    contactPhone: booking.contact_phone,
    contactAddress: booking.contact_address,
    contactArea: booking.contact_area,
    contactCity: booking.contact_city,
    contactPincode: booking.contact_pincode,
    notes: booking.notes,
    total: booking.total,
    payment: booking.payment,
  });
}

/**
 * Semi-custom package quote request ("Party at Home", etc.).
 * Customer selects services + durations; Kynd ops calls to finalize details,
 * updates the quote via PATCH /bookings/:id/quote, splits into linked child
 * bookings per Partner via POST /bookings/:id/split-children, and sends the
 * customer a unified checkout link.
 */
router.post('/package-quote', requireCustomerSession, async (req, res) => {
  try {
    const session = req.session!;
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const { items, scheduledAt, contact, notes, offer } = body;
    if (!Array.isArray(items) || !items.length) {
      return res.status(400).json({ error: 'Select at least one service for your package.' });
    }
    const normalizedContact = normalizeBookingContact(contact);
    if (!normalizedContact) {
      return res.status(400).json({ error: 'Valid contact name, Singapore mobile number, address, area, and 6-digit postal code are required.' });
    }
    const requestedDate = scheduledAt ? parseIsoDateTime(scheduledAt) : new Date(Date.now() + 24 * 3600 * 1000);
    if (!requestedDate) {
      return res.status(400).json({ error: 'Invalid preferred date/time.' });
    }
    const priced = await priceOrder({
      items,
      schedule: 'scheduled',
      offer: offer || (items.length >= 3 ? 'bundle' : null),
      userId: session.id,
      scheduledAt: requestedDate.toISOString(),
    });
    const bookingId = newBookingReference();
    const placedAtSgt = sgtDateTime(new Date())!;
    const trimmedNotes = typeof notes === 'string' ? notes.trim().slice(0, 500) : '';
    const [result]: any = await pool.query(
      `INSERT INTO bookings (
         booking_id, items, total, schedule, scheduled_at,
         contact_name, contact_phone, contact_address, contact_city, contact_pincode, contact_area,
         notes, payment, placed_at, status, is_custom_quote, quote_status, history, user_id
       ) VALUES (?, ?, ?, 'scheduled', ?, ?, ?, ?, ?, ?, ?, ?, 'card', ?, 'upcoming', 1, 'pending_call', ?, ?)`,
      [
        bookingId,
        JSON.stringify(priced.items),
        priced.total,
        sgtDateTime(requestedDate),
        normalizedContact.name,
        normalizedContact.phone,
        normalizedContact.address,
        normalizedContact.city,
        normalizedContact.pincode,
        normalizedContact.area || null,
        trimmedNotes || null,
        placedAtSgt,
        JSON.stringify([{ at: placedAtSgt, type: 'quote_requested', note: 'Semi-custom package quote requested — awaiting ops call' }]),
        session.id,
      ]
    );
    return res.status(201).json({
      success: true,
      id: Number(result.insertId),
      bookingId,
      total: priced.total,
      discount: priced.discount,
      quoteStatus: 'pending_call',
    });
  } catch (error: any) {
    if (error instanceof PricingError) {
      return res.status(error.status).json({ error: error.message });
    }
    console.error('[POST /api/bookings/package-quote]', error);
    return res.status(500).json({ error: 'Failed to submit package quote request.' });
  }
});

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
          WHERE LOWER(sp.city) = LOWER(?) AND sp.status = 'active'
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
          notes, payment, referral_code, payment_intent_id, placed_at, status, history, user_id
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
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
          userId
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

// PATCH cancel / reschedule booking (for clients)
router.patch('/:id', requireCustomerOrAdminSession, async (req, res) => {
  try {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const { status, reason, scheduledAt } = body;
    const hasScheduledAt = Object.prototype.hasOwnProperty.call(body, 'scheduledAt');

    const session = await getSession(req);
    if (!session) {
      return res.status(401).json({ error: 'Authentication required.' });
    }

    // Customers may only touch their own bookings; admins may touch any.
    const [ownerRows]: any = await pool.query(
      'SELECT user_id, contact_city FROM bookings WHERE id = ?',
      [req.params.id]
    );
    if (!ownerRows || ownerRows.length === 0) {
      return res.status(404).json({ error: 'Booking not found.' });
    }
    if (!hasAdminAccess(session.role) && Number(ownerRows[0].user_id) !== Number(session.id)) {
      return res.status(403).json({ error: 'You can only modify your own bookings.' });
    }

    // Reschedule booking. Require a strict ISO datetime with an explicit zone.
    if (hasScheduledAt) {
      if (status !== undefined) {
        return res.status(400).json({ error: 'Choose either rescheduling or cancellation.' });
      }
      const newDate = parseIsoDateTime(scheduledAt);
      if (!newDate || newDate.getTime() <= Date.now()) {
        return res.status(400).json({ error: 'New date & time must be in the future.' });
      }

      let db: PoolConnection | undefined;
      try {
        db = await pool.getConnection();
        await db.beginTransaction();

        // Use the same roster lock as automatic assignment so a new booking
        // cannot claim this provider between the availability check and save.
        const [roster]: any = await db.query(
          `SELECT sp.id, sp.vendor_id, sp.name, sp.status, sp.city, sp.working_hours,
                  sp.services, sp.total_jobs, sp.rating
             FROM service_providers sp
             LEFT JOIN vendors v ON v.id = sp.vendor_id
            WHERE LOWER(sp.city) = LOWER(?) AND sp.status = 'active'
              AND (sp.vendor_id IS NULL OR v.status = 'active')
            ORDER BY sp.id ASC
            FOR UPDATE`,
          [ownerRows[0].contact_city]
        );
        const [lockedRows]: any = await db.query(
          `SELECT id, user_id, schedule, status, provider_id, vendor_id, vendor_job_id,
                  DATE_FORMAT(scheduled_at, '%Y-%m-%d %H:%i:%s') AS prev_scheduled_at,
                  items, contact_city, history
             FROM bookings WHERE id = ? FOR UPDATE`,
          [req.params.id]
        );
        const booking = lockedRows[0];
        if (!booking) {
          await db.rollback();
          return res.status(404).json({ error: 'Booking not found.' });
        }
        if (!hasAdminAccess(session.role) && Number(booking.user_id) !== Number(session.id)) {
          await db.rollback();
          return res.status(403).json({ error: 'You can only modify your own bookings.' });
        }
        if (String(booking.contact_city).toLowerCase() !== String(ownerRows[0].contact_city).toLowerCase()) {
          await db.rollback();
          return res.status(409).json({ error: 'The booking location changed. Refresh and try again.' });
        }
        if (booking.status !== 'upcoming') {
          await db.rollback();
          return res.status(409).json({ error: 'Only an upcoming booking can be rescheduled.' });
        }
        if (booking.schedule === 'recurring') {
          await db.rollback();
          return res.status(409).json({ error: 'Reschedule a recurring visit individually.' });
        }
        if (booking.vendor_id || booking.vendor_job_id) {
          await db.rollback();
          return res.status(409).json({ error: 'This booking is managed by its vendor and cannot be rescheduled here.' });
        }

        const newSgt = sgtDateTime(newDate);
        if (!newSgt) {
          await db.rollback();
          return res.status(400).json({ error: 'Invalid booking time.' });
        }
        let nextProviderId: number | null = booking.provider_id ? Number(booking.provider_id) : null;
        let reassigned = false;
        let reassignNeeded = false;
        let replacementName: string | null = null;
        if (booking.provider_id) {
          const items = typeof booking.items === 'string' ? JSON.parse(booking.items) : booking.items;
          const durationMin = bookingDurationMinutes(items);
          const currentProvider = roster.find((p: any) => Number(p.id) === Number(booking.provider_id));
          let currentFree = false;
          if (currentProvider) {
            const conflicts = await loadProviderSchedule(
              [Number(currentProvider.id)], [newSgt.slice(0, 10)], db, -1, Number(booking.id)
            );
            currentFree = isFreeAt(
              currentProvider, providerWorkingHours(currentProvider), newDate, durationMin, conflicts
            );
          }

          if (!currentFree) {
            // Original Field Agent isn't available at the new time — check if another
            // qualified active Field Agent in the same city can take the slot instead
            // of blocking the customer from rescheduling.
            const coreItems = (Array.isArray(items) ? items : []).filter(
              (it: any) => !it?.addonId && !it?.addonServiceId
            );
            const serviceTags = await Promise.all(
              coreItems.map((it: any) => skillTagsForService(it.name))
            );
            const candidates = roster
              .filter((p: any) => Number(p.id) !== Number(booking.provider_id))
              .filter((p: any) => {
                let skills: string[] = [];
                try {
                  skills = typeof p.services === 'string' ? JSON.parse(p.services) : (p.services || []);
                } catch { skills = []; }
                const lowered = new Set(skills.map((s) => String(s).trim().toLowerCase()));
                return serviceTags.every((tags) => tags.some((t) => lowered.has(t.toLowerCase())));
              })
              .sort((a: any, b: any) =>
                Number(a.total_jobs || 0) - Number(b.total_jobs || 0)
                || Number(b.rating || 0) - Number(a.rating || 0)
                || Number(a.id) - Number(b.id)
              );

            let replacement: any = null;
            if (candidates.length > 0) {
              const candConflicts = await loadProviderSchedule(
                candidates.map((c: any) => Number(c.id)),
                [newSgt.slice(0, 10)],
                db,
                -1,
                Number(booking.id)
              );
              replacement = candidates.find((c: any) =>
                isFreeAt(c, providerWorkingHours(c), newDate, durationMin, candConflicts)
              ) || null;
            }

            if (replacement) {
              nextProviderId = Number(replacement.id);
              reassigned = true;
              replacementName = replacement.name;
            } else {
              nextProviderId = null;
              reassignNeeded = true;
            }
          }
        }

        const fromLabel = booking.prev_scheduled_at ? `from ${booking.prev_scheduled_at} ` : '';
        const coverNote = reassigned && replacementName
          ? ` (reassigned to ${replacementName})`
          : reassignNeeded
            ? ' (awaiting replacement Field Agent)'
            : '';
        const entry = JSON.stringify({
          at: sgtDateTime(new Date()),
          type: 'rescheduled',
          note: `Rescheduled ${fromLabel}to ${newSgt}${coverNote}`,
        });
        const providerChanged = Number(nextProviderId || 0) !== Number(booking.provider_id || 0);
        const [updated]: any = await db.query(
          `UPDATE bookings
              SET scheduled_at = ?, schedule = 'scheduled',
                  provider_id = ?,
                  notified_at = CASE WHEN ? THEN NULL ELSE notified_at END,
                  missed_notified_at = NULL,
                  history = JSON_ARRAY_APPEND(COALESCE(history, JSON_ARRAY()), '$', JSON_EXTRACT(?, '$'))
            WHERE id = ? AND status = 'upcoming'`,
          [newSgt, nextProviderId, providerChanged ? 1 : 0, entry, req.params.id]
        );
        if (!updated.affectedRows) {
          await db.rollback();
          return res.status(409).json({ error: 'The booking changed. Refresh and try again.' });
        }
        await db.commit();
        if (session.email) {
          sendRescheduleConfirmationEmail({
            to: session.email,
            name: session.name || 'there',
            bookingId: String(req.params.id),
            newScheduledAt: newSgt,
            reassigned,
            reassignNeeded,
          }).catch((err) => console.error('[PATCH /api/bookings/:id] reschedule email failed:', err));
        }
        // Notify the Partner (vendor owner) so they can manage their crew schedule in Partner OS.
        const notifyProviderId = nextProviderId || (booking.provider_id ? Number(booking.provider_id) : null);
        if (notifyProviderId) {
          pool.query(
            `SELECT v.name AS vendor_name, vu.email AS owner_email
               FROM service_providers sp
               JOIN vendors v ON v.id = sp.vendor_id
               JOIN vendor_users vu ON vu.vendor_id = v.id AND vu.role = 'owner' AND vu.status = 'active'
              WHERE sp.id = ?
              LIMIT 1`,
            [notifyProviderId]
          ).then(([vRows]: any) => {
            const partner = vRows?.[0];
            if (!partner?.owner_email) return;
            let serviceName = 'Booking';
            try {
              const parsed = typeof booking.items === 'string' ? JSON.parse(booking.items) : booking.items;
              if (Array.isArray(parsed) && parsed.length) {
                serviceName = parsed.map((it: any) => it.name || 'Service').join(', ');
              }
            } catch { /* empty */ }
            return sendPartnerRescheduleNoticeEmail({
              to: partner.owner_email,
              partnerName: partner.vendor_name || 'Partner',
              bookingId: String(req.params.id),
              oldScheduledAt: booking.prev_scheduled_at,
              newScheduledAt: newSgt,
              serviceName,
            });
          }).catch((err) => console.error('[PATCH /api/bookings/:id] partner reschedule notice failed:', err));
        }
        return res.status(200).json({
          success: true,
          scheduledAt: newSgt,
          providerId: nextProviderId,
          reassigned,
          reassignNeeded,
        });
      } catch (error) {
        if (db) await db.rollback();
        throw error;
      } finally {
        db?.release();
      }
    }

    if (status !== 'cancelled') {
      return res.status(400).json({ error: 'Only cancellation is allowed via this endpoint' });
    }

    const db = await pool.getConnection();
    try {
      await db.beginTransaction();
      const [[booking]]: any = await db.query(
        'SELECT id, user_id, history, status, cancelled_by, cancelled_at, cancel_reason FROM bookings WHERE id = ? FOR UPDATE',
        [req.params.id]
      );
      if (!booking) {
        await db.rollback();
        return res.status(404).json({ error: 'Booking not found.' });
      }
      if (!hasAdminAccess(session.role) && Number(booking.user_id) !== Number(session.id)) {
        await db.rollback();
        return res.status(403).json({ error: 'You can only modify your own bookings.' });
      }

      // Make retries idempotent without allowing a terminal booking to change again.
      if (booking.status === 'cancelled') {
        await db.commit();
        return res.status(200).json({
          success: true,
          status: 'cancelled',
          cancelledBy: booking.cancelled_by,
          cancelledAt: booking.cancelled_at,
          cancelReason: booking.cancel_reason,
        });
      }
      if (booking.status !== 'upcoming') {
        await db.rollback();
        return res.status(409).json({ error: 'Only an upcoming booking can be cancelled.' });
      }

      const cancelledBy = hasAdminAccess(session.role) ? 'admin' : 'customer';
      let history: any[] = [];
      try {
        history = typeof booking.history === 'string'
          ? JSON.parse(booking.history)
          : (booking.history || []);
        if (!Array.isArray(history)) history = [];
      } catch {
        history = [];
      }

      const now = sgtDateTime(new Date())!;
      const trimmedReason = typeof reason === 'string' ? reason.trim().slice(0, 255) : '';
      history.push({
        at: now,
        type: 'cancelled',
        by: cancelledBy,
        note: trimmedReason || `Cancelled by ${cancelledBy}`,
      });

      const [updated]: any = await db.query(
        `UPDATE bookings
            SET status = 'cancelled', cancelled_by = ?, cancelled_at = ?, cancel_reason = ?, history = ?
          WHERE id = ? AND status = 'upcoming'`,
        [cancelledBy, now, trimmedReason || null, JSON.stringify(history), req.params.id]
      );
      if (!updated.affectedRows) {
        await db.rollback();
        return res.status(409).json({ error: 'The booking changed. Refresh and try again.' });
      }
      await db.commit();

      return res.status(200).json({
        success: true,
        status: 'cancelled',
        cancelledBy,
        cancelledAt: now,
        cancelReason: trimmedReason || null,
      });
    } catch (error) {
      await db.rollback();
      throw error;
    } finally {
      db.release();
    }
  } catch (error) {
    console.error('[PATCH /api/bookings/[id]]', error);
    return res.status(500).json({ error: 'Failed to cancel booking' });
  }
});

router.get('/:id/assignment-options', handleBookingAssignment);
router.put('/:id', handleBookingAssignment);

// PATCH move or skip a single visit of a recurring booking's series. The
// parent `PATCH /:id` route only ever touches `bookings.scheduled_at` (the
// first visit) and does not reach `booking_occurrences`, so a customer
// managing an in-progress series needs this to retime or skip one visit
// without disturbing the rest of the plan.
router.patch('/:id/occurrences/:occId', requireCustomerOrAdminSession, async (req, res) => {
  try {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const { scheduledAt, status } = body;
    const hasScheduledAt = Object.prototype.hasOwnProperty.call(body, 'scheduledAt');
    const bookingDbId = Number(req.params.id);
    const occId = Number(req.params.occId);
    if (!Number.isSafeInteger(bookingDbId) || bookingDbId <= 0
      || !Number.isSafeInteger(occId) || occId <= 0) {
      return res.status(400).json({ error: 'Invalid booking or visit id.' });
    }
    if ((status !== undefined && status !== 'cancelled')
      || (status === 'cancelled' && hasScheduledAt)) {
      return res.status(400).json({ error: 'Only a visit skip or reschedule is allowed.' });
    }

    const session = await getSession(req);
    if (!session) {
      return res.status(401).json({ error: 'Authentication required.' });
    }

    const [bookingRows]: any = await pool.query(
      'SELECT id, user_id, schedule, items, history, contact_city FROM bookings WHERE id = ?',
      [bookingDbId]
    );
    if (!bookingRows?.length) {
      return res.status(404).json({ error: 'Booking not found.' });
    }
    const booking = bookingRows[0];
    if (!hasAdminAccess(session.role) && Number(booking.user_id) !== Number(session.id)) {
      return res.status(403).json({ error: 'You can only modify your own bookings.' });
    }
    if (booking.schedule !== 'recurring') {
      return res.status(400).json({ error: 'Only recurring bookings have individual visits.' });
    }

    const [occRows]: any = await pool.query(
      `SELECT id, seq, status, provider_id, scheduled_at
         FROM booking_occurrences WHERE id = ? AND booking_id = ?`,
      [occId, bookingDbId]
    );
    if (!occRows?.length) {
      return res.status(404).json({ error: 'Visit not found.' });
    }
    const occurrence = occRows[0];
    if (occurrence.status !== 'upcoming') {
      return res.status(409).json({ error: 'Only an upcoming visit can be changed.' });
    }

    let history: any[] = [];
    try {
      history = typeof booking.history === 'string' ? JSON.parse(booking.history) : (booking.history || []);
      if (!Array.isArray(history)) history = [];
    } catch {
      history = [];
    }

    // Skip: cancel this one visit; topUpOccurrences adds a replacement at the
    // end of the series so the plan's length does not shrink.
    if (status === 'cancelled') {
      const [updated]: any = await pool.query(
        `UPDATE booking_occurrences SET status = 'cancelled' WHERE id = ? AND status = 'upcoming'`,
        [occId]
      );
      if (!updated.affectedRows) {
        return res.status(409).json({ error: 'Only an upcoming visit can be skipped.' });
      }
      await topUpOccurrences(bookingDbId);

      history.push({
        at: sgtDateTime(new Date()),
        type: 'visit_skipped',
        note: `Visit #${occurrence.seq} on ${sgtDateTime(occurrence.scheduled_at)} was skipped`,
      });
      await pool.query('UPDATE bookings SET history = ? WHERE id = ?', [JSON.stringify(history), bookingDbId]);

      return res.status(200).json({ success: true, skipped: true });
    }

    if (!hasScheduledAt) {
      return res.status(400).json({ error: 'scheduledAt or status is required.' });
    }
    const newDate = parseIsoDateTime(scheduledAt);
    if (!newDate || newDate.getTime() <= Date.now()) {
      return res.status(400).json({ error: 'New date & time must be in the future.' });
    }

    let db: PoolConnection | undefined;
    try {
      db = await pool.getConnection();
      await db.beginTransaction();

      // Match the assignment lock order. New bookings and reschedules now
      // serialize on the provider roster before checking recurring visits.
      const [roster]: any = await db.query(
        `SELECT sp.id, sp.name, sp.status, sp.city, sp.working_hours, sp.services,
                sp.vendor_id, sp.total_jobs, sp.rating
           FROM service_providers sp
           LEFT JOIN vendors v ON v.id = sp.vendor_id
          WHERE LOWER(sp.city) = LOWER(?) AND sp.status = 'active'
            AND (sp.vendor_id IS NULL OR v.status = 'active')
          ORDER BY sp.id ASC
          FOR UPDATE`,
        [booking.contact_city]
      );
      const [lockedBookings]: any = await db.query(
        `SELECT id, user_id, schedule, status, items, history, contact_city
           FROM bookings WHERE id = ? FOR UPDATE`,
        [bookingDbId]
      );
      const lockedBooking = lockedBookings[0];
      if (!lockedBooking) {
        await db.rollback();
        return res.status(404).json({ error: 'Booking not found.' });
      }
      if (!hasAdminAccess(session.role) && Number(lockedBooking.user_id) !== Number(session.id)) {
        await db.rollback();
        return res.status(403).json({ error: 'You can only modify your own bookings.' });
      }
      if (String(lockedBooking.contact_city).toLowerCase() !== String(booking.contact_city).toLowerCase()) {
        await db.rollback();
        return res.status(409).json({ error: 'The booking location changed. Refresh and try again.' });
      }
      if (lockedBooking.schedule !== 'recurring' || lockedBooking.status !== 'upcoming') {
        await db.rollback();
        return res.status(409).json({ error: 'This recurring booking changed. Refresh and try again.' });
      }

      const [lockedOccurrences]: any = await db.query(
        `SELECT id, seq, status, provider_id,
                DATE_FORMAT(scheduled_at, '%Y-%m-%d %H:%i:%s') AS scheduled_at
           FROM booking_occurrences
          WHERE id = ? AND booking_id = ? FOR UPDATE`,
        [occId, bookingDbId]
      );
      const lockedOccurrence = lockedOccurrences[0];
      if (!lockedOccurrence || lockedOccurrence.status !== 'upcoming') {
        await db.rollback();
        return res.status(409).json({ error: 'Only an upcoming visit can be rescheduled.' });
      }

      // Keep the series chronological: top-ups step forward from the final visit.
      const [neighbourRows]: any = await db.query(
        `SELECT seq, DATE_FORMAT(scheduled_at, '%Y-%m-%d %H:%i:%s') AS scheduled_at
           FROM booking_occurrences WHERE booking_id = ? AND seq IN (?, ?)`,
        [bookingDbId, lockedOccurrence.seq - 1, lockedOccurrence.seq + 1]
      );
      const prev = neighbourRows.find((r: any) => r.seq === lockedOccurrence.seq - 1);
      const next = neighbourRows.find((r: any) => r.seq === lockedOccurrence.seq + 1);
      if (prev && newDate.getTime() <= parseSgt(prev.scheduled_at)!.getTime()) {
        await db.rollback();
        return res.status(400).json({ error: `New time must be after the previous visit (${prev.scheduled_at}).` });
      }
      if (next && newDate.getTime() >= parseSgt(next.scheduled_at)!.getTime()) {
        await db.rollback();
        return res.status(400).json({ error: `New time must be before the following visit (${next.scheduled_at}).` });
      }

      const newSgt = sgtDateTime(newDate);
      if (!newSgt) {
        await db.rollback();
        return res.status(400).json({ error: 'Invalid booking time.' });
      }

      let providerId: number | null = lockedOccurrence.provider_id;
      let reassigned = false;
      if (providerId) {
        const provider = roster.find((p: any) => Number(p.id) === Number(providerId));
        const itemList = typeof lockedBooking.items === 'string'
          ? JSON.parse(lockedBooking.items)
          : lockedBooking.items;
        const durationMin = bookingDurationMinutes(itemList);
        let currentFree = false;
        if (provider) {
          const conflicts = await loadProviderSchedule(
            [Number(providerId)], [newSgt.slice(0, 10)], db, occId
          );
          currentFree = isFreeAt(
            provider,
            providerWorkingHours(provider),
            newDate,
            durationMin,
            conflicts
          );
        }
        if (!currentFree) {
          const coreItems = (Array.isArray(itemList) ? itemList : []).filter(
            (it: any) => !it?.addonId && !it?.addonServiceId
          );
          const serviceTags = await Promise.all(
            coreItems.map((it: any) => skillTagsForService(it.name))
          );
          const candidates = roster
            .filter((p: any) => Number(p.id) !== Number(lockedOccurrence.provider_id))
            .filter((p: any) => {
              let skills: string[] = [];
              try {
                skills = typeof p.services === 'string' ? JSON.parse(p.services) : (p.services || []);
              } catch { skills = []; }
              const lowered = new Set(skills.map((s) => String(s).trim().toLowerCase()));
              return serviceTags.every((tags) => tags.some((t) => lowered.has(t.toLowerCase())));
            })
            .sort((a: any, b: any) =>
              Number(a.total_jobs || 0) - Number(b.total_jobs || 0)
              || Number(b.rating || 0) - Number(a.rating || 0)
              || Number(a.id) - Number(b.id)
            );

          let replacement: any = null;
          if (candidates.length > 0) {
            const candConflicts = await loadProviderSchedule(
              candidates.map((c: any) => Number(c.id)),
              [newSgt.slice(0, 10)],
              db,
              occId
            );
            replacement = candidates.find((c: any) =>
              isFreeAt(c, providerWorkingHours(c), newDate, durationMin, candConflicts)
            ) || null;
          }

          if (replacement) {
            providerId = Number(replacement.id);
            reassigned = true;
          } else {
            providerId = null;
          }
        }
      }

      const [updated]: any = await db.query(
        `UPDATE booking_occurrences
            SET scheduled_at = ?, provider_id = ?, notified_at = NULL, missed_notified_at = NULL
          WHERE id = ? AND status = 'upcoming'`,
        [newSgt, providerId, occId]
      );
      if (!updated.affectedRows) {
        await db.rollback();
        return res.status(409).json({ error: 'The visit changed. Refresh and try again.' });
      }
      const entry = JSON.stringify({
        at: sgtDateTime(new Date()),
        type: 'visit_rescheduled',
        note: `Visit #${lockedOccurrence.seq} moved from ${lockedOccurrence.scheduled_at} to ${newSgt}`,
      });
      await db.query(
        `UPDATE bookings
            SET history = JSON_ARRAY_APPEND(COALESCE(history, JSON_ARRAY()), '$', JSON_EXTRACT(?, '$'))
          WHERE id = ?`,
        [entry, bookingDbId]
      );
      await db.commit();

      return res.status(200).json({
        success: true,
        scheduledAt: newSgt,
        providerId,
        reassigned,
        reassignNeeded: !!(lockedOccurrence.provider_id && !providerId),
      });
    } catch (error) {
      if (db) await db.rollback();
      throw error;
    } finally {
      db?.release();
    }
  } catch (error) {
    console.error('[PATCH /api/bookings/:id/occurrences/:occId]', error);
    return res.status(500).json({ error: 'Failed to update visit.' });
  }
});

/**
 * Admin updates finalized semi-custom package quote (total, notes, scheduledAt)
 * after calling the customer, and emails the checkout link.
 */
router.patch('/:id/quote', async (req, res) => {
  try {
    const session = await getSession(req);
    if (!session || !hasAdminAccess(session.role)) {
      return res.status(403).json({ error: 'Admin access required.' });
    }
    const bookingDbId = Number(req.params.id);
    if (!Number.isSafeInteger(bookingDbId) || bookingDbId <= 0) {
      return res.status(400).json({ error: 'Invalid booking id.' });
    }
    const { total, notes, scheduledAt, quoteStatus } = req.body || {};
    const nextTotal = Number(total);
    if (!Number.isFinite(nextTotal) || nextTotal <= 0) {
      return res.status(400).json({ error: 'A valid positive quote total is required.' });
    }
    const nextStatus = typeof quoteStatus === 'string' && ['pending_call', 'quoted', 'accepted', 'paid'].includes(quoteStatus)
      ? quoteStatus
      : 'quoted';
    const nextSgt = scheduledAt ? sgtDateTime(parseIsoDateTime(scheduledAt) || new Date()) : null;
    const nowSgt = sgtDateTime(new Date())!;
    const entry = JSON.stringify({
      at: nowSgt,
      type: 'quote_updated',
      by: 'admin',
      note: `Quote updated to S$${nextTotal.toFixed(2)} (${nextStatus})`,
    });
    const [upd]: any = await pool.query(
      `UPDATE bookings
          SET total = ?,
              notes = COALESCE(?, notes),
              scheduled_at = COALESCE(?, scheduled_at),
              quote_status = ?,
              history = JSON_ARRAY_APPEND(COALESCE(history, JSON_ARRAY()), '$', JSON_EXTRACT(?, '$'))
        WHERE id = ?`,
      [nextTotal, typeof notes === 'string' ? notes.trim().slice(0, 500) : null, nextSgt, nextStatus, entry, bookingDbId]
    );
    if (!upd.affectedRows) return res.status(404).json({ error: 'Booking not found.' });

    const [rows]: any = await pool.query(
      `SELECT b.booking_id, b.contact_name, u.email
         FROM bookings b
         LEFT JOIN users u ON u.id = b.user_id
        WHERE b.id = ? LIMIT 1`,
      [bookingDbId]
    );
    const b = rows?.[0];
    if (b?.email && nextStatus === 'quoted') {
      sendCustomQuoteReadyEmail({
        to: b.email,
        name: b.contact_name || 'there',
        bookingId: b.booking_id,
        total: nextTotal,
        checkoutUrl: `${publicAppOrigin()}/bookings/${b.booking_id}`,
      }).catch((err) => console.error('[PATCH /api/bookings/:id/quote] email failed:', err));
    }
    return res.json({ success: true, total: nextTotal, quoteStatus: nextStatus });
  } catch (error) {
    console.error('[PATCH /api/bookings/:id/quote]', error);
    return res.status(500).json({ error: 'Failed to update package quote.' });
  }
});

/**
 * Admin splits a unified multi-service package booking into linked child
 * bookings (one per group/Partner, with optional staggered scheduledAt times)
 * so Kynd ops can orchestrate multi-partner delivery cleanly.
 */
router.post('/:id/split-children', async (req, res) => {
  try {
    const session = await getSession(req);
    if (!session || !hasAdminAccess(session.role)) {
      return res.status(403).json({ error: 'Admin access required.' });
    }
    const parentId = Number(req.params.id);
    if (!Number.isSafeInteger(parentId) || parentId <= 0) {
      return res.status(400).json({ error: 'Invalid parent booking id.' });
    }
    const [[parent]]: any = await pool.query(
      `SELECT * FROM bookings WHERE id = ? LIMIT 1`,
      [parentId]
    );
    if (!parent) return res.status(404).json({ error: 'Parent booking not found.' });

    const rawGroups = Array.isArray(req.body?.children) ? req.body.children : null;
    let groups: Array<{ items: any[]; scheduledAt?: string; providerId?: number; notes?: string }> = [];
    if (rawGroups && rawGroups.length > 0) {
      groups = rawGroups;
    } else {
      const parsedItems = typeof parent.items === 'string' ? JSON.parse(parent.items) : (parent.items || []);
      groups = (Array.isArray(parsedItems) ? parsedItems : []).map((it: any) => ({
        items: [it],
        scheduledAt: parent.scheduled_at,
      }));
    }

    const nowSgt = sgtDateTime(new Date())!;
    const createdChildren: Array<{ id: number; bookingId: string }> = [];
    for (let i = 0; i < groups.length; i += 1) {
      const g = groups[i];
      if (!Array.isArray(g.items) || !g.items.length) continue;
      const childRef = `${parent.booking_id}-C${i + 1}`;
      const childTotal = g.items.reduce((sum: number, it: any) => sum + Number(it.priceFrom || 0) * Number(it.qty || 1), 0);
      const childSched = g.scheduledAt
        ? (sgtDateTime(parseIsoDateTime(g.scheduledAt) || new Date(parent.scheduled_at)) || parent.scheduled_at)
        : parent.scheduled_at;
      const [ins]: any = await pool.query(
        `INSERT INTO bookings (
           booking_id, parent_booking_id, items, total, schedule, scheduled_at,
           contact_name, contact_phone, contact_address, contact_city, contact_pincode, contact_area,
           notes, payment, placed_at, status, provider_id, history, user_id
         ) VALUES (?, ?, ?, ?, 'scheduled', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'upcoming', ?, ?, ?)`,
        [
          childRef,
          parentId,
          JSON.stringify(g.items),
          childTotal,
          childSched,
          parent.contact_name,
          parent.contact_phone,
          parent.contact_address,
          parent.contact_city,
          parent.contact_pincode,
          parent.contact_area,
          g.notes || parent.notes || null,
          parent.payment,
          nowSgt,
          g.providerId || null,
          JSON.stringify([{ at: nowSgt, type: 'created', note: `Linked child booking of ${parent.booking_id}` }]),
          parent.user_id,
        ]
      );
      createdChildren.push({ id: Number(ins.insertId), bookingId: childRef });
    }
    return res.status(201).json({ success: true, parentId, children: createdChildren });
  } catch (error) {
    console.error('[POST /api/bookings/:id/split-children]', error);
    return res.status(500).json({ error: 'Failed to create linked child bookings.' });
  }
});

export default router;
