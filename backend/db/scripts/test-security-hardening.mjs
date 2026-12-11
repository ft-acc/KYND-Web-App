// Run after `npm run build` with:
// node --test scripts/test-security-hardening.mjs
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';

const require = createRequire(import.meta.url);
const { isPrivateJobImageName, serveStoredImage } = require('../dist/routes/images');
const { isAuthorizedCaller } = require('../dist/routes/internal');
const {
  apiAuthGate,
  VENDOR_SESSION_COOKIE_NAME,
} = require('../dist/core/session');
const { createSessionToken, SESSION_COOKIE_NAME } = require('../dist/core/session');
const authRouter = require('../dist/routes/auth').default;
const vendorRouter = require('../dist/routes/vendor').default;

function findRouteHandler(router, method, routePath) {
  const m = method.toLowerCase();
  const layer = router.stack.find((l) => {
    if (!l.route) return false;
    const paths = Array.isArray(l.route.path) ? l.route.path : [l.route.path];
    return paths.includes(routePath) && l.route.methods[m];
  });
  assert.ok(layer, `Expected route ${method} ${routePath} to exist`);
  // Return the last handler on the route (after any multer middleware if present).
  return layer.route.stack[layer.route.stack.length - 1].handle;
}

function makeMockReq(overrides = {}) {
  const headers = Object.fromEntries(
    Object.entries(overrides.headers || {}).map(([k, v]) => [k.toLowerCase(), v])
  );
  return {
    method: 'GET',
    path: '/',
    originalUrl: '/',
    params: {},
    query: {},
    body: {},
    cookies: {},
    headers,
    get(name) {
      return headers[String(name).toLowerCase()];
    },
    ...overrides,
    headers,
  };
}

function makeMockRes() {
  return {
    statusCode: 200,
    headers: {},
    clearedCookies: [],
    setCookies: [],
    body: undefined,
    ended: false,
    setHeader(k, v) { this.headers[k.toLowerCase()] = v; },
    status(code) { this.statusCode = code; return this; },
    json(payload) { this.body = payload; this.ended = true; return this; },
    send(payload) { this.body = payload; this.ended = true; return this; },
    end() { this.ended = true; return this; },
    cookie(name, value, opts) {
      this.setCookies.push({ name, value, opts });
      if (value === '' && opts?.maxAge === 0) this.clearedCookies.push({ name, opts });
      return this;
    },
    clearCookie(name, opts) { this.clearedCookies.push({ name, opts }); return this; },
  };
}

test('private job and visit photo names are blocked from public image serving', async () => {
  assert.equal(isPrivateJobImageName('job-42-1750000000000.png'), true);
  assert.equal(isPrivateJobImageName('visit-10-0-1750000000000.jpg'), true);
  assert.equal(isPrivateJobImageName('JOB-1.webp'), true);
  assert.equal(isPrivateJobImageName('Home Cleaning.png'), false);
  assert.equal(isPrivateJobImageName('1789926854613-Home Cleaning-2.png'), false);

  for (const name of ['job-42-1750000000000.png', 'visit-10-0-1750000000000.jpg']) {
    const res = makeMockRes();
    await serveStoredImage(makeMockReq({ params: { name } }), res);
    assert.equal(res.statusCode, 404);
    assert.equal(res.ended, true);
  }
});

test('internal cron token comparison is timing-safe and never crashes on multi-byte UTF-8', () => {
  const prev = process.env.INTERNAL_API_TOKEN;
  try {
    process.env.INTERNAL_API_TOKEN = '0123456789abcdef0123456789abcdef'; // 32 ASCII chars
    assert.equal(isAuthorizedCaller('Bearer 0123456789abcdef0123456789abcdef'), true);
    assert.equal(isAuthorizedCaller('bearer 0123456789abcdef0123456789abcdef'), true);
    assert.equal(isAuthorizedCaller('Bearer 0123456789abcdef0123456789abcde0'), false);
    assert.equal(isAuthorizedCaller(undefined), false);
    assert.equal(isAuthorizedCaller('Basic abc'), false);

    // Same UTF-16 .length (32) as ASCII token, but 64 UTF-8 bytes — must return false, not throw RangeError.
    const multibyte = 'é'.repeat(32);
    assert.equal(multibyte.length, process.env.INTERNAL_API_TOKEN.length);
    assert.doesNotThrow(() => {
      assert.equal(isAuthorizedCaller(`Bearer ${multibyte}`), false);
    });

    process.env.INTERNAL_API_TOKEN = 'too-short';
    assert.equal(isAuthorizedCaller('Bearer too-short'), false);
  } finally {
    if (prev === undefined) delete process.env.INTERNAL_API_TOKEN;
    else process.env.INTERNAL_API_TOKEN = prev;
  }
});

