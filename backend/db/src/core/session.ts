import type { NextFunction, Request, Response } from 'express';
import pool, { type Queryable } from './db';
import { env, isOriginAllowed, isProduction, requireSecret } from './config';

// Signed session tokens (HMAC-SHA256 via Web Crypto), the httpOnly cookies that
// carry them, and the middleware that gates every /api route.

const encoder = new TextEncoder();

export const SESSION_COOKIE_NAME = 'admin_session';
export const SESSION_MAX_AGE_SECONDS = 60 * 60 * 8; // 8 hours

// Roles permitted to access the admin panel/API. `super_admin` is the top tier.
export const ADMIN_ROLES = ['super_admin', 'admin'] as const;

export function hasAdminAccess(role: string | undefined | null): boolean {
  return !!role && (ADMIN_ROLES as readonly string[]).includes(role);
}

// Seats on a vendor (partner company) Partner OS account. `vendor_owner` sees
// everything including money; `vendor_manager` is the same minus money screens;
// `vendor_field` is a worker's own mobile-first view of their jobs.
export const VENDOR_ROLES = ['vendor_owner', 'vendor_manager', 'vendor_field'] as const;

export function isVendorRole(role: string | undefined | null): boolean {
  return !!role && (VENDOR_ROLES as readonly string[]).includes(role);
}

export function canSeeVendorMoney(role: string | undefined | null): boolean {
  return role === 'vendor_owner';
}

// Desk seats (owner/manager) manage the team roster; a field seat is a worker
// viewing their own jobs and has no reason to add/edit teammates.
export function canManageVendorTeam(role: string | undefined | null): boolean {
  return role === 'vendor_owner' || role === 'vendor_manager';
}

export interface SessionPayload {
  id: number;
  email: string;
  role: string;
  exp: number; // unix seconds
  // Incremented in the account table to invalidate every previously issued token.
  sv: number;
  // Present only for vendor sessions (vendor_owner/vendor_manager/vendor_field).
  vendorId?: number;
  // Present only for vendor_field sessions, linking the seat to its worker row.
  providerId?: number;
  name?: string;
}

// The HMAC key is derived once per secret; re-importing it on every request was
// pure overhead on the hottest path in the API.
let cachedKey: { secret: string; key: Promise<CryptoKey> } | undefined;

function getKey(): Promise<CryptoKey> {
  const secret = requireSecret('SESSION_SECRET');
  if (cachedKey?.secret === secret) return cachedKey.key;
  const key = crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify']
  );
  cachedKey = { secret, key };
  return key;
}

function base64UrlEncode(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlDecode(str: string): Uint8Array {
  let normalized = str.replace(/-/g, '+').replace(/_/g, '/');
  while (normalized.length % 4) normalized += '=';
  const binary = atob(normalized);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export async function createSessionToken(
  user: {
    id: number;
    email: string;
    role: string;
    sessionVersion?: number;
    vendorId?: number;
    providerId?: number;
    name?: string;
  },
  maxAgeSeconds: number = SESSION_MAX_AGE_SECONDS
): Promise<string> {
  const payload: SessionPayload = {
    id: user.id,
    email: user.email,
    role: user.role,
    exp: Math.floor(Date.now() / 1000) + maxAgeSeconds,
    sv: user.sessionVersion ?? 1,
    ...(user.vendorId !== undefined ? { vendorId: user.vendorId } : {}),
    ...(user.providerId !== undefined ? { providerId: user.providerId } : {}),
    ...(user.name !== undefined ? { name: user.name } : {}),
  };
  const payloadB64 = base64UrlEncode(encoder.encode(JSON.stringify(payload)));
  const signature = await crypto.subtle.sign('HMAC', await getKey(), encoder.encode(payloadB64));
  return `${payloadB64}.${base64UrlEncode(new Uint8Array(signature))}`;
}

export async function verifySessionToken(
  token: string | undefined | null
): Promise<SessionPayload | null> {
  if (!token) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payloadB64, signatureB64] = parts;

  try {
    const valid = await crypto.subtle.verify(
      'HMAC',
      await getKey(),
      base64UrlDecode(signatureB64) as unknown as BufferSource,
      encoder.encode(payloadB64)
    );
    if (!valid) return null;

    const payload = JSON.parse(
      new TextDecoder().decode(base64UrlDecode(payloadB64))
    ) as SessionPayload;
    if (!payload.exp || payload.exp < Math.floor(Date.now() / 1000)) return null;
    return payload;
  } catch {
    return null;
  }
}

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
    if (session.role === 'vendor_field' && !['active', 'busy'].includes(account.provider_status)) {
      return null;
    }
  }
  return session;
}

