// quotes routes for the bookings router.
import { Router } from 'express';
import pool from '../../core/db';
import { hasAdminAccess } from '../../core/session';
import {
  getSession,
  requireCustomerOrAdminSession,
  requireCustomerSession,
} from '../../core/session';
import { sgtDateTime } from '../../core/values';
import { priceOrder, PricingError } from '../../lib/pricing';
import {
  attachFirstBookingDiscountToBooking,
  claimFirstBookingDiscount,
  getFirstBookingDiscountReservation,
  releaseAbandonedFirstBookingDiscount,
} from '../../lib/firstBookingDiscount';
import {
  findExistingCardBooking,
  verifyCardPaymentForBooking,
  verifyStoredCardPayment,
  PaymentVerificationError,
} from '../../lib/paymentVerification';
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
  findAvailableProvider, loadProviderSchedule,
} from '../../lib/providerSchedule';

export function register(router: Router) {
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
}
