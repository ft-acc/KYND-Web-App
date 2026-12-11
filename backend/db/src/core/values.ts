import { isOriginAllowed, isProduction } from './config';

// ── Singapore wall-clock time ───────────────────────────────────────────────
// MySQL DATETIME columns carry no timezone and this app treats every stored
// instant as Singapore local time. Converting in one place keeps writes from
// drifting by the local↔SGT offset depending on where the server runs.

export function sgtDateTime(value: string | Date | null | undefined): string | null {
  if (!value) return null;
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return null;
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Singapore',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).formatToParts(d);
  const get = (type: string) => parts.find((p) => p.type === type)?.value || '00';
  return `${get('year')}-${get('month')}-${get('day')} ${get('hour')}:${get('minute')}:${get('second')}`;
}

/** Parse a MySQL DATETIME stored as SGT back into a real instant. */
export function parseSgt(value: string | Date | null | undefined): Date | null {
  if (!value) return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  const d = /[Z+]|[+-]\d{2}:\d{2}$/.test(value)
    ? new Date(value)
    : new Date(value.replace(' ', 'T') + '+08:00');
  return Number.isNaN(d.getTime()) ? null : d;
}

// ── Phone numbers ───────────────────────────────────────────────────────────

const PHONE_FORMATTING = /[()\s.-]/g;
const ALLOWED_PHONE_CHARACTERS = /^[+0-9()\s.-]+$/;

/** Normalize an explicit international number or an 8-digit Singapore mobile to E.164. */
export function normalizePhoneToE164(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const input = value.trim();
  if (!input || !ALLOWED_PHONE_CHARACTERS.test(input)) return null;

  let compact = input.replace(PHONE_FORMATTING, '');
  if (compact.startsWith('00')) compact = `+${compact.slice(2)}`;
  if (!compact.startsWith('+')) {
    if (/^[89]\d{7}$/.test(compact)) compact = `+65${compact}`;
    else if (/^65[89]\d{7}$/.test(compact)) compact = `+${compact}`;
    else return null;
  }

  if (!/^\+[1-9]\d{1,14}$/.test(compact)) return null;
  if (compact.startsWith('+65') && !/^\+65[89]\d{7}$/.test(compact)) return null;
  return compact;
}

// ── Numbers, slugs and JSON columns ────────────────────────────────────────
// These four were copy-pasted into a dozen routers and libs; one definition
// keeps rounding and JSON decoding identical everywhere.

/** Round to cents. Money never leaves the API with float dust. */
export function roundMoney(n: number): number {
  return Math.round(n * 100) / 100;
}

/** Round to cents, coercing junk to 0 instead of NaN. */
export function money(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) ? roundMoney(n) : 0;
}

export function slugify(text: string): string {
  return String(text || '')
    .toLowerCase()
    .trim()
    .replace(/[^\w\s-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-');
}

/** Parse a JSON column, tolerating NULL and already-decoded values. */
export function safeJson<T = unknown>(value: unknown, fallback: T = null as unknown as T): T {
  if (value === null || value === undefined) return fallback;
  if (typeof value !== 'string') return value as T;
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

/**
 * MariaDB stores JSON as LONGTEXT, so mysql2 may hand back strings (sometimes
 * double-encoded). Unwrap up to two layers, leaving unparseable text alone.
 */
export function parseJsonColumn(value: unknown): unknown {
  let parsed = value;
  for (let i = 0; i < 2 && typeof parsed === 'string'; i++) {
    try {
      parsed = JSON.parse(parsed);
    } catch {
      break;
    }
  }
  return parsed;
}

/** 'HH:MM' → minutes past midnight, or null when the string is malformed. */
export function minutesFromTime(t: string): number | null {
  const [h, m] = String(t || '').split(':').map(Number);
  if (Number.isNaN(h) || Number.isNaN(m)) return null;
  return h * 60 + m;
}

// ── Booking status machine ──────────────────────────────────────────────────

const BOOKING_STATUSES = new Set(['upcoming', 'completed', 'cancelled']);
const BOOKING_TRANSITIONS: Record<string, Set<string>> = {
  upcoming: new Set(['completed', 'cancelled']),
  completed: new Set(),
  cancelled: new Set(),
};

export function isBookingStatus(value: unknown): value is 'upcoming' | 'completed' | 'cancelled' {
  return typeof value === 'string' && BOOKING_STATUSES.has(value);
}

export function isAllowedBookingStatusTransition(from: unknown, to: unknown): boolean {
  if (!isBookingStatus(from) || !isBookingStatus(to)) return false;
  return from === to || BOOKING_TRANSITIONS[from].has(to);
}

// ── Payment return URL ──────────────────────────────────────────────────────

const CONFIRMATION_PATH = /(?:^|\/)booking\/confirmed$/;

export function validatePaymentReturnUrl(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 2048) return null;

  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }

  if (
    url.username
    || url.password
    || url.search
    || url.hash
    || !CONFIRMATION_PATH.test(url.pathname)
    || !isOriginAllowed(url.origin)
  ) {
    return null;
  }

  if (isProduction() && url.protocol !== 'https:') return null;

  return url.toString();
}
