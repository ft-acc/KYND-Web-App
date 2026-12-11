// profile routes for the auth router.
import { Router } from 'express';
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

export function register(router: Router) {
  router.put('/update-profile', requireCustomerSession, async (req, res) => {
    try {
      const session = await getSession(req);
      if (!session) {
        return res.status(401).json({ error: 'Authentication required.' });
      }

      const body = req.body;
      const { name, email } = body;
      // Always bind to the authenticated session — ignore any client-supplied userId.
      const userId = session.id;

      if (!name || !email) {
        return res.status(400).json({ error: 'Name and email are required.' });
      }

      const normalizedEmail = email.trim().toLowerCase();

      // Check if email is already taken by another user
      const [existingUsers] = await pool.query(
        'SELECT id FROM users WHERE email = ? AND id != ?',
        [normalizedEmail, userId]
      );

      const userArray = existingUsers as any[];
      if (userArray && userArray.length > 0) {
        return res.status(409).json({ error: 'Email is already taken by another user.' });
      }

      // Update user profile
      await pool.query(
        'UPDATE users SET name = ?, email = ? WHERE id = ?',
        [name.trim(), normalizedEmail, userId]
      );

      return res.json({
        message: 'Profile updated successfully.',
        name: name.trim(),
        email: normalizedEmail
      });
    } catch (error) {
      console.error('Update profile error:', error);
      return res.status(500).json({ error: 'Unable to update profile.' });
    }
  });
}
