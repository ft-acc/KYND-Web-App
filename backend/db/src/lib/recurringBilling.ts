import pool from '../core/db';
import {
  confirmPaymentIntentWithConsent,
  createAirwallexCustomer,
  createPaymentIntent,
  listVerifiedPaymentConsents,
  paymentCurrency,
  retrievePaymentIntent,
} from './airwallex';
import { parseSgt, sgtDateTime } from '../core/values';

/**
 * Advances a Singapore wall-clock timestamp by exactly 1 calendar month,
 * keeping the exact same day-of-month (clamped to the last day of the target
 * month, e.g. Jan 31 -> Feb 28/29) and exact same HH:mm:ss.
 */
export function addOneCalendarMonthSgt(base: Date | string): string | null {
  const sgt = typeof base === 'string' ? base.trim() : sgtDateTime(base);
  if (!sgt) return null;
  const m = sgt.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/);
  if (!m) {
    const parsed = parseSgt(sgt);
    if (!parsed) return null;
    return addOneCalendarMonthSgt(parsed);
  }
  const year = Number(m[1]);
  const month = Number(m[2]); // 1..12
  const day = Number(m[3]);
  const hh = m[4];
  const mm = m[5];
  const ss = m[6];

  const nextMonthZero = month; // 1..12 -> next month 0-indexed
  const nextYear = year + Math.floor(nextMonthZero / 12);
  const nextMonth = (nextMonthZero % 12) + 1; // 1..12
  const lastDayOfNextMonth = new Date(Date.UTC(nextYear, nextMonth, 0)).getUTCDate();
  const clampedDay = Math.min(day, lastDayOfNextMonth);

  const pad = (n: number) => String(n).padStart(2, '0');
  return `${nextYear}-${pad(nextMonth)}-${pad(clampedDay)} ${hh}:${mm}:${ss}`;
}

export async function ensureAirwallexCustomerId(
  userId: number,
  email?: string,
  name?: string
): Promise<string | null> {
  try {
    const [rows]: any = await pool.query(
      'SELECT airwallex_customer_id FROM users WHERE id = ? LIMIT 1',
      [userId]
    );
    const existing = rows?.[0]?.airwallex_customer_id;
    if (existing) return String(existing);

    const created = await createAirwallexCustomer({
      merchantCustomerId: `kynd-user-${userId}`,
      email,
      name,
    });
    await pool.query(
      'UPDATE users SET airwallex_customer_id = ? WHERE id = ?',
      [created.id, userId]
    );
    return created.id;
  } catch (err) {
    console.warn('[recurringBilling] Could not ensure Airwallex customer:', (err as Error)?.message || err);
    return null;
  }
}

export async function resolveConsentIdForIntent(
  paymentIntentId: string,
  userId: number
): Promise<string | null> {
  try {
    const intent = await retrievePaymentIntent(paymentIntentId);
    if (intent?.payment_consent_id) {
      return String(intent.payment_consent_id);
    }
    const customerId = intent?.customer_id;
    if (customerId) {
      const consents = await listVerifiedPaymentConsents(String(customerId));
      const mit = consents.find((c) => c.next_triggered_by === 'merchant') || consents[0];
      if (mit?.id) return mit.id;
    }
    const [uRows]: any = await pool.query(
      'SELECT airwallex_customer_id FROM users WHERE id = ? LIMIT 1',
      [userId]
    );
    const storedCust = uRows?.[0]?.airwallex_customer_id;
    if (storedCust) {
      const consents = await listVerifiedPaymentConsents(String(storedCust));
      const mit = consents.find((c) => c.next_triggered_by === 'merchant') || consents[0];
      if (mit?.id) return mit.id;
    }
  } catch (err) {
    console.warn('[recurringBilling] Could not resolve payment consent:', (err as Error)?.message || err);
  }
  return null;
}

export interface RecurringBillingBatchResult {
  due: number;
  charged: number;
  failed: number;
  errors: Array<{ bookingId: string; error: string }>;
}

/**
 * Charges all active recurring card bookings whose exact monthly anniversary
 * `next_billing_at` has arrived. Idempotent via `recurring_billing_cycles`
 * and serialized via MySQL GET_LOCK.
 */
