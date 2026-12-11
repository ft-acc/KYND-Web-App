// referrals routes for the auth router.
import { Router } from 'express';
import pool from '../../core/db';
import { ensureReferralCode, validateReferralCode } from '../../lib/referrals';
import {
  isEmailConfigured,
  publicAppOrigin,
  sendEmailVerificationEmail,
  sendPasswordResetEmail,
  sendWelcomeEmail,
} from '../../lib/email';
import {
  clearSessionCookie, CUSTOMER_SESSION_COOKIE_NAME, getSession,
  PROVIDER_SESSION_COOKIE_NAME, requireCustomerSession, setSessionCookie,
  VENDOR_SESSION_COOKIE_NAME,
} from '../../core/session';

export function register(router: Router) {
  router.get('/referral-code', requireCustomerSession, async (req, res) => {
    try {
      const session = await getSession(req);
      if (!session) {
        return res.status(401).json({ error: 'Authentication required.' });
      }

      const [users] = await pool.query(
        'SELECT id, referral_code FROM users WHERE id = ?',
        [session.id]
      );
      const userArray = users as any[];
      if (!userArray || userArray.length === 0) {
        return res.status(404).json({ error: 'User not found.' });
      }

      const user = userArray[0];
      let referralCode: string;
      try {
        referralCode = await ensureReferralCode(user.id, user.referral_code, pool);
      } catch (e) {
        console.error('Failed to generate referral code:', e);
        return res.status(500).json({ error: 'Unable to generate referral code.' });
      }

      return res.json({ referralCode });
    } catch (error) {
      console.error('Get referral code error:', error);
      return res.status(500).json({ error: 'Unable to get referral code.' });
    }
  });

  router.post('/validate-referral', async (req, res) => {
    try {
      const code = req.body?.code;
      const session = await getSession(req);
      const customerId = session?.role === 'user' ? session.id : undefined;
      const result = await validateReferralCode(code, customerId, pool);
      return res.json(result);
    } catch (error) {
      console.error('Validate referral error:', error);
      return res.status(500).json({ error: 'Unable to validate referral code.' });
    }
  });
}
