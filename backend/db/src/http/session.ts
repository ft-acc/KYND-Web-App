import type { NextFunction, Request, Response } from 'express';
import {
  SESSION_COOKIE_NAME,
  SESSION_MAX_AGE_SECONDS,
  createSessionToken,
  hasAdminAccess,
  verifySessionToken,
  type SessionPayload,
} from '../lib/auth';
import pool from '../lib/mysql';
import { isOriginAllowed } from './cors';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      session?: SessionPayload | null;
    }
  }
}

export const CUSTOMER_SESSION_COOKIE_NAME = `${SESSION_COOKIE_NAME}_customer`;
export const PROVIDER_SESSION_COOKIE_NAME = `${SESSION_COOKIE_NAME}_provider`;
export const VENDOR_SESSION_COOKIE_NAME = `${SESSION_COOKIE_NAME}_vendor`;

const CUSTOMER_SESSION_PATHS = [
  /^\/bookings(?:\/|$)/,
  /^\/payments(?:\/|$)/,
  /^\/profile$/,
  /^\/reviews$/,
  /^\/vendor-services\/[^/]+\/book$/,
  /^\/auth\/(?:referral-code|validate-referral|change-password)$/,
];

function apiPath(req: Request): string {
  const pathname = (req.originalUrl || req.path).split('?')[0];
  return pathname.replace(/^\/api(?=\/|$)/, '') || '/';
}

function expectedSessionRole(req: Request): string | undefined {
  const requestedRole = req.get('X-Helpr-Expected-Role');
  if (requestedRole) return requestedRole;

  const pathname = apiPath(req);
  if (pathname.startsWith('/provider/')) return 'provider';
  if (pathname.startsWith('/vendor/')) return 'vendor';
  if (CUSTOMER_SESSION_PATHS.some((pattern) => pattern.test(pathname))) return 'user';
  return undefined;
}

function cookieNameForRole(role?: string): string {
  if (role === 'user') return CUSTOMER_SESSION_COOKIE_NAME;
  if (role === 'provider') return PROVIDER_SESSION_COOKIE_NAME;
  if (role === 'vendor' || role?.startsWith('vendor_')) return VENDOR_SESSION_COOKIE_NAME;
  return SESSION_COOKIE_NAME;
}

// Select the app-specific httpOnly cookie when a route's role is known. Keep
// falling back to the legacy cookie so existing sessions survive deployment.
export function getSessionToken(req: Request): string | undefined {
  const cookieToken = req.cookies?.[cookieNameForRole(expectedSessionRole(req))]
    || req.cookies?.[SESSION_COOKIE_NAME];
  if (cookieToken) return cookieToken;
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.toLowerCase().startsWith('bearer ')) {
    return authHeader.slice(7).trim();
  }
  return undefined;
}

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export function hasValidCsrfOrigin(req: Pick<Request, 'method' | 'headers' | 'cookies'>): boolean {
  const hasCookieSession = Boolean(
    req.cookies?.[SESSION_COOKIE_NAME]
      || req.cookies?.[CUSTOMER_SESSION_COOKIE_NAME]
      || req.cookies?.[PROVIDER_SESSION_COOKIE_NAME]
      || req.cookies?.[VENDOR_SESSION_COOKIE_NAME]
  );
  if (SAFE_METHODS.has(req.method.toUpperCase()) || !hasCookieSession) return true;

  const origin = req.headers.origin;
  return typeof origin === 'string' && isOriginAllowed(origin);
}

type Queryable = Pick<typeof pool, 'query'>;

