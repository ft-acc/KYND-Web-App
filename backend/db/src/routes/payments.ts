import { Router } from 'express';
import {
  cancelPaymentIntent, createPaymentIntent, paymentCurrency,
  AirwallexConfigError, retrievePaymentIntent, verifyWebhookSignature,
} from '../lib/airwallex';
import { requireCustomerSession } from '../core/session';
import { priceOrder, PricingError } from '../lib/pricing';
import { paymentIntentBelongsToUser } from '../lib/paymentVerification';
import { validatePaymentReturnUrl } from '../core/values';
import pool from '../core/db';
import { findPaidUnbookedCheckout, saveCheckoutSnapshot } from '../lib/paymentCheckouts';
import {
  getFirstBookingDiscountReservation,
  releaseAbandonedFirstBookingDiscount,
  reserveFirstBookingDiscount,
} from '../lib/firstBookingDiscount';
import {
  newBookingReference, normalizeBookingContact, parseIsoDateTime,
} from '../lib/bookingInput';
import { ensureAirwallexCustomerId } from '../lib/recurringBilling';
import { isEmailConfigured } from '../lib/email';

const router = Router();

/**
 * Airwallex server-to-server webhook for payment_intent lifecycle updates.
 * Authenticated via HMAC-SHA256 signature (x-timestamp + x-signature), not user session.
 */
router.post('/webhook', async (req, res) => {
  const secret = process.env.AIRWALLEX_WEBHOOK_SECRET;
  if (!secret || secret.trim().length < 8) {
    return res.status(503).json({ error: 'Airwallex webhook secret is not configured.' });
  }
  const rawBody = (req as typeof req & { rawBody?: string }).rawBody ?? JSON.stringify(req.body ?? {});
  const verification = verifyWebhookSignature(
    rawBody,
    req.get('x-timestamp'),
    req.get('x-signature'),
    secret,
  );
  if (!verification.ok) {
    return res.status(401).json({ error: 'Invalid webhook signature.' });
  }

  const eventName = String(req.body?.name || '');
  const obj = req.body?.data?.object || req.body?.data || {};
  const intentId = typeof obj?.id === 'string' ? obj.id.trim() : '';

  if (intentId) {
    if (eventName === 'payment_intent.succeeded') {
      await pool.query(
        `UPDATE bookings
         SET payment_status = 'paid'
         WHERE payment_intent_id = ? AND payment_status <> 'paid'`,
        [intentId],
      );
    } else if (eventName === 'payment_intent.payment_failed') {
      await pool.query(
        `UPDATE bookings
         SET payment_status = 'failed'
         WHERE payment_intent_id = ? AND payment_status = 'pending'`,
        [intentId],
      );
      await pool.query(
        `DELETE FROM first_booking_discount_redemptions
         WHERE payment_intent_id = ? AND status = 'reserved'`,
        [intentId],
      );
    } else if (eventName === 'payment_intent.cancelled') {
      await pool.query(
        `UPDATE bookings
         SET payment_status = 'cancelled'
         WHERE payment_intent_id = ? AND payment_status = 'pending'`,
        [intentId],
      );
      await pool.query(
        `DELETE FROM first_booking_discount_redemptions
         WHERE payment_intent_id = ? AND status = 'reserved'`,
        [intentId],
      );
    }
  }

  return res.json({ received: true, event: eventName || null });
});

router.use(requireCustomerSession);

router.post('/quote', async (req, res) => {
  try {
    const session = req.session!;
    const body = req.body || {};
    const priced = await priceOrder({
      items: body.items,
      addOns: body.addOns,
      schedule: body.schedule,
      recurrence: body.recurrence,
      offer: body.offer,
      referralCode: body.referralCode,
      userId: session.id,
      scheduledAt: body.scheduledAt || null,
      bundleSlug: typeof body.bundleSlug === 'string' ? body.bundleSlug : null,
      bundleId: body.bundleId ?? null,
      campaignCode: typeof body.campaignCode === 'string' ? body.campaignCode : null,
    });
    return res.json(priced);
  } catch (error: any) {
    if (error instanceof PricingError) {
      return res.status(error.status).json({ error: error.message });
    }
    console.error('[POST /api/payments/quote]', error);
    return res.status(500).json({ error: 'Failed to price this order.' });
  }
});

