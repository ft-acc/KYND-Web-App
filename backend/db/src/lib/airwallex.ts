import { createHmac, randomUUID, timingSafeEqual } from 'crypto';

/**
 * Thin server-side wrapper around the Airwallex Payments API.
 *
 * Flow (https://www.airwallex.com/docs/payments/get-started/using-payments-intent-api):
 *   1. Authenticate with x-client-id + x-api-key  -> short-lived bearer token.
 *   2. Create a PaymentIntent                     -> returns { id, client_secret }.
 *   3. Frontend SDK (Airwallex.js Drop-in) uses id + client_secret to collect
 *      and confirm payment.
 *   4. Retrieve the PaymentIntent server-side to verify status before fulfilling.
 */

// Everything below reads process.env at call time: `.env` is loaded by
// src/server.ts after the module graph is evaluated, so no module may capture
// environment values while it is being imported.
const airwallexEnvValue = (): string => (process.env.AIRWALLEX_ENV || 'prod').toLowerCase();

const apiBase = (): string =>
  airwallexEnvValue() === 'demo'
    ? 'https://api-demo.airwallex.com'
    : 'https://api.airwallex.com';

interface TokenCache {
  token: string;
  // epoch millis at which we should refresh (a little before real expiry)
  refreshAt: number;
}

let tokenCache: TokenCache | null = null;

// Default placeholders shipped in .env.local — treated as "not configured".
const PLACEHOLDER_VALUES = new Set([
  'your_airwallex_client_id',
  'your_airwallex_api_key',
  '',
]);

export class AirwallexConfigError extends Error {}

function assertCredentials(): { clientId: string; apiKey: string } {
  const clientId = process.env.AIRWALLEX_CLIENT_ID;
  const apiKey = process.env.AIRWALLEX_API_KEY;
  if (
    !clientId ||
    !apiKey ||
    PLACEHOLDER_VALUES.has(clientId) ||
    PLACEHOLDER_VALUES.has(apiKey)
  ) {
    throw new AirwallexConfigError(
      'Airwallex is not configured. Set real AIRWALLEX_CLIENT_ID and AIRWALLEX_API_KEY in backend/db/.env.local and restart the dev server.'
    );
  }
  return { clientId, apiKey };
}

/**
 * Returns a valid bearer token, authenticating (and caching) as needed.
 * Airwallex tokens are valid for ~30 minutes; we refresh a couple of minutes early.
 */
async function getAccessToken(): Promise<string> {
  if (tokenCache && Date.now() < tokenCache.refreshAt) {
    return tokenCache.token;
  }

  const { clientId, apiKey } = assertCredentials();

  const res = await fetch(`${apiBase()}/api/v1/authentication/login`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-client-id': clientId,
      'x-api-key': apiKey,
    },
  });

  const data = await res.json().catch(() => ({}));

  if (!res.ok || !data?.token) {
    const message = data?.message || data?.code || `HTTP ${res.status}`;
    throw new Error(`Airwallex authentication failed: ${message}`);
  }

  // Cache for 25 minutes regardless of returned expiry to stay safely within the
  // ~30 minute token lifetime.
  tokenCache = {
    token: data.token,
    refreshAt: Date.now() + 25 * 60 * 1000,
  };

  return data.token;
}

export interface CreatePaymentIntentParams {
  /** Amount in major units (e.g. 9.99 for S$9.99). */
  amount: number;
  /** 3-letter ISO 4217 currency code. */
  currency: string;
  /** Your internal reference (we use the booking id). */
  merchantOrderId: string;
  /** Optional Airwallex customer_id (used for recurring card-on-file). */
  customerId?: string;
  /** Optional metadata persisted on the transaction for reconciliation. */
  metadata?: Record<string, unknown>;
  /** Optional URL the customer returns to after off-site auth (e.g. 3DS). */
  returnUrl?: string;
  /** Optional human-readable statement descriptor. */
  descriptor?: string;
}

export interface PaymentIntent {
  id: string;
  client_secret: string;
  amount: number;
  currency: string;
  status: string;
  merchant_order_id?: string;
  customer_id?: string;
  payment_consent_id?: string;
  [key: string]: unknown;
}

export interface AirwallexCustomer {
  id: string;
  merchant_customer_id: string;
  email?: string;
}

export async function createAirwallexCustomer(params: {
  merchantCustomerId: string;
  email?: string;
  name?: string;
}): Promise<AirwallexCustomer> {
  const token = await getAccessToken();
  const body: Record<string, unknown> = {
    request_id: randomUUID(),
    merchant_customer_id: params.merchantCustomerId,
  };
  if (params.email) body.email = params.email;
  if (params.name) {
    const parts = params.name.trim().split(/\s+/);
    body.first_name = parts[0] || params.name;
    if (parts.length > 1) body.last_name = parts.slice(1).join(' ');
  }
  const res = await fetch(`${apiBase()}/api/v1/pa/customers/create`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data?.id) {
    const message = data?.message || data?.code || `HTTP ${res.status}`;
    throw new Error(`Failed to create Airwallex customer: ${message}`);
  }
  return {
    id: String(data.id),
    merchant_customer_id: String(data.merchant_customer_id || params.merchantCustomerId),
    email: data.email,
  };
}