export async function validateSessionVersion(
  session: SessionPayload | null,
  db: Queryable = pool
): Promise<SessionPayload | null> {
  if (!session || !Number.isInteger(session.sv) || session.sv < 1) return null;

  let sql: string;
  let params: any[];
  let allowedStatuses: string[];
  if (session.role === 'provider') {
    sql = 'SELECT session_version, status FROM service_providers WHERE id = ?';
    params = [session.id];
    allowedStatuses = ['active', 'busy'];
  } else if (session.role.startsWith('vendor_')) {
    sql = `SELECT vu.session_version, vu.status, v.status AS vendor_status,
                  sp.status AS provider_status
             FROM vendor_users vu
             JOIN vendors v ON v.id = vu.vendor_id
             LEFT JOIN service_providers sp ON sp.id = vu.provider_id
            WHERE vu.id = ? AND vu.vendor_id = ?`;
    params = [session.id, session.vendorId];
    allowedStatuses = ['active'];
  } else {
    sql = 'SELECT session_version, status FROM users WHERE id = ? AND role = ?';
    params = [session.id, session.role];
    allowedStatuses = ['active'];
  }

  const [rows] = await db.query(sql, params);
  const account = (rows as any[])?.[0];
  if (!account || Number(account.session_version) !== session.sv) return null;
  if (!allowedStatuses.includes(String(account.status))) return null;
  if (session.role.startsWith('vendor_')) {
    if (account.vendor_status !== 'active') return null;
    if (session.role === 'vendor_field' && !['active', 'busy'].includes(account.provider_status)) return null;
  }
  return session;
}

export async function getSession(req: Request): Promise<SessionPayload | null> {
  const signed = await verifySessionToken(getSessionToken(req));
  return validateSessionVersion(signed);
}

export async function requireCustomerSession(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  const session = req.session || await getSession(req);
  if (!session) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  if (session.role !== 'user') {
    res.status(403).json({ error: 'Customer access required.' });
    return;
  }
  req.session = session;
  next();
}

export async function requireCustomerOrAdminSession(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  const session = req.session || await getSession(req);
  if (!session) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  if (session.role !== 'user' && !hasAdminAccess(session.role)) {
    res.status(403).json({ error: 'Customer or admin access required.' });
    return;
  }
  req.session = session;
  next();
}

export function setSessionCookie(res: Response, token: string, role?: string): void {
  const sameSite = process.env.SESSION_COOKIE_SAME_SITE?.toLowerCase() || 'lax';
  const secure = process.env.NODE_ENV === 'production' || process.env.SESSION_COOKIE_SECURE === 'true';
  res.cookie(cookieNameForRole(role), token, {
    httpOnly: true,
    sameSite: sameSite as 'lax' | 'strict' | 'none',
    secure: sameSite === 'none' || secure,
    path: '/',
    maxAge: SESSION_MAX_AGE_SECONDS * 1000,
  });
}

export function clearSessionCookie(res: Response, role?: string): void {
  const sameSite = process.env.SESSION_COOKIE_SAME_SITE?.toLowerCase() || 'lax';
  res.cookie(cookieNameForRole(role), '', {
    httpOnly: true,
    sameSite: sameSite as 'lax' | 'strict' | 'none',
    secure: sameSite === 'none' || process.env.NODE_ENV === 'production' || process.env.SESSION_COOKIE_SECURE === 'true',
    path: '/',
    maxAge: 0,
  });
}

// Re-issue the cookie with a fresh expiry so actively browsing admins are not
// silently logged out mid-session (sliding session).
export async function refreshSessionCookie(
  res: Response,
  session: SessionPayload
): Promise<void> {
  const token = await createSessionToken({
    id: session.id,
    email: session.email,
    role: session.role,
    sessionVersion: session.sv,
    vendorId: session.vendorId,
    providerId: session.providerId,
    name: session.name,
  });
  setSessionCookie(res, token, session.role);
}

