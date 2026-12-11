// updates routes for the bookings router.
import { Router } from 'express';
import type { PoolConnection } from 'mysql2/promise';
import pool from '../../core/db';
import { hasAdminAccess } from '../../core/session';
import {
  getSession,
  requireCustomerOrAdminSession,
  requireCustomerSession,
} from '../../core/session';
import { handleBookingAssignment } from '../../lib/bookingAssignment';
import { topUpOccurrences } from '../../lib/occurrences';
import { sgtDateTime, parseSgt } from '../../core/values';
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
  findAvailableProvider, loadProviderSchedule, PROVIDER_CITY_MATCH,
} from '../../lib/providerSchedule';

export function register(router: Router) {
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
            WHERE ${PROVIDER_CITY_MATCH} AND sp.status = 'active'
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
          WHERE ${PROVIDER_CITY_MATCH} AND sp.status = 'active'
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
}