export async function listVerifiedPaymentConsents(
  customerId: string
): Promise<Array<{ id: string; status: string; next_triggered_by?: string }>> {
  const token = await getAccessToken();
  const url = `${apiBase()}/api/v1/pa/payment_consents?customer_id=${encodeURIComponent(customerId)}&status=VERIFIED`;
  const res = await fetch(url, {
    method: 'GET',
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const message = data?.message || data?.code || `HTTP ${res.status}`;
    throw new Error(`Failed to list Airwallex payment consents: ${message}`);
  }
  const items = Array.isArray(data?.items) ? data.items : [];
  return items.map((c: any) => ({
    id: String(c.id),
    status: String(c.status || ''),
    next_triggered_by: c.next_triggered_by,
  }));
}

/**
 * Charges a saved PaymentConsent (merchant-initiated recurring monthly charge).
 */
export async function confirmPaymentIntentWithConsent(params: {
  intentId: string;
  paymentConsentId: string;
}): Promise<PaymentIntent> {
  const token = await getAccessToken();
  const res = await fetch(
    `${apiBase()}/api/v1/pa/payment_intents/${encodeURIComponent(params.intentId)}/confirm`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        request_id: randomUUID(),
        payment_consent_id: params.paymentConsentId,
      }),
    }
  );
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data?.id) {
    const message = data?.message || data?.code || `HTTP ${res.status}`;
    throw new Error(`Failed to confirm recurring PaymentIntent: ${message}`);
  }
  return data as PaymentIntent;
}

/**
 * Creates a PaymentIntent. The amount must always be decided server-side to
 * prevent tampering. A fresh request_id is generated per call for idempotency.
 */
export async function createPaymentIntent(
  params: CreatePaymentIntentParams
): Promise<PaymentIntent> {
  const token = await getAccessToken();

  const body: Record<string, unknown> = {
    request_id: randomUUID(),
    amount: Number(params.amount),
    currency: params.currency,
    merchant_order_id: params.merchantOrderId,
  };
  if (params.customerId) body.customer_id = params.customerId;
  if (params.metadata) body.metadata = params.metadata;
  if (params.returnUrl) body.return_url = params.returnUrl;
  if (params.descriptor) body.descriptor = params.descriptor;

  const res = await fetch(`${apiBase()}/api/v1/pa/payment_intents/create`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(body),
  });

  const data = await res.json().catch(() => ({}));

  if (!res.ok || !data?.id || !data?.client_secret) {
    const message = data?.message || data?.code || `HTTP ${res.status}`;
    throw new Error(`Failed to create Airwallex PaymentIntent: ${message}`);
  }

  return data as PaymentIntent;
}

/**
 * Retrieves a PaymentIntent so the server can verify its status
 * (e.g. SUCCEEDED) before fulfilling an order.
 */
export async function retrievePaymentIntent(id: string): Promise<PaymentIntent> {
  const token = await getAccessToken();

  const res = await fetch(`${apiBase()}/api/v1/pa/payment_intents/${encodeURIComponent(id)}`, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${token}`,
    },
  });

  const data = await res.json().catch(() => ({}));

  if (!res.ok || !data?.id) {
    const message = data?.message || data?.code || `HTTP ${res.status}`;
    throw new Error(`Failed to retrieve Airwallex PaymentIntent: ${message}`);
  }

  return data as PaymentIntent;
}

/**
 * Cancels an unpaid intent so an abandoned first-discount checkout can release
 * its reservation. Airwallex rejects cancellation once an intent has succeeded.
 */
export async function cancelPaymentIntent(
  id: string
): Promise<{ id: string; status: string }> {
  const token = await getAccessToken();
  const res = await fetch(`${apiBase()}/api/v1/pa/payment_intents/${encodeURIComponent(id)}/cancel`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      request_id: randomUUID(),
      cancellation_reason: 'Superseded by a new checkout',
    }),
  });
  const data = await res.json().catch(() => ({}));

  if (!res.ok || !data?.id || !data?.status) {
    const message = data?.message || data?.code || `HTTP ${res.status}`;
    throw new Error(`Failed to cancel Airwallex PaymentIntent: ${message}`);
  }

  return { id: String(data.id), status: String(data.status) };
}

export const airwallexEnv = airwallexEnvValue;
export const paymentCurrency = (): string => process.env.PAYMENT_CURRENCY || 'SGD';

const MAX_WEBHOOK_AGE_MS = 5 * 60 * 1000;

/**
 * Verifies an Airwallex webhook signature.
 * Airwallex computes HMAC-SHA256(secret, `${x-timestamp}${rawBody}`) as hex.
 */
export function verifyWebhookSignature(
  rawBody: string,
  timestamp: string | undefined,
  signature: string | undefined,
  secret: string | undefined = process.env.AIRWALLEX_WEBHOOK_SECRET,
  nowMs: number = Date.now(),
): { ok: boolean; reason?: string } {
  if (!secret || secret.trim().length < 8) {
    return { ok: false, reason: 'missing_secret' };
  }
  if (!timestamp || !signature) {
    return { ok: false, reason: 'missing_headers' };
  }
  const tsNum = Number(timestamp);
  if (!Number.isFinite(tsNum)) {
    return { ok: false, reason: 'invalid_timestamp' };
  }
  // Airwallex x-timestamp is epoch milliseconds (support seconds defensively).
  const tsMs = tsNum < 1e12 ? tsNum * 1000 : tsNum;
  if (Math.abs(nowMs - tsMs) > MAX_WEBHOOK_AGE_MS) {
    return { ok: false, reason: 'timestamp_out_of_range' };
  }
  const expected = createHmac('sha256', secret)
    .update(`${timestamp}${rawBody}`, 'utf8')
    .digest('hex');
  const expectedBuf = Buffer.from(expected, 'utf8');
  const actualBuf = Buffer.from(signature.trim().toLowerCase(), 'utf8');
  if (expectedBuf.length !== actualBuf.length) {
    return { ok: false, reason: 'invalid_signature' };
  }
  if (!timingSafeEqual(expectedBuf, actualBuf)) {
    return { ok: false, reason: 'invalid_signature' };
  }
  return { ok: true };
}
