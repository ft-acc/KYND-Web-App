import { randomBytes } from 'crypto';
import type { Pool } from 'mysql2/promise';

const REFERRAL_DISCOUNT = 15;
export const REFERRER_REWARD_AMOUNT = 10;

type ReferralDatabase = Pick<Pool, 'query'>;

export function newReferralCode(): string {
  return `KYND-${randomBytes(7).toString('hex').toUpperCase()}`;
}

export function isLegacyReferralCode(code: unknown): boolean {
  return typeof code === 'string' && /^KYND-\d+$/i.test(code);
}

export async function ensureReferralCode(
  userId: number,
  existingCode: string | null | undefined,
  db: ReferralDatabase
): Promise<string> {
  if (existingCode && !isLegacyReferralCode(existingCode)) return existingCode;

  for (let attempt = 0; attempt < 3; attempt += 1) {
    const referralCode = newReferralCode();
    try {
      await db.query(
        `UPDATE users
            SET referral_code = ?
          WHERE id = ? AND (referral_code IS NULL OR referral_code = ?)`,
        [referralCode, userId, existingCode || null]
      );
      const [rows] = await db.query(
        'SELECT referral_code FROM users WHERE id = ?',
        [userId]
      );
      const savedCode = (rows as any[])[0]?.referral_code;
      if (savedCode && !isLegacyReferralCode(savedCode)) return savedCode;
    } catch (error: any) {
      if (error?.code !== 'ER_DUP_ENTRY' || attempt === 2) throw error;
    }
  }

  throw new Error('Unable to allocate a unique referral code.');
}

export async function validateReferralCode(
  code: unknown,
  sessionUserId: number | undefined,
  db: ReferralDatabase
): Promise<{ valid: boolean; discount: number; reason?: string }> {
  if (typeof code !== 'string') return { valid: false, discount: 0 };

  const normalizedCode = code.trim().toUpperCase();
  if (!normalizedCode || normalizedCode.length > 20 || isLegacyReferralCode(normalizedCode)) {
    return { valid: false, discount: 0 };
  }

  // Referral codes are strictly for a referee's very first booking.
  if (sessionUserId !== undefined) {
    const [existingBookings]: any = await db.query(
      `SELECT id FROM bookings WHERE user_id = ? AND status <> 'cancelled' LIMIT 1`,
      [sessionUserId]
    );
    if (existingBookings?.length) {
      return {
        valid: false,
        discount: 0,
        reason: 'Referral codes can only be used on your first booking.',
      };
    }
  }

  const [rows] = await db.query(
    'SELECT id FROM users WHERE referral_code = ? LIMIT 1',
    [normalizedCode]
  );
  const referrer = (rows as any[])[0];
  if (!referrer || (sessionUserId !== undefined && Number(referrer.id) === Number(sessionUserId))) {
    return { valid: false, discount: 0 };
  }

  return { valid: true, discount: REFERRAL_DISCOUNT };
}

/**
 * Grants the referrer a S$10 credit ONCE the referee's booking is completed.
 * Idempotent via UNIQUE(booking_id) on `referral_rewards`.
 */
export async function awardReferralRewardOnCompletion(
  bookingDbId: number,
  db: ReferralDatabase
): Promise<boolean> {
  try {
    const [bRows]: any = await db.query(
      'SELECT id, user_id, referral_code FROM bookings WHERE id = ? LIMIT 1',
      [bookingDbId]
    );
    const booking = bRows?.[0];
    if (!booking?.referral_code || !booking?.user_id) return false;

    const code = String(booking.referral_code).trim().toUpperCase();
    const [rRows]: any = await db.query(
      'SELECT id FROM users WHERE referral_code = ? AND id <> ? LIMIT 1',
      [code, booking.user_id]
    );
    const referrerId = rRows?.[0]?.id;
    if (!referrerId) return false;

    const [ins]: any = await db.query(
      `INSERT IGNORE INTO referral_rewards
         (referrer_user_id, referee_user_id, booking_id, amount, status)
       VALUES (?, ?, ?, ?, 'available')`,
      [referrerId, booking.user_id, bookingDbId, REFERRER_REWARD_AMOUNT]
    );
    return Number(ins?.affectedRows || 0) > 0;
  } catch (err) {
    console.warn('[referrals] awardReferralRewardOnCompletion skipped:', (err as Error)?.message || err);
    return false;
  }
}

export async function countAvailableReferralCredits(
  userId: number,
  db: ReferralDatabase
): Promise<number> {
  try {
    const [rows]: any = await db.query(
      `SELECT COUNT(*) AS cnt FROM referral_rewards WHERE referrer_user_id = ? AND status = 'available'`,
      [userId]
    );
    return Number(rows?.[0]?.cnt || 0);
  } catch {
    return 0;
  }
}

export async function redeemOneReferralCredit(
  userId: number,
  bookingDbId: number,
  db: ReferralDatabase
): Promise<boolean> {
  try {
    const [rows]: any = await db.query(
      `SELECT id FROM referral_rewards
        WHERE referrer_user_id = ? AND status = 'available'
        ORDER BY id ASC
        LIMIT 1`,
      [userId]
    );
    const rewardId = rows?.[0]?.id;
    if (!rewardId) return false;
    const [upd]: any = await db.query(
      `UPDATE referral_rewards
          SET status = 'redeemed', redeemed_booking_id = ?, redeemed_at = NOW()
        WHERE id = ? AND status = 'available'`,
      [bookingDbId, rewardId]
    );
    return Number(upd?.affectedRows || 0) > 0;
  } catch {
    return false;
  }
}
