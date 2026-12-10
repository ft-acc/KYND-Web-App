import { Router } from 'express';
import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import pool from '../lib/mysql';
import { createSessionToken, SESSION_COOKIE_NAME, verifySessionToken } from '../lib/auth';
import { ensureReferralCode, newReferralCode, validateReferralCode, countAvailableReferralCredits } from '../lib/referrals';
import {
  isEmailConfigured,
  publicAppOrigin,
  sendEmailVerificationEmail,
  sendPasswordResetEmail,
  sendWelcomeEmail,
} from '../lib/email';
import {
  clearSessionCookie, CUSTOMER_SESSION_COOKIE_NAME, getSession,
  PROVIDER_SESSION_COOKIE_NAME, requireCustomerSession, setSessionCookie,
  VENDOR_SESSION_COOKIE_NAME,
} from '../http/session';

const router = Router();

// Precomputed bcrypt hash (cost 10) used to equalize timing when an account
// does not exist or is inactive, preventing timing-based email enumeration.
const DUMMY_PASSWORD_HASH = '$2a$10$N9qo8uLOickgx2ZMRZoMyeIjZAgcfl7p92ldGxad68LJZdL17lhWy';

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

// --- Social OAuth (Google & Facebook) ---
type OAuthProvider = 'google' | 'facebook';
type OAuthRole = 'customer' | 'vendor' | 'provider';

function normalizeBasePath(raw?: unknown): string {
  if (typeof raw !== 'string' || !raw.startsWith('/') || raw.startsWith('//')) return '/';
  return raw.endsWith('/') ? raw : `${raw}/`;
}

function oauthCallbackUrl(req: any, provider: OAuthProvider, base: string): string {
  const proto = (req.get('x-forwarded-proto') || req.protocol || 'https').split(',')[0].trim();
  const host = (req.get('x-forwarded-host') || req.get('host') || 'kyndpro.com').split(',')[0].trim();
  const origin = process.env.PUBLIC_ORIGIN?.replace(/\/+$/, '') || `${proto}://${host}`;
  return `${origin}${base}api/auth/oauth/${provider}/callback`;
}

function oauthStateSecret(): string {
  const secret = process.env.SESSION_SECRET;
  if (!secret || secret.length < 16) {
    throw new Error('SESSION_SECRET environment variable is missing or too short (min 16 chars).');
  }
  return secret;
}

