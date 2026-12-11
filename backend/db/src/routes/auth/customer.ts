// customer routes for the auth router.
import { Router } from 'express';
import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import pool from '../../core/db';
import { createSessionToken, SESSION_COOKIE_NAME, verifySessionToken } from '../../core/session';
import { ensureReferralCode, newReferralCode, countAvailableReferralCredits } from '../../lib/referrals';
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
import { DUMMY_PASSWORD_HASH } from './shared';

export function register(router: Router) {
  router.post('/login', async (req, res) => {
    try {
      const body = req.body || {};
      const { email, password } = body;

      if (typeof email !== 'string' || typeof password !== 'string' || !email.trim() || !password) {
        return res.status(400).json({ error: 'Email and password are required.' });
      }

      const normalizedEmail = email.trim().toLowerCase();

      // Find user by email
      const [users] = await pool.query(
        'SELECT id, name, email, password_hash, role, status, session_version, created_at, referral_code, email_verified FROM users WHERE email = ?',
        [normalizedEmail]
      );

      const userArray = users as any[];
      const user = userArray?.[0];
      if (!user || user.status !== 'active' || !user.password_hash) {
        await bcrypt.compare(password, DUMMY_PASSWORD_HASH);
        return res.status(401).json({ error: 'Invalid email or password.' });
      }

      // Verify password
      const isValidPassword = await bcrypt.compare(password, user.password_hash);
      if (!isValidPassword) {
        return res.status(401).json({ error: 'Invalid email or password.' });
      }

      // Ensure every user has a shareable referral code for the "Refer a friend" offer.
      if (!user.referral_code || /^KYND-\d+$/i.test(user.referral_code)) {
        try {
          user.referral_code = await ensureReferralCode(user.id, user.referral_code, pool);
        } catch (e) {
          console.error('Failed to set referral code on login:', e);
          user.referral_code = null;
        }
      }

      // Issue a signed, httpOnly session cookie carrying the user's role.
      // This is what the server (middleware) uses for role-based access control;
      // client-side localStorage state is purely cosmetic.
      const token = await createSessionToken({
        id: user.id,
        email: user.email,
        role: user.role,
        name: user.name,
        sessionVersion: Number(user.session_version),
      });

      setSessionCookie(res, token, user.role);

      const availableReferralCredits = user.role === 'user'
        ? await countAvailableReferralCredits(user.id, pool)
        : 0;

      return res.json({
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
        createdAt: user.created_at,
        referralCode: user.referral_code,
        emailVerified: !isEmailConfigured() || user.email_verified !== 0,
        availableReferralCredits,
      });
    } catch (error) {
      console.error('Login error:', error);
      return res.status(500).json({ error: 'Unable to sign in.' });
    }
  });

  router.post('/logout', async (req, res) => {
    // Clear only the app-specific cookie so switching roles doesn't log out the
    // other app in the same browser.
    const expectedRole = req.get('X-Helpr-Expected-Role');
    if (expectedRole === 'user' || expectedRole === 'provider' || expectedRole === 'vendor') {
      const scopedCookie = expectedRole === 'user'
        ? CUSTOMER_SESSION_COOKIE_NAME
        : expectedRole === 'provider'
          ? PROVIDER_SESSION_COOKIE_NAME
          : VENDOR_SESSION_COOKIE_NAME;
      const legacySession = req.cookies?.[scopedCookie]
        ? null
        : await verifySessionToken(req.cookies?.[SESSION_COOKIE_NAME]);
      clearSessionCookie(res, expectedRole);
      const matchesLegacy = expectedRole === 'vendor'
        ? Boolean(legacySession?.role?.startsWith('vendor_'))
        : legacySession?.role === expectedRole;
      if (matchesLegacy) clearSessionCookie(res);
    } else {
      clearSessionCookie(res);
    }

    return res.json({ message: 'Logged out.' });
  });

  router.get('/session', async (req, res) => {
    const session = await getSession(req);
    if (!session) return res.status(401).json({ error: 'Authentication required.' });
    let emailVerified = true;
    let availableReferralCredits = 0;
    if (session.role === 'user') {
      if (isEmailConfigured()) {
        try {
          const [uRows]: any = await pool.query(
            'SELECT email_verified FROM users WHERE id = ? LIMIT 1',
            [session.id]
          );
          if (uRows?.[0] && uRows[0].email_verified === 0) emailVerified = false;
        } catch { /* column optional pre-migration */ }
      }
      availableReferralCredits = await countAvailableReferralCredits(session.id, pool);
    }
    return res.json({
      id: session.id,
      name: session.name,
      email: session.email,
      role: session.role,
      vendorId: session.vendorId,
      providerId: session.providerId,
      emailVerified,
      availableReferralCredits,
    });
  });

  router.post('/signup', async (req, res) => {
    try {
      const body = req.body;
      const { name, email, password } = body;

      if (!name || !email || !password) {
        return res.status(400).json({ error: 'All fields are required.' });
      }

      if (Object.prototype.hasOwnProperty.call(body, 'secret')) {
        return res.status(403).json({ error: 'Admin signup is disabled. Use the controlled bootstrap process.' });
      }

      if (password.length < 8) {
        return res.status(400).json({ error: 'Password must be at least 8 characters.' });
      }

      const normalizedEmail = email.trim().toLowerCase();

      const assignedRole = 'user';

      // Check if user already exists
      const [existingUsers] = await pool.query(
        'SELECT id FROM users WHERE email = ?',
        [normalizedEmail]
      );

      if (Array.isArray(existingUsers) && existingUsers.length > 0) {
        return res.status(409).json({ error: 'Unable to create account. Please check your details or sign in.' });
      }

      // Hash password
      const passwordHash = await bcrypt.hash(password, 10);

      const referralCode = newReferralCode();

      const emailConfigured = isEmailConfigured();
      const rawVerifyToken = crypto.randomBytes(32).toString('hex');
      const hashedVerifyToken = crypto.createHash('sha256').update(rawVerifyToken).digest('hex');

      // Insert user without explicitly listing 'joined', relying on DEFAULT CURRENT_DATE.
      // When no email provider is configured, auto-verify so checkout is not blocked
      // on an email that can never arrive.
      const [result] = await pool.query(
        'INSERT INTO users (name, email, password_hash, role, status, referral_code, email_verified, email_verification_token, email_verification_expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, DATE_ADD(NOW(), INTERVAL 24 HOUR))',
        [name.trim(), normalizedEmail, passwordHash, assignedRole, 'active', referralCode, emailConfigured ? 0 : 1, emailConfigured ? hashedVerifyToken : null]
      );

      const insertResult = result as any;
      const userId = insertResult.insertId;

      const [newUsers] = await pool.query(
        'SELECT created_at FROM users WHERE id = ?',
        [userId]
      );
      const createdAt = (newUsers as any[])[0]?.created_at;

      // Issue session token
      const token = await createSessionToken({
        id: userId,
        email: normalizedEmail,
        role: assignedRole,
        name: name.trim(),
        sessionVersion: 1,
      });

      setSessionCookie(res, token, assignedRole);

      if (emailConfigured) {
        const verifyUrl = `${publicAppOrigin()}/verify-email?token=${encodeURIComponent(rawVerifyToken)}`;
        // Send email verification link (and welcome copy) without blocking signup response.
        sendEmailVerificationEmail({
          to: normalizedEmail,
          name: name.trim(),
          verifyUrl,
        }).catch((err) => console.error('[auth/signup] verification email failed:', err));
      }

      return res.status(201).json({
        id: userId,
        name: name.trim(),
        email: normalizedEmail,
        role: assignedRole,
        createdAt,
        referralCode,
        emailVerified: !emailConfigured,
        availableReferralCredits: 0,
      });
    } catch (error: any) {
      console.error('Signup error:', error);
      return res.status(500).json({ error: 'Unable to create account.' });
    }
  });

  router.post('/verify-email', async (req, res) => {
    try {
      const rawToken = typeof req.body?.token === 'string' ? req.body.token.trim() : '';
      if (!rawToken || rawToken.length < 16) {
        return res.status(400).json({ error: 'Verification token is required.' });
      }
      const hashed = crypto.createHash('sha256').update(rawToken).digest('hex');
      const [rows]: any = await pool.query(
        `SELECT id, name, email, referral_code, email_verified, email_verification_expires_at
         FROM users
        WHERE email_verification_token = ?
        LIMIT 1`,
        [hashed]
      );
      const user = rows?.[0];
      if (!user) {
        return res.status(400).json({ error: 'Invalid or expired verification link.' });
      }
      if (user.email_verification_expires_at && new Date(user.email_verification_expires_at).getTime() < Date.now()) {
        return res.status(400).json({ error: 'This verification link has expired. Please request a new one.' });
      }
      await pool.query(
        `UPDATE users
          SET email_verified = 1,
              email_verification_token = NULL,
              email_verification_expires_at = NULL
        WHERE id = ?`,
        [user.id]
      );
      sendWelcomeEmail({
        to: user.email,
        name: user.name,
        referralCode: user.referral_code,
      }).catch((err) => console.error('[auth/verify-email] welcome email failed:', err));
      return res.json({ verified: true });
    } catch (error) {
      console.error('[POST /api/auth/verify-email]', error);
      return res.status(500).json({ error: 'Unable to verify email.' });
    }
  });

  router.post('/resend-verification', requireCustomerSession, async (req, res) => {
    try {
      const session = req.session!;
      const [rows]: any = await pool.query(
        'SELECT id, name, email, email_verified FROM users WHERE id = ? LIMIT 1',
        [session.id]
      );
      const user = rows?.[0];
      if (!user) return res.status(404).json({ error: 'Account not found.' });
      if (user.email_verified !== 0) {
        return res.json({ alreadyVerified: true });
      }
      const rawVerifyToken = crypto.randomBytes(32).toString('hex');
      const hashedVerifyToken = crypto.createHash('sha256').update(rawVerifyToken).digest('hex');
      await pool.query(
        `UPDATE users
          SET email_verification_token = ?,
              email_verification_expires_at = DATE_ADD(NOW(), INTERVAL 24 HOUR)
        WHERE id = ?`,
        [hashedVerifyToken, user.id]
      );
      const verifyUrl = `${publicAppOrigin()}/verify-email?token=${encodeURIComponent(rawVerifyToken)}`;
      await sendEmailVerificationEmail({
        to: user.email,
        name: user.name,
        verifyUrl,
      });
      return res.json({ sent: true, emailConfigured: isEmailConfigured() });
    } catch (error) {
      console.error('[POST /api/auth/resend-verification]', error);
      return res.status(500).json({ error: 'Unable to resend verification email.' });
    }
  });
}
