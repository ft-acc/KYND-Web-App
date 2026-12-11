// Helpers shared by the bookings router parts. Split out of src/routes/bookings.ts;
// every part registers its routes on the same Router instance so the mounted
// path and the route table are unchanged.
import pool from '../../core/db';
import { sendProviderAssignmentWhatsApp } from '../../lib/whatsapp';
import {
  getSession,
  requireCustomerOrAdminSession,
  requireCustomerSession,
} from '../../core/session';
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

export function parseStoredJson(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

export async function existingCardBookingResponse(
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

export async function notifyProviderAssignment(bookingDbId: number, providerId: number) {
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