function signOAuthState(payload: { role: OAuthRole; base: string; exp: number }): string {
  const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.createHmac('sha256', oauthStateSecret()).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

function verifyOAuthState(raw?: string): { role: OAuthRole; base: string } | null {
  if (!raw || !raw.includes('.')) return null;
  const [encoded, sig] = raw.split('.');
  let secret: string;
  try {
    secret = oauthStateSecret();
  } catch {
    return null;
  }
  const expected = crypto.createHmac('sha256', secret).update(encoded).digest('base64url');
  if (sig.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) {
    return null;
  }
  try {
    const data = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
    if (!data || typeof data.exp !== 'number' || Date.now() > data.exp) return null;
    const role: OAuthRole = data.role === 'vendor' || data.role === 'provider' ? data.role : 'customer';
    return { role, base: normalizeBasePath(data.base) };
  } catch {
    return null;
  }
}

router.get('/oauth/:provider', (req, res) => {
  const provider = req.params.provider as OAuthProvider;
  const rawRole = String(req.query.role || 'customer');
  const role: OAuthRole = rawRole === 'vendor' || rawRole === 'provider' ? rawRole : 'customer';
  const base = normalizeBasePath(req.query.base);
  const roleParam = role === 'customer' ? '' : `role=${role}&`;

  if (provider !== 'google' && provider !== 'facebook') {
    return res.redirect(`${base}login?${roleParam}oauth_error=${encodeURIComponent('Unsupported sign-in provider.')}`);
  }

  const redirectUri = oauthCallbackUrl(req, provider, base);
  const state = signOAuthState({ role, base, exp: Date.now() + 10 * 60 * 1000 });

  if (provider === 'google') {
    const clientId = process.env.GOOGLE_CLIENT_ID;
    const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
    if (!clientId || !clientSecret) {
      return res.redirect(
        `${base}login?${roleParam}oauth_error=${encodeURIComponent('Google sign-in is not configured yet. Please use email and password or configure Google OAuth credentials.')}`
      );
    }
    const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
    url.searchParams.set('client_id', clientId);
    url.searchParams.set('redirect_uri', redirectUri);
    url.searchParams.set('response_type', 'code');
    url.searchParams.set('scope', 'openid email profile');
    url.searchParams.set('state', state);
    url.searchParams.set('prompt', 'select_account');
    return res.redirect(url.toString());
  }

  const appId = process.env.FACEBOOK_APP_ID;
  const appSecret = process.env.FACEBOOK_APP_SECRET;
  if (!appId || !appSecret) {
    return res.redirect(
      `${base}login?${roleParam}oauth_error=${encodeURIComponent('Facebook sign-in is not configured yet. Please use email and password or configure Facebook OAuth credentials.')}`
    );
  }
  const url = new URL('https://www.facebook.com/v19.0/dialog/oauth');
  url.searchParams.set('client_id', appId);
  url.searchParams.set('redirect_uri', redirectUri);
  url.searchParams.set('scope', 'email,public_profile');
  url.searchParams.set('state', state);
  return res.redirect(url.toString());
});

router.get('/oauth/:provider/callback', async (req, res) => {
  const provider = req.params.provider as OAuthProvider;
  const parsed = verifyOAuthState(typeof req.query.state === 'string' ? req.query.state : undefined);
  const base = parsed?.base || '/';
  const role: OAuthRole = parsed?.role || 'customer';
  const roleParam = role === 'customer' ? '' : `role=${role}&`;
  const fail = (msg: string) => res.redirect(`${base}login?${roleParam}oauth_error=${encodeURIComponent(msg)}`);

  if (!parsed || (provider !== 'google' && provider !== 'facebook')) {
    return fail('Invalid or expired sign-in session. Please try again.');
  }
  const code = typeof req.query.code === 'string' ? req.query.code : '';
  if (!code) {
    return fail('Sign-in was cancelled.');
  }

  try {
    const redirectUri = oauthCallbackUrl(req, provider, base);
    let email = '';
    let name = '';

    if (provider === 'google') {
      const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          code,
          client_id: process.env.GOOGLE_CLIENT_ID || '',
          client_secret: process.env.GOOGLE_CLIENT_SECRET || '',
          redirect_uri: redirectUri,
          grant_type: 'authorization_code',
        }),
      });
      const tokenData: any = await tokenRes.json().catch(() => ({}));
      if (!tokenRes.ok || !tokenData.access_token) {
        return fail('Unable to complete Google sign-in.');
      }
      const userRes = await fetch('https://www.googleapis.com/oauth2/v2/userinfo', {
        headers: { Authorization: `Bearer ${tokenData.access_token}` },
      });
      const profile: any = await userRes.json().catch(() => ({}));
      if (profile.verified_email !== true) {
        return fail('Unable to sign in with an unverified email address.');
      }
      email = String(profile.email || '').trim().toLowerCase();
      name = String(profile.name || email.split('@')[0] || 'User').trim();
    } else {
      const tokenUrl = new URL('https://graph.facebook.com/v19.0/oauth/access_token');
      tokenUrl.searchParams.set('client_id', process.env.FACEBOOK_APP_ID || '');
      tokenUrl.searchParams.set('client_secret', process.env.FACEBOOK_APP_SECRET || '');
      tokenUrl.searchParams.set('redirect_uri', redirectUri);
      tokenUrl.searchParams.set('code', code);
      const tokenRes = await fetch(tokenUrl.toString());
      const tokenData: any = await tokenRes.json().catch(() => ({}));
      if (!tokenRes.ok || !tokenData.access_token) {
        return fail('Unable to complete Facebook sign-in.');
      }
      const userRes = await fetch(
        `https://graph.facebook.com/me?fields=id,name,email&access_token=${encodeURIComponent(tokenData.access_token)}`
      );
      const profile: any = await userRes.json().catch(() => ({}));
      email = String(profile.email || '').trim().toLowerCase();
      name = String(profile.name || email.split('@')[0] || 'User').trim();
    }

    if (!email) {
      return fail('No email address was returned by the sign-in provider.');
    }

    const randomHash = await bcrypt.hash(crypto.randomBytes(32).toString('hex'), 10);

    if (role === 'customer') {
      const [rows] = await pool.query(
        'SELECT id, name, email, role, status, session_version FROM users WHERE email = ?',
        [email]
      );
      let user = (rows as any[])?.[0];
      if (!user) {
        const referralCode = newReferralCode();
        const [ins] = await pool.query(
          'INSERT INTO users (name, email, password_hash, role, status, referral_code) VALUES (?, ?, ?, ?, ?, ?)',
          [name, email, randomHash, 'user', 'active', referralCode]
        );
        user = { id: (ins as any).insertId, name, email, role: 'user', status: 'active', session_version: 1 };
      } else if (user.status !== 'active' || user.role !== 'user') {
        return fail('Unable to sign in with this account.');
      }
      const token = await createSessionToken({
        id: user.id,
        email: user.email,
        role: 'user',
        name: user.name,
        sessionVersion: Number(user.session_version),
      });
      setSessionCookie(res, token, 'user');
      return res.redirect(base);
    }

    if (role === 'vendor') {
      const [rows] = await pool.query(
        `SELECT vu.id, vu.vendor_id, vu.provider_id, vu.name, vu.email, vu.role, vu.status,
                vu.session_version, v.status AS vendor_status
           FROM vendor_users vu
           JOIN vendors v ON v.id = vu.vendor_id
          WHERE vu.email = ?`,
        [email]
      );
      let seat = (rows as any[])?.[0];
      if (!seat) {
        const conn = await pool.getConnection();
        try {
          await conn.beginTransaction();
          const [venRes] = await conn.query(
            `INSERT INTO vendors (name, contact_email, city, categories, status, onboarding_status)
             VALUES (?, ?, 'Singapore', '[]', 'active', 'not_started')`,
            [name, email]
          );
          const vendorId = (venRes as any).insertId;
          const [seatRes] = await conn.query(
            `INSERT INTO vendor_users (vendor_id, name, email, password_hash, role, status)
             VALUES (?, ?, ?, ?, 'owner', 'active')`,
            [vendorId, name, email, randomHash]
          );
          await conn.commit();
          seat = {
            id: (seatRes as any).insertId,
            vendor_id: vendorId,
            provider_id: null,
            name,
            email,
            role: 'owner',
            status: 'active',
            vendor_status: 'active',
            session_version: 1,
          };
        } catch (txErr) {
          await conn.rollback();
          throw txErr;
        } finally {
          conn.release();
        }
      } else if (seat.status !== 'active' || seat.vendor_status !== 'active') {
        return fail('Unable to sign in with this account.');
      }
      const vendorRole = `vendor_${seat.role}` as const;
      const token = await createSessionToken({
        id: seat.id,
        email: seat.email,
        role: vendorRole,
        sessionVersion: Number(seat.session_version),
        vendorId: seat.vendor_id,
        providerId: seat.provider_id ?? undefined,
        name: seat.name,
      });
      setSessionCookie(res, token, vendorRole);
      return res.redirect(`${base}vendor/`);
    }

    // Provider OAuth
    const [rows] = await pool.query(
      'SELECT id, name, email, status, session_version FROM service_providers WHERE email = ?',
      [email]
    );
    let prov = (rows as any[])?.[0];
    if (!prov) {
      await pool.query(
        `INSERT INTO service_providers (name, email, password_hash, mobile, services, city, status, pay_mode, pay_rate, is_team_lead)
         VALUES (?, ?, ?, '', '[]', 'Singapore', 'inactive', 'hour', 0.00, 0)`,
        [name, email, randomHash]
      );
      return fail('Your Kynd Professional application has been received and is pending verification.');
    } else if (prov.status !== 'active' && prov.status !== 'busy') {
      return fail('Unable to sign in with this account.');
    }
    const token = await createSessionToken({
      id: prov.id,
      email: prov.email,
      role: 'provider',
      name: prov.name,
      sessionVersion: Number(prov.session_version),
    });
    setSessionCookie(res, token, 'provider');
    return res.redirect(`${base}provider/`);
  } catch (error) {
    console.error('OAuth callback error:', error);
    return fail('Unable to complete social sign-in.');
  }
});

function signResetToken(userId: number, email: string, pwPrefix: string, expMs: number): string {
  const secret = process.env.SESSION_SECRET || '';
  const payload = Buffer.from(JSON.stringify({ uid: userId, email, exp: expMs }), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', `${secret}:reset:${pwPrefix}`)
    .update(payload)
    .digest('base64url');
  return `${payload}.${sig}`;
}

function verifyResetTokenPayload(token: string): { uid: number; email: string; exp: number; payload: string; sig: string } | null {
  const parts = String(token || '').split('.');
  if (parts.length !== 2) return null;
  try {
    const parsed = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'));
    if (!parsed || typeof parsed.uid !== 'number' || typeof parsed.email !== 'string' || typeof parsed.exp !== 'number') {
      return null;
    }
    if (Date.now() > parsed.exp) return null;
    return { uid: parsed.uid, email: parsed.email, exp: parsed.exp, payload: parts[0], sig: parts[1] };
  } catch {
    return null;
  }
}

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

export default router;