/**
 * Creates an Airwallex PaymentIntent for a checkout.
 *
 * Body: { items, addOns?, schedule, recurrence?, scheduledAt?, contact, offer?, returnUrl? }
 * Amount and merchant order reference are generated server-side.
 */
router.post('/create-intent', async (req, res) => {
  try {
    const session = req.session!;

    if (isEmailConfigured()) {
      try {
        const [uRows]: any = await pool.query(
          'SELECT email_verified FROM users WHERE id = ? LIMIT 1',
          [session.id]
        );
        if (uRows?.[0] && uRows[0].email_verified === 0) {
          return res.status(403).json({
            error: 'Please confirm your email address before completing checkout. Check your inbox for the verification link.',
            code: 'EMAIL_NOT_VERIFIED',
          });
        }
      } catch { /* pre-migration fallback */ }
    }

    const body = req.body || {};
    const {
      returnUrl, items, addOns, schedule, offer, contact,
      referralCode, recurrence,
    } = body;
    const requestedOffer = typeof offer === 'string' ? offer : offer?.id;

    if (!Array.isArray(items) || !items.length) {
      return res.status(400).json({ error: 'Order items are required to price the payment.' });
    }
    if (!['instant', 'scheduled', 'recurring'].includes(schedule)) {
      return res.status(400).json({ error: 'Invalid booking schedule.' });
    }
    if (!normalizeBookingContact(contact)) {
      return res.status(400).json({ error: 'Invalid contact or address details.' });
    }

    const scheduledDate = schedule === 'instant' ? null : parseIsoDateTime(body.scheduledAt);
    if (schedule !== 'instant' && (!scheduledDate || scheduledDate.getTime() <= Date.now())) {
      return res.status(400).json({ error: 'A valid future booking time is required.' });
    }

    let validatedReturnUrl: string | undefined;
    if (returnUrl != null) {
      const validated = validatePaymentReturnUrl(returnUrl);
      if (!validated) {
        return res.status(400).json({ error: 'Payment return URL is not allowed.' });
      }
      validatedReturnUrl = validated;
    }

    const existingFirstReservation = await getFirstBookingDiscountReservation(pool, session.id);
    if (existingFirstReservation?.status === 'reserved') {
      const canStartCheckout = await releaseAbandonedFirstBookingDiscount(
        pool,
        session.id,
        { retrieve: retrievePaymentIntent, cancel: cancelPaymentIntent }
      );
      if (!canStartCheckout) {
        return res.status(409).json({
          error: 'A first-booking checkout is already reserved or has completed payment. Resume that checkout before starting another.',
        });
      }
    }

    const priced = await priceOrder({
      items,
      addOns,
      schedule,
      recurrence,
      offer,
      referralCode,
      userId: session.id,
      scheduledAt: body.scheduledAt || null,
      bundleSlug: typeof body.bundleSlug === 'string' ? body.bundleSlug : null,
      bundleId: body.bundleId ?? null,
      campaignCode: typeof body.campaignCode === 'string' ? body.campaignCode : null,
    });
    if (requestedOffer === 'first' && priced.offerId !== 'first') {
      return res.status(409).json({ error: 'The first-booking discount is no longer available.' });
    }

    const bookingId = newBookingReference();
    const airwallexCustomerId = schedule === 'recurring'
      ? await ensureAirwallexCustomerId(session.id, session.email, session.name)
      : null;

    const intent = await createPaymentIntent({
      amount: priced.total,
      currency: paymentCurrency(),
      merchantOrderId: bookingId,
      customerId: airwallexCustomerId || undefined,
      metadata: {
        userId: String(session.id),
        bookingId,
        total: String(priced.total),
        discount: String(priced.discount),
        recurring: schedule === 'recurring' ? 'true' : 'false',
      },
      returnUrl: validatedReturnUrl,
      descriptor: schedule === 'recurring' ? 'KYND Monthly Plan' : 'KYND Services',
    });

    if (priced.offerId === 'first') {
      let reserved: boolean;
      try {
        reserved = await reserveFirstBookingDiscount(pool, session.id, intent.id);
      } catch (error) {
        await cancelPaymentIntent(intent.id).catch((cancelError) => {
          console.error('[POST /api/payments/create-intent] could not cancel unreserved intent:', cancelError);
        });
        throw error;
      }
      if (!reserved) {
        await cancelPaymentIntent(intent.id).catch((cancelError) => {
          console.error('[POST /api/payments/create-intent] could not cancel competing intent:', cancelError);
        });
        return res.status(409).json({
          error: 'Another checkout claimed the first-booking discount. Please restart checkout.',
        });
      }
    }

    try {
      await saveCheckoutSnapshot(session.id, intent.id, bookingId, body);
    } catch (error) {
      await cancelPaymentIntent(intent.id).catch((cancelError) => {
        console.error('[POST /api/payments/create-intent] could not cancel unrecoverable intent:', cancelError);
      });
      throw error;
    }

    return res.status(201).json({
      id: intent.id,
      bookingId,
      clientSecret: intent.client_secret,
      amount: intent.amount,
      currency: intent.currency,
      airwallexCustomerId: airwallexCustomerId || undefined,
      recurring: schedule === 'recurring',
      pricedTotal: priced.total,
      discount: priced.discount,
      bundleDiscount: priced.bundleDiscount,
      campaignDiscount: priced.campaignDiscount,
      bookingFee: priced.bookingFee,
      bundleSlug: priced.bundleSlug,
      campaignCode: priced.campaignCode,
      items: priced.items,
      addOns: priced.addOns,
    });
  } catch (error: any) {
    console.error('[POST /api/payments/create-intent]', error);
    if (error instanceof PricingError) {
      return res.status(error.status).json({ error: error.message });
    }
    if (error instanceof AirwallexConfigError) {
      return res.status(503).json({ error: 'Payments are temporarily unavailable.' });
    }
    return res.status(500).json({ error: 'Failed to create payment intent.' });
  }
});

