// partners routes for the auth router.
import { Router } from 'express';
import bcrypt from 'bcryptjs';
import pool from '../../core/db';
import { createSessionToken } from '../../core/session';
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
  // Dedicated login for service providers. Credentials live in the
  // `service_providers` table (separate from admin/customer `users`), and the
  // issued session token carries role='provider' so the provider portal and
  // /api/provider/* routes can be gated independently of the admin panel.
  router.post('/provider-login', async (req, res) => {
    try {
      const body = req.body || {};
      const { email, password } = body;

      if (typeof email !== 'string' || typeof password !== 'string' || !email.trim() || !password) {
        return res.status(400).json({ error: 'Email and password are required.' });
      }

      const normalizedEmail = email.trim().toLowerCase();

      const [rows] = await pool.query(
        'SELECT id, name, email, password_hash, status, session_version FROM service_providers WHERE email = ?',
        [normalizedEmail]
      );

      const providers = rows as any[];
      const provider = providers?.[0];

      if (!provider || !provider.password_hash || (provider.status !== 'active' && provider.status !== 'busy')) {
        await bcrypt.compare(password, DUMMY_PASSWORD_HASH);
        return res.status(401).json({ error: 'Invalid email or password.' });
      }

      const isValidPassword = await bcrypt.compare(password, provider.password_hash);
      if (!isValidPassword) {
        return res.status(401).json({ error: 'Invalid email or password.' });
      }

      const token = await createSessionToken({
        id: provider.id,
        email: provider.email,
        role: 'provider',
        name: provider.name,
        sessionVersion: Number(provider.session_version),
      });

      setSessionCookie(res, token, 'provider');

      return res.json({
        id: provider.id,
        name: provider.name,
        email: provider.email,
        role: 'provider',
      });
    } catch (error) {
      console.error('Provider login error:', error);
      return res.status(500).json({ error: 'Unable to sign in.' });
    }
  });

  // Dedicated login for vendor Partner OS seats. Credentials live in
  // `vendor_users` (separate from admin/customer `users` and `service_providers`).
  // The issued session carries role='vendor_owner'|'vendor_manager'|'vendor_field'
  // plus vendorId (and providerId for field seats) so /api/vendor/* routes can
  // scope every query to the vendor's own data.
  router.post('/vendor-login', async (req, res) => {
    try {
      const body = req.body || {};
      const { email, password } = body;

      if (typeof email !== 'string' || typeof password !== 'string' || !email.trim() || !password) {
        return res.status(400).json({ error: 'Email and password are required.' });
      }

      const normalizedEmail = email.trim().toLowerCase();

      const [rows] = await pool.query(
        `SELECT vu.id, vu.vendor_id, vu.provider_id, vu.name, vu.email, vu.password_hash,
              vu.session_version,
              vu.role, vu.status, v.name AS vendor_name, v.categories AS vendor_categories,
              v.status AS vendor_status
         FROM vendor_users vu
         JOIN vendors v ON v.id = vu.vendor_id
        WHERE vu.email = ?`,
        [normalizedEmail]
      );

      const seats = rows as any[];
      const seat = seats?.[0];

      if (!seat || seat.status !== 'active' || seat.vendor_status !== 'active' || !seat.password_hash) {
        await bcrypt.compare(password, DUMMY_PASSWORD_HASH);
        return res.status(401).json({ error: 'Invalid email or password.' });
      }

      const isValidPassword = await bcrypt.compare(password, seat.password_hash);
      if (!isValidPassword) {
        return res.status(401).json({ error: 'Invalid email or password.' });
      }

      const role = `vendor_${seat.role}` as const;

      const token = await createSessionToken({
        id: seat.id,
        email: seat.email,
        role,
        sessionVersion: Number(seat.session_version),
        vendorId: seat.vendor_id,
        providerId: seat.provider_id ?? undefined,
        name: seat.name,
      });

      setSessionCookie(res, token, role);

      return res.json({
        id: seat.id,
        name: seat.name,
        email: seat.email,
        role,
        vendorId: seat.vendor_id,
        vendorName: seat.vendor_name,
        vendorCategories: seat.vendor_categories,
      });
    } catch (error) {
      console.error('Vendor login error:', error);
      return res.status(500).json({ error: 'Unable to sign in.' });
    }
  });

  // Self-service signup for vendor Partner OS owners.
  router.post('/vendor-signup', async (req, res) => {
    try {
      const body = req.body || {};
      const { name, companyName, email, mobile, city, password } = body;

      if (
        typeof name !== 'string' || !name.trim() ||
        typeof companyName !== 'string' || !companyName.trim() ||
        typeof email !== 'string' || !email.trim() ||
        typeof password !== 'string' || !password
      ) {
        return res.status(400).json({ error: 'Company name, owner name, email, and password are required.' });
      }

      if (password.length < 8) {
        return res.status(400).json({ error: 'Password must be at least 8 characters.' });
      }

      const normalizedEmail = email.trim().toLowerCase();
      const cleanName = name.trim();
      const cleanCompany = companyName.trim();
      const cleanMobile = typeof mobile === 'string' && mobile.trim() ? mobile.trim().slice(0, 20) : null;
      const cleanCity = typeof city === 'string' && city.trim() ? city.trim().slice(0, 100) : 'Singapore';

      const [existing] = await pool.query('SELECT id FROM vendor_users WHERE email = ?', [normalizedEmail]);
      if (Array.isArray(existing) && existing.length > 0) {
        return res.status(409).json({ error: 'Unable to create account. Please check your details or sign in.' });
      }

      const passwordHash = await bcrypt.hash(password, 10);
      const conn = await pool.getConnection();
      let vendorId: number;
      let seatId: number;
      try {
        await conn.beginTransaction();
        const [venRes] = await conn.query(
          `INSERT INTO vendors (name, contact_email, mobile, city, categories, status, onboarding_status)
         VALUES (?, ?, ?, ?, '[]', 'active', 'not_started')`,
          [cleanCompany, normalizedEmail, cleanMobile, cleanCity]
        );
        vendorId = (venRes as any).insertId;

        const [seatRes] = await conn.query(
          `INSERT INTO vendor_users (vendor_id, name, email, password_hash, role, status)
         VALUES (?, ?, ?, ?, 'owner', 'active')`,
          [vendorId, cleanName, normalizedEmail, passwordHash]
        );
        seatId = (seatRes as any).insertId;
        await conn.commit();
      } catch (txErr) {
        await conn.rollback();
        throw txErr;
      } finally {
        conn.release();
      }

      const role = 'vendor_owner' as const;
      const token = await createSessionToken({
        id: seatId,
        email: normalizedEmail,
        role,
        sessionVersion: 1,
        vendorId,
        name: cleanName,
      });
      setSessionCookie(res, token, role);

      return res.status(201).json({
        id: seatId,
        name: cleanName,
        email: normalizedEmail,
        role,
        vendorId,
        vendorName: cleanCompany,
        vendorCategories: [],
      });
    } catch (error) {
      console.error('Vendor signup error:', error);
      return res.status(500).json({ error: 'Unable to create vendor account.' });
    }
  });

  // Self-service signup for independent service providers.
  router.post('/provider-signup', async (req, res) => {
    try {
      const body = req.body || {};
      const { name, email, mobile, city, password } = body;

      if (
        typeof name !== 'string' || !name.trim() ||
        typeof email !== 'string' || !email.trim() ||
        typeof mobile !== 'string' || !mobile.trim() ||
        typeof password !== 'string' || !password
      ) {
        return res.status(400).json({ error: 'Full name, email, mobile number, and password are required.' });
      }

      if (password.length < 8) {
        return res.status(400).json({ error: 'Password must be at least 8 characters.' });
      }

      const normalizedEmail = email.trim().toLowerCase();
      const cleanName = name.trim();
      const cleanMobile = mobile.trim().slice(0, 20);
      const cleanCity = typeof city === 'string' && city.trim() ? city.trim().slice(0, 100) : 'Singapore';

      const [existing] = await pool.query('SELECT id FROM service_providers WHERE email = ?', [normalizedEmail]);
      if (Array.isArray(existing) && existing.length > 0) {
        return res.status(409).json({ error: 'Unable to create account. Please check your details or sign in.' });
      }

      const passwordHash = await bcrypt.hash(password, 10);
      const [result] = await pool.query(
        `INSERT INTO service_providers (name, email, password_hash, mobile, services, city, status, pay_mode, pay_rate, is_team_lead)
       VALUES (?, ?, ?, ?, '[]', ?, 'inactive', 'hour', 0.00, 0)`,
        [cleanName, normalizedEmail, passwordHash, cleanMobile, cleanCity]
      );
      const providerId = (result as any).insertId;

      return res.status(201).json({
        id: providerId,
        name: cleanName,
        email: normalizedEmail,
        role: 'provider',
        pendingApproval: true,
        message: 'Your Kynd Professional application has been received and is pending verification.',
      });
    } catch (error) {
      console.error('Provider signup error:', error);
      return res.status(500).json({ error: 'Unable to create provider account.' });
    }
  });
}