// Endpoints the public customer storefront legitimately needs without an admin
// session. Everything else under /api is admin-only. Paths here are relative to
// the /api mount point (i.e. what `req.path` is inside the API router).
function isPublicApi(pathname: string, method: string): boolean {
  // Auth flows validate credentials themselves.
  if (pathname.startsWith('/auth/')) return true;

  // Provider APIs are gated by the route handlers themselves (provider or admin).
  if (pathname.startsWith('/provider/')) return true;
  // Vendor Partner OS APIs are gated by the route handlers themselves (vendor roles).
  if (pathname.startsWith('/vendor/')) return true;
  // Providers can send and read messages for their assigned bookings; the route verifies
  // provider_id before allowing access.
  if (pathname.startsWith('/messages/')) return true;
  // Customers can list their conversations and get unread count for notifications
  if (pathname === '/messages' || pathname === '/messages/unread-count') return true;

  // Machine-to-machine endpoints for the cron dispatcher. There is no session to
  // verify; the handlers check INTERNAL_API_TOKEN themselves.
  if (pathname.startsWith('/internal/')) return true;

  if (method === 'GET') {
    if (/^\/services(\/[^/]+)?$/.test(pathname)) return true;
    if (/^\/cities(\/.+)?$/.test(pathname)) return true;
    if (/^\/city-services(\/.+)?$/.test(pathname)) return true;
    if (/^\/city-areas$/.test(pathname)) return true;
    if (/^\/service-categories(\/[^/]+)?$/.test(pathname)) return true;
    if (/^\/service-subcategories(\/[^/]+)?$/.test(pathname)) return true;
    if (/^\/images$/.test(pathname)) return true;
    if (/^\/catalog\/categories(\/[^/]+)?$/.test(pathname)) return true;
    if (/^\/catalog\/subcategories(\/[^/]+)?$/.test(pathname)) return true;
    if (/^\/catalog\/services(\/[^/]+)?$/.test(pathname)) return true;
    if (/^\/catalog\/services\/[^/]+\/quote$/.test(pathname)) return true;
    if (/^\/catalog\/services\/[^/]+\/addons$/.test(pathname)) return true;
    if (/^\/availability(\/.+)?$/.test(pathname)) return true;
    if (/^\/pages(\/[^/]+)?$/.test(pathname)) return true;
    // Approved vendor pricing shown on the storefront, booked directly with
    // that vendor rather than through the marketplace's matching engine.
    if (/^\/vendor-services\/live$/.test(pathname)) return true;
  }

  // Pre-launch landing page joins the waitlist anonymously (reading the list
  // stays admin-only).
  if (method === 'POST' && pathname === '/waitlist') return true;

  // Airwallex server-to-server webhook authenticates via HMAC signature.
  if (method === 'POST' && pathname === '/payments/webhook') return true;

  return false;
}

// Gate mounted in front of the API router. Mirrors what Next.js middleware.ts
// used to do: public allowlist, then a valid session, then an admin role.
export async function apiAuthGate(req: Request, res: Response, next: NextFunction) {
  // Cookie-authenticated writes require a trusted browser Origin. Non-browser
  // clients must use the explicit Bearer authentication path instead.
  if (!hasValidCsrfOrigin(req)) {
    return res.status(403).json({ error: 'Untrusted or missing request origin.' });
  }

  const pathname = req.path.toLowerCase().replace(/\/+$/, '') || '/';
  if (isPublicApi(pathname, req.method)) return next();

  const session = await getSession(req);
  if (!session) {
    return res.status(401).json({ error: 'Authentication required.' });
  }

  req.session = session;

  if (!hasAdminAccess(session.role)) {
    if (session.role !== 'user') {
      return res.status(403).json({ error: 'Customer access required.' });
    }
    // Customers can read their own bookings; the route filters by user_id.
    if (pathname === '/bookings' && req.method === 'GET') return next();
    // Customers can place new bookings for themselves.
    if (pathname === '/bookings' && req.method === 'POST') return next();
    // Customers can cancel/reschedule their own booking; the route verifies
    // ownership against session.id before touching the row.
    if (req.method === 'PATCH' && /^\/bookings\/[^/]+$/.test(pathname)) return next();
    // Customers can move/skip a single visit of their own recurring booking;
    // the route verifies ownership before touching the occurrence.
    if (req.method === 'PATCH' && /^\/bookings\/[^/]+\/occurrences\/[^/]+$/.test(pathname)) return next();
    // Checkout: create/verify payment intents (handlers also check session).
    if (pathname === '/payments/quote' && req.method === 'POST') return next();
    if (pathname === '/payments/create-intent' && req.method === 'POST') return next();
    if (req.method === 'GET' && /^\/payments\/[^/]+$/.test(pathname)) return next();
    // Customers submit reviews for their own bookings.
    if (pathname === '/reviews' && req.method === 'POST') return next();
    // Customers book a vendor's approved listing directly; the route itself
    // validates the listing is live and the vendor active.
    if (req.method === 'POST' && /^\/vendor-services\/[^/]+\/book$/.test(pathname)) return next();
    // Customers read and edit their own saved booking defaults; the route scopes
    // every query to session.id.
    if (pathname === '/profile' && (req.method === 'GET' || req.method === 'PUT')) return next();
    return res.status(403).json({ error: 'Admin access required.' });
  }

  // Keep the session alive while the admin is actively working.
  await refreshSessionCookie(res, session);
  return next();
}