export async function runRecurringBillingBatch(): Promise<RecurringBillingBatchResult> {
  const lockConn = await pool.getConnection();
  let acquired = false;
  try {
    const [lockRows]: any = await lockConn.query(
      "SELECT GET_LOCK('charge_recurring_billing', 0) AS acquired"
    );
    acquired = Number(lockRows?.[0]?.acquired) === 1;
    if (!acquired) {
      const err: any = new Error('A recurring billing run is already in progress.');
      err.status = 409;
      throw err;
    }

    const nowSgt = sgtDateTime(new Date())!;
    const [dueRows]: any = await pool.query(
      `SELECT b.id, b.booking_id, b.user_id, b.billing_amount, b.total,
              b.airwallex_consent_id,
              DATE_FORMAT(b.next_billing_at, '%Y-%m-%d %H:%i:%s') AS next_billing_at,
              u.airwallex_customer_id, u.email, u.name
         FROM bookings b
         JOIN users u ON u.id = b.user_id
        WHERE b.schedule = 'recurring'
          AND b.status = 'upcoming'
          AND b.payment = 'card'
          AND b.airwallex_consent_id IS NOT NULL
          AND b.next_billing_at IS NOT NULL
          AND b.next_billing_at <= ?
        ORDER BY b.next_billing_at ASC
        LIMIT 100`,
      [nowSgt]
    );

    let charged = 0;
    let failed = 0;
    const errors: Array<{ bookingId: string; error: string }> = [];

    for (const row of dueRows as any[]) {
      const amount = Number(row.billing_amount || row.total || 0);
      if (!Number.isFinite(amount) || amount <= 0) continue;

      const [[seqRow]]: any = await pool.query(
        'SELECT COALESCE(MAX(cycle_seq), 1) AS max_seq FROM recurring_billing_cycles WHERE booking_id = ?',
        [row.id]
      );
      const nextSeq = Number(seqRow?.max_seq || 1) + 1;

      try {
        const [ins]: any = await pool.query(
          `INSERT IGNORE INTO recurring_billing_cycles
             (booking_id, cycle_seq, billing_at, amount, currency, status)
           VALUES (?, ?, ?, ?, ?, 'pending')`,
          [row.id, nextSeq, row.next_billing_at, amount, paymentCurrency()]
        );
        if (!ins?.affectedRows) continue;
        const cycleId = Number(ins.insertId);

        const intent = await createPaymentIntent({
          amount,
          currency: paymentCurrency(),
          merchantOrderId: `${row.booking_id}-M${nextSeq}`,
          customerId: row.airwallex_customer_id || undefined,
          metadata: {
            userId: String(row.user_id),
            bookingId: row.booking_id,
            cycleSeq: String(nextSeq),
            recurring: 'true',
          },
          descriptor: 'KYND Monthly Plan',
        });

        const confirmed = await confirmPaymentIntentWithConsent({
          intentId: intent.id,
          paymentConsentId: String(row.airwallex_consent_id),
        });

        const succeeded = String(confirmed.status || '').toUpperCase() === 'SUCCEEDED';
        if (succeeded) {
          const followingBillingAt = addOneCalendarMonthSgt(row.next_billing_at);
          await pool.query(
            `UPDATE recurring_billing_cycles
                SET payment_intent_id = ?, status = 'paid'
              WHERE id = ?`,
            [confirmed.id, cycleId]
          );
          await pool.query(
            `UPDATE bookings
                SET next_billing_at = ?,
                    history = JSON_ARRAY_APPEND(
                      COALESCE(history, JSON_ARRAY()),
                      '$',
                      JSON_OBJECT('at', ?, 'type', 'recurring_charged', 'note', ?)
                    )
              WHERE id = ?`,
            [
              followingBillingAt,
              nowSgt,
              `Monthly renewal #${nextSeq} charged S$${amount.toFixed(2)}`,
              row.id,
            ]
          );
          charged += 1;
        } else {
          const msg = `Unexpected status: ${confirmed.status}`;
          await pool.query(
            `UPDATE recurring_billing_cycles
                SET payment_intent_id = ?, status = 'failed', error_message = ?
              WHERE id = ?`,
            [confirmed.id, msg.slice(0, 255), cycleId]
          );
          failed += 1;
          errors.push({ bookingId: row.booking_id, error: msg });
        }
      } catch (err: any) {
        const msg = String(err?.message || 'Charge failed').slice(0, 255);
        await pool.query(
          `UPDATE recurring_billing_cycles
              SET status = 'failed', error_message = ?
            WHERE booking_id = ? AND cycle_seq = ? AND status = 'pending'`,
          [msg, row.id, nextSeq]
        ).catch(() => {});
        failed += 1;
        errors.push({ bookingId: row.booking_id, error: msg });
      }
    }

    return { due: dueRows.length, charged, failed, errors };
  } finally {
    if (acquired) {
      await lockConn.query("SELECT RELEASE_LOCK('charge_recurring_billing')").catch(() => {});
    }
    lockConn.release();
  }
}