test('apiAuthGate normalizes path casing and trailing slashes consistently', async () => {
  for (const [method, path] of [
    ['POST', '/WAITLIST//'],
    ['POST', '/PAYMENTS/WEBHOOK/'],
    ['GET', '/CATALOG/SERVICES'],
  ]) {
    let nextCalled = false;
    const res = makeMockRes();
    await apiAuthGate(makeMockReq({ method, path }), res, () => { nextCalled = true; });
    assert.equal(nextCalled, true, `Expected ${method} ${path} to pass public allowlist`);
  }

  // Admin-only routes must still reject unauthenticated requests regardless of casing.
  let nextCalled = false;
  const res = makeMockRes();
  await apiAuthGate(makeMockReq({ method: 'POST', path: '/ORDERS//' }), res, () => { nextCalled = true; });
  assert.equal(nextCalled, false);
  assert.equal(res.statusCode, 401);
});

test('auth login endpoints reject non-string payloads with 400 instead of throwing 500', async () => {
  for (const routePath of ['/login', '/provider-login', '/vendor-login']) {
    const handler = findRouteHandler(authRouter, 'POST', routePath);
    for (const body of [
      { email: 123, password: 'secret' },
      { email: 'a@b.com', password: { nested: true } },
      { email: ['a@b.com'], password: 'secret' },
      {},
    ]) {
      const res = makeMockRes();
      await handler(makeMockReq({ method: 'POST', path: routePath, body }), res);
      assert.equal(res.statusCode, 400, `Expected 400 on ${routePath} for ${JSON.stringify(body)}`);
    }
  }
});

test('vendor logout clears only the vendor session cookie and preserves admin session', async () => {
  const logoutHandler = findRouteHandler(authRouter, 'POST', '/logout');
  const res = makeMockRes();
  await logoutHandler(
    makeMockReq({
      method: 'POST',
      path: '/logout',
      headers: { 'X-Helpr-Expected-Role': 'vendor' },
      cookies: {
        [SESSION_COOKIE_NAME]: 'admin-token',
        [VENDOR_SESSION_COOKIE_NAME]: 'vendor-token',
      },
    }),
    res
  );
  assert.equal(res.statusCode, 200);
  const clearedNames = res.clearedCookies.map((c) => c.name);
  assert.ok(clearedNames.includes(VENDOR_SESSION_COOKIE_NAME));
  assert.ok(!clearedNames.includes(SESSION_COOKIE_NAME));
});

test('vendor photo endpoints reject unauthenticated requests with 401', async () => {
  for (const routePath of [
    '/jobs/:id/photos/:photoId',
    '/jobs/mkt-:bookingId(\\d+)/photos/:photoId',
    '/jobs/mkt-:bookingId(\\d+)-:occurrenceId(\\d+)/photos/:photoId',
  ]) {
    const handler = findRouteHandler(vendorRouter, 'GET', routePath);
    const res = makeMockRes();
    await handler(
      makeMockReq({
        method: 'GET',
        path: routePath,
        originalUrl: '/api/vendor/jobs/1/photos/1',
        params: { id: '1', bookingId: '1', photoId: '1' },
      }),
      res
    );
    assert.equal(res.statusCode, 401, `Expected 401 for unauthenticated ${routePath}`);
  }
});

test('vendor_field role is blocked from creating jobs and viewing other teammates profiles', async () => {
  const prevSecret = process.env.SESSION_SECRET;
  const pool = require('../dist/core/db').default;
  const origQuery = pool.query;
  try {
    process.env.SESSION_SECRET = 'test-secret-for-unit-tests-at-least-32-chars';
    const fieldToken = await createSessionToken({
      id: 7,
      email: 'field@vendor.sg',
      role: 'vendor_field',
      vendorId: 3,
      providerId: 99,
      sessionVersion: 1,
    });

    // Mock DB session_version lookup for validateSessionVersion (vendor_users + vendors + service_providers).
    pool.query = async (sql) => {
      if (String(sql).includes('FROM vendor_users')) {
        return [[{ status: 'active', vendor_status: 'active', provider_status: 'active', session_version: 1, provider_id: 99 }], []];
      }
      throw new Error(`Unexpected DB query in RBAC guard test: ${sql}`);
    };

    const createJobHandler = findRouteHandler(vendorRouter, 'POST', '/jobs');
    const createRes = makeMockRes();
    await createJobHandler(
      makeMockReq({
        method: 'POST',
        path: '/jobs',
        originalUrl: '/api/vendor/jobs',
        cookies: { [VENDOR_SESSION_COOKIE_NAME]: fieldToken },
        body: { customerName: 'Test', serviceLabel: 'Cleaning', date: '2026-12-10', start: '10:00' },
      }),
      createRes
    );
    assert.equal(createRes.statusCode, 403);

    const teamDetailHandler = findRouteHandler(vendorRouter, 'GET', '/team/:id');
    const teamRes = makeMockRes();
    await teamDetailHandler(
      makeMockReq({
        method: 'GET',
        path: '/team/100',
        originalUrl: '/api/vendor/team/100',
        params: { id: '100' }, // different from field agent's providerId (99)
        cookies: { [VENDOR_SESSION_COOKIE_NAME]: fieldToken },
      }),
      teamRes
    );
    assert.equal(teamRes.statusCode, 403);
  } finally {
    pool.query = origQuery;
    if (prevSecret === undefined) delete process.env.SESSION_SECRET;
    else process.env.SESSION_SECRET = prevSecret;
  }
});
