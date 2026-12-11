// passwords routes for the auth router.
import { Router } from 'express';
import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import pool from '../../core/db';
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
import { signResetToken, verifyResetTokenPayload } from './shared';

export function register(router: Router) {
  router.post('/forgot-password', async (req, res) => {
    if (!isEmailConfigured()) {
      return res.status(503).json({
        error: 'Password reset by email is not available yet. Please contact support.',
      });
    }
    const rawEmail = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    if (!rawEmail) {
      return res.status(400).json({ error: 'Email is required.' });
    }
    try {
      const [rows]: any = await pool.query(
        `SELECT id, name, email, password_hash, status
         FROM users
        WHERE email = ? AND role = 'user'
        LIMIT 1`,
        [rawEmail]
      );
      const user = rows[0];
      if (user && user.status === 'active' && user.password_hash) {
        const token = signResetToken(
          Number(user.id),
          user.email,
          String(user.password_hash).slice(0, 16),
          Date.now() + 60 * 60 * 1000
        );
        const resetUrl = `${publicAppOrigin()}/reset-password?token=${encodeURIComponent(token)}`;
        await sendPasswordResetEmail({ to: user.email, name: user.name || 'there', resetUrl });
      }
    } catch (err) {
      console.error('[auth/forgot-password] error:', err);
    }
    // Always return a generic success message to prevent email enumeration.
    return res.json({
      success: true,
      message: 'If an account matches that email, a password reset link has been sent.',
    });
  });

  router.post('/reset-password', async (req, res) => {
    if (!isEmailConfigured()) {
      return res.status(503).json({
        error: 'Password reset by email is not available yet. Please contact support.',
      });
    }
    const token = typeof req.body?.token === 'string' ? req.body.token.trim() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (!token || password.length < 8) {
      return res.status(400).json({ error: 'A valid reset token and a password of at least 8 characters are required.' });
    }
    const decoded = verifyResetTokenPayload(token);
    if (!decoded) {
      return res.status(400).json({ error: 'This reset link is invalid or has expired.' });
    }
    const [rows]: any = await pool.query(
      `SELECT id, email, password_hash, status
       FROM users
      WHERE id = ? AND email = ? AND role = 'user'
      LIMIT 1`,
      [decoded.uid, decoded.email]
    );
    const user = rows[0];
    if (!user || user.status !== 'active' || !user.password_hash) {
      return res.status(400).json({ error: 'This reset link is invalid or has expired.' });
    }
    const expected = signResetToken(
      Number(user.id),
      user.email,
      String(user.password_hash).slice(0, 16),
      decoded.exp
    ).split('.')[1];
    const a = Buffer.from(decoded.sig);
    const b = Buffer.from(expected);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      return res.status(400).json({ error: 'This reset link is invalid or has expired.' });
    }
    const nextHash = await bcrypt.hash(password, 10);
    await pool.query(
      'UPDATE users SET password_hash = ?, session_version = session_version + 1 WHERE id = ?',
      [nextHash, user.id]
    );
    return res.json({ success: true, message: 'Password updated. You can now sign in.' });
  });

  router.post('/change-password', async (req, res) => {
    try {
      const session = await getSession(req);
      if (!session) {
        return res.status(401).json({ error: 'Authentication required.' });
      }
      if (!['user', 'admin', 'super_admin'].includes(session.role)) {
        return res.status(403).json({ error: 'Password changes are not available for this account.' });
      }

      const body = req.body;
      const { currentPassword, newPassword } = body;
      // Always bind to the authenticated session — ignore any client-supplied userId.
      const userId = session.id;

      if (!currentPassword || !newPassword) {
        return res
          .status(400)
          .json({ error: 'Current password and new password are required.' });
      }

      if (newPassword.length < 8) {
        return res.status(400).json({ error: 'New password must be at least 8 characters.' });
      }

      // Get user's current password hash
      const [users] = await pool.query(
        'SELECT password_hash FROM users WHERE id = ?',
        [userId]
      );

      const userArray = users as any[];
      if (!userArray || userArray.length === 0) {
        return res.status(404).json({ error: 'User not found.' });
      }

      const user = userArray[0];

      // Verify current password
      const isValidPassword = await bcrypt.compare(currentPassword, user.password_hash);
      if (!isValidPassword) {
        return res.status(401).json({ error: 'Current password is incorrect.' });
      }

      // Hash new password
      const newPasswordHash = await bcrypt.hash(newPassword, 10);

      // Update password
      await pool.query(
        'UPDATE users SET password_hash = ?, session_version = session_version + 1 WHERE id = ?',
        [newPasswordHash, userId]
      );

      clearSessionCookie(res, session.role);
      return res.json({
        message: 'Password changed successfully.'
      });
    } catch (error) {
      console.error('Change password error:', error);
      return res.status(500).json({ error: 'Unable to change password.' });
    }
  });
}