/**
 * Server-side recovery: finds this customer's paid checkout that never became a
 * booking (e.g. browser lost its saved order). The client then POSTs /bookings
 * with just the paymentIntentId and the stored snapshot completes the order.
 */
router.get('/recoverable', async (req, res) => {
  try {
    const found = await findPaidUnbookedCheckout(req.session!.id);
    return res.status(200).json(found || {});
  } catch (error) {
    console.error('[GET /api/payments/recoverable]', error);
    return res.status(500).json({ error: 'Failed to look up payments.' });
  }
});

/**
 * Retrieves an Airwallex PaymentIntent so the client can verify status
 * before treating an order as paid.
 */
router.get('/:id', async (req, res) => {
  try {
    const session = req.session!;

    const id = req.params.id;
    if (!id || typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(id)) {
      return res.status(400).json({ error: 'Payment intent id is required.' });
    }

    const intent = await retrievePaymentIntent(id);
    if (String(intent.id || '') !== id) {
      return res.status(404).json({ error: 'Payment intent not found.' });
    }

    if (!paymentIntentBelongsToUser(intent, session.id)) {
      return res.status(404).json({ error: 'Payment intent not found.' });
    }

    return res.status(200).json({
      id: intent.id,
      status: intent.status,
      amount: intent.amount,
      currency: intent.currency,
      merchantOrderId: intent.merchant_order_id,
    });
  } catch (error: any) {
    console.error('[GET /api/payments/[id]]', error);
    return res.status(500).json({ error: 'Failed to retrieve payment intent.' });
  }
});

export default router;