export async function getSession(req: Request): Promise<SessionPayload | null> {
  return validateSessionVersion(await verifySessionToken(getSessionToken(req)));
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

function cookieOptions(maxAgeSeconds: number) {
  const sameSite = (env('SESSION_COOKIE_SAME_SITE', 'lax').toLowerCase() || 'lax') as
    | 'lax'
    | 'strict'
    | 'none';
  return {
    httpOnly: true,
    sameSite,
    secure: sameSite === 'none' || isProduction() || env('SESSION_COOKIE_SECURE') === 'true',
    path: '/',
    maxAge: maxAgeSeconds * 1000,
  };
}

export function setSessionCookie(res: Response, token: string, role?: string): void {
  res.cookie(cookieNameForRole(role), token, cookieOptions(SESSION_MAX_AGE_SECONDS));
}

export function clearSessionCookie(res: Response, role?: string): void {
  res.cookie(cookieNameForRole(role), '', cookieOptions(0));
}

// Re-issue the cookie with a fresh expiry so actively browsing admins are not
// silently logged out mid-session (sliding session).
export async function refreshSessionCookie(res: Response, session: SessionPayload): Promise<void> {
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
// session. Everything else under /api is admin-only. Paths are relative to the
// /api mount point (i.e. what `req.path` is inside the API router).
function isPublicApi(pathname: string, method: string): boolean {
  // Auth flows validate credentials themselves.
  if (pathname.startsWith('/auth/')) return true;

  // Provider APIs are gated by the route handlers themselves (provider or admin).
  if (pathname.startsWith('/provider/')) return true;
  // Vendor Partner OS APIs are gated by the route handlers themselves (vendor roles).
  if (pathname.startsWith('/vendor/')) return true;
  // Providers can send and read messages for their assigned bookings; the route
  // verifies provider_id before allowing access.
  if (pathname.startsWith('/messages/')) return true;
  // Customers can list their conversations and get unread count for notifications.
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
    // Advisory geography hint for the storefront notice; never gates anything.
    if (pathname === '/geo') return true;
    // Occasion bundles are catalogue content the storefront renders anonymously.
    if (/^\/bundles(\/[^/]+)?$/.test(pathname)) return true;
    // Approved vendor pricing shown on the storefront, booked directly with
    // that vendor rather than through the marketplace's matching engine.
    if (/^\/vendor-services\/live$/.test(pathname)) return true;
  }

  // Pre-launch landing page joins the waitlist anonymously (reading the list
  // stays admin-only).
  if (method === 'POST' && pathname === '/waitlist') return true;

  // Bundle page prices its running total without a session; the response is a
  // preview computed by `priceOrder()` and never trusted back from the client.
  if (method === 'POST' && /^\/bundles\/[^/]+\/price$/.test(pathname)) return true;

  // Airwallex server-to-server webhook authenticates via HMAC signature.
  if (method === 'POST' && pathname === '/payments/webhook') return true;

  return false;
}

// Gate mounted in front of the API router: public allowlist, then a valid
// session, then an admin role.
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
    if (req.method === 'PATCH' && /^\/bookings\/[^/]+\/occurrences\/[^/]+$/.test(pathname)) {
      return next();
    }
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




