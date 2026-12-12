import cors from 'cors';

// Single home for runtime configuration. Every read is lazy because
// bootstrap.ts loads .env *after* the module graph is evaluated, so capturing
// process.env at import time would pin stale values and break tests that flip
// NODE_ENV between cases.
const PLACEHOLDER_SECRET = /^(change[_ -]?me|changeme|password|secret|root123)/i;
const PLACEHOLDER_INTEGRATION = /^(your_|change[_ -]?me|changeme|password)/i;

export const isProduction = (): boolean => process.env.NODE_ENV === 'production';

export function env(name: string, fallback = ''): string {
  return process.env[name]?.trim() || fallback;
}

export function envInt(name: string, fallback: number, min: number, max: number): number {
  const raw = env(name);
  if (!raw) return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new Error(`${name} must be an integer between ${min} and ${max}.`);
  }
  return value;
}

export function requireSecret(name: string): string {
  const value = env(name);
  if (value.length < 16 || PLACEHOLDER_SECRET.test(value)) {
    throw new Error(
      `${name} must be set to a non-placeholder value of at least 16 characters in production.`
    );
  }
  return value;
}

function requireIntegrationValue(name: string): void {
  const value = env(name);
  if (!value || PLACEHOLDER_INTEGRATION.test(value)) {
    throw new Error(`${name} must be set to a non-placeholder value in production.`);
  }
}

function validateProductionOrigins(): void {
  const entries = splitList(env('ALLOWED_ORIGINS'));
  if (!entries.length) {
    throw new Error('ALLOWED_ORIGINS must contain at least one HTTPS origin in production.');
  }
  for (const origin of entries) {
    let parsed: URL;
    try {
      parsed = new URL(origin);
    } catch {
      throw new Error('ALLOWED_ORIGINS must contain only valid HTTPS origins in production.');
    }
    if (parsed.protocol !== 'https:' || parsed.origin !== origin) {
      throw new Error('ALLOWED_ORIGINS entries must be HTTPS origins without paths in production.');
    }
  }
}

/** Refuse to boot production with placeholder secrets or half-configured integrations. */
export function validateProductionConfig(): void {
  if (!isProduction()) return;
  requireSecret('SESSION_SECRET');
  validateProductionOrigins();

  if (env('ADMIN_SIGNUP_ENABLED') === 'true') {
    throw new Error(
      'Public admin signup is removed. Create administrators through the controlled bootstrap script.'
    );
  }

  // Demo intents can be fulfilled as real bookings, so production must use
  // Airwallex's live environment rather than merely having valid credentials.
  if (env('AIRWALLEX_ENV', 'prod').toLowerCase() !== 'prod') {
    throw new Error('AIRWALLEX_ENV must be prod in production.');
  }
  if (env('AIRWALLEX_CLIENT_ID') || env('AIRWALLEX_API_KEY')) {
    requireIntegrationValue('AIRWALLEX_CLIENT_ID');
    requireIntegrationValue('AIRWALLEX_API_KEY');
  } else {
    console.warn(
      '[boot] AIRWALLEX_CLIENT_ID / AIRWALLEX_API_KEY not set — card payments disabled (503) until configured.'
    );
  }

  const internalToken = env('INTERNAL_API_TOKEN');
  if (internalToken && (internalToken.length < 16 || PLACEHOLDER_SECRET.test(internalToken))) {
    throw new Error('INTERNAL_API_TOKEN must be at least 16 non-placeholder characters in production.');
  }
}

function splitList(raw: string): string[] {
  return raw
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

// Local dev origins. Vite hops ports when one is taken and IDE/browser previews
// proxy the app on a random port, so any loopback origin is accepted outside
// production (see isOriginAllowed).
const DEV_ORIGINS = [
  'http://localhost:5173',
  'http://127.0.0.1:5173',
  // Standalone admin console (separate Vite app / Node process).
  'http://localhost:5174',
  'http://127.0.0.1:5174',
  'http://localhost:5175',
  'http://127.0.0.1:5175',
  // Vendor Partner OS console.
  'http://localhost:5176',
  'http://127.0.0.1:5176',
  // Superadmin console.
  'http://localhost:5177',
  'http://127.0.0.1:5177',
];

const PROD_ORIGINS = [
  'https://kyndpro.com',
  'https://www.kyndpro.com',
  'https://partner.kyndpro.com',
  'https://agent.kyndpro.com',
];

const LOOPBACK_ORIGIN = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/;

let originCacheKey = '';
let originCache: string[] = [];

export function allowedOrigins(): string[] {
  const extra = env('ALLOWED_ORIGINS');
  const cacheKey = `${isProduction()}|${extra}`;
  if (cacheKey === originCacheKey) return originCache;
  const list = isProduction()
    ? [...PROD_ORIGINS, ...splitList(extra)]
    : [...DEV_ORIGINS, ...PROD_ORIGINS, ...splitList(extra)];
  originCacheKey = cacheKey;
  originCache = Array.from(new Set(list));
  return originCache;
}

export function isOriginAllowed(origin: string): boolean {
  if (allowedOrigins().includes(origin)) return true;
  return !isProduction() && LOOPBACK_ORIGIN.test(origin);
}

export const corsMiddleware = cors({
  origin(origin, callback) {
    // Same-origin / non-browser callers send no Origin header.
    if (!origin) return callback(null, true);
    callback(null, isOriginAllowed(origin));
  },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'X-Helpr-Expected-Role'],
});

// ---------------------------------------------------------------------------
// Flat, non-refundable booking fee.
//
// The amount is server-owned: the client never sends it. `BOOKING_FEE_SCOPE`
// decides where it applies — 'off' keeps it out of totals (the default until
// the checkout UI shows the line item), 'bundle' charges it once per bundle
// booking, 'all' charges it on every booking. Anything unrecognised falls back
// to 'off' so a typo can never start charging customers.
// ---------------------------------------------------------------------------
export type BookingFeeScope = 'off' | 'bundle' | 'all';

export function bookingFeeScope(): BookingFeeScope {
  const raw = env('BOOKING_FEE_SCOPE', 'off').toLowerCase();
  return raw === 'bundle' || raw === 'all' ? raw : 'off';
}

export function bookingFeeAmount(): number {
  const raw = env('BOOKING_FEE_SGD');
  if (!raw) return 100;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0 || value > 5000) return 100;
  return Math.round(value * 100) / 100;
}

/** Fee charged for this order, or 0 when the scope does not cover it. */
export function bookingFeeFor(bundle: boolean): number {
  const scope = bookingFeeScope();
  if (scope === 'off') return 0;
  if (scope === 'bundle' && !bundle) return 0;
  return bookingFeeAmount();
}

