// Helpers shared by the auth router parts. Split out of src/routes/auth.ts;
// every part registers its routes on the same Router instance so the mounted
// path and the route table are unchanged.
import crypto from 'crypto';
import bcrypt from 'bcryptjs';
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



// Precomputed bcrypt hash (cost 10) used to equalize timing when an account
// does not exist or is inactive, preventing timing-based email enumeration.
export const DUMMY_PASSWORD_HASH = '$2a$10$N9qo8uLOickgx2ZMRZoMyeIjZAgcfl7p92ldGxad68LJZdL17lhWy';



// --- Social OAuth (Google & Facebook) ---
export type OAuthProvider = 'google' | 'facebook';

export type OAuthRole = 'customer' | 'vendor' | 'provider';

export function normalizeBasePath(raw?: unknown): string {
  if (typeof raw !== 'string' || !raw.startsWith('/') || raw.startsWith('//')) return '/';
  return raw.endsWith('/') ? raw : `${raw}/`;
}

export function oauthCallbackUrl(req: any, provider: OAuthProvider, base: string): string {
  const proto = (req.get('x-forwarded-proto') || req.protocol || 'https').split(',')[0].trim();
  const host = (req.get('x-forwarded-host') || req.get('host') || 'kyndpro.com').split(',')[0].trim();
  const origin = process.env.PUBLIC_ORIGIN?.replace(/\/+$/, '') || `${proto}://${host}`;
  return `${origin}${base}api/auth/oauth/${provider}/callback`;
}

export function oauthStateSecret(): string {
  const secret = process.env.SESSION_SECRET;
  if (!secret || secret.length < 16) {
    throw new Error('SESSION_SECRET environment variable is missing or too short (min 16 chars).');
  }
  return secret;
}

export function signOAuthState(payload: { role: OAuthRole; base: string; exp: number }): string {
  const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.createHmac('sha256', oauthStateSecret()).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifyOAuthState(raw?: string): { role: OAuthRole; base: string } | null {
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

export function signResetToken(userId: number, email: string, pwPrefix: string, expMs: number): string {
  const secret = process.env.SESSION_SECRET || '';
  const payload = Buffer.from(JSON.stringify({ uid: userId, email, exp: expMs }), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', `${secret}:reset:${pwPrefix}`)
    .update(payload)
    .digest('base64url');
  return `${payload}.${sig}`;
}

export function verifyResetTokenPayload(token: string): { uid: number; email: string; exp: number; payload: string; sig: string } | null {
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
