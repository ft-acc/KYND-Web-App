// Express 4 does not forward rejected promises from async handlers, which would
// hang the request instead of returning a 500. A few ported handlers rely on
// the framework catching throws (Next.js did), so patch Router to do the same.
import 'express-async-errors';
import express from 'express';
import cookieParser from 'cookie-parser';
import compression from 'compression';
import dotenv from 'dotenv';
import path from 'path';
import { corsMiddleware, validateProductionConfig } from './core/config';
import { apiAuthGate } from './core/session';
import { createSharedRateLimit } from './core/rateLimit';
import apiRouter from './routes';
import pool, { getPool } from './core/db';
import { serveStoredImage } from './routes/images';

const projectRoot = path.join(__dirname, '..');
// Load configuration before anything reads process.env — the checks below and
// every request-time read in src/lib. `.env.local` wins over `.env`; both are
// optional. No module may capture env values at import time (the module graph
// is evaluated before this runs), which is why the libs read process.env inside
// their functions.
dotenv.config({ path: path.join(projectRoot, '.env.local') });
dotenv.config({ path: path.join(projectRoot, '.env') });
validateProductionConfig();
// Build the pool now so a bad MYSQL_* configuration fails at boot instead of on
// the first request (creating a pool does not open a connection).
getPool();

const app = express();

// Behind Docker/nginx the client IP is in X-Forwarded-For; needed for auth rate limits.
if (process.env.NODE_ENV === 'production' || process.env.TRUST_PROXY === '1') {
  app.set('trust proxy', 1);
}

app.disable('x-powered-by');
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  if (process.env.NODE_ENV === 'production') {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  next();
});
app.use(corsMiddleware);
// Catalog, availability and vendor-home payloads are JSON tens of KB wide and
// compress ~70%. Threshold stays at the 1KB default so tiny bodies (health,
// 401s) are sent untouched. Images are already AVIF and skip this entirely.
app.use(compression());
app.use(cookieParser());
app.use(express.json({
  limit: '1mb',
  verify: (req, _res, buf) => {
    (req as express.Request & { rawBody?: string }).rawBody = buf.toString('utf8');
  },
}));

// Service artwork. Next.js served `public/` automatically; the SPAs resolve
// image URLs against this origin with `/api` stripped. Files committed under
// public/images win; names that miss on disk fall through to the `images`
// table, where admin uploads are stored.
app.use(express.static(path.join(projectRoot, 'public'), {
  fallthrough: true,
  // Artwork is stable but not content-hashed (names like "Deep Tissue Massage
  // 60 min.avif"), so a week of freshness plus revalidation beats a 304 on
  // every page view. Uploaded replacements still surface within the window.
  maxAge: '7d',
  setHeaders: (res, filePath) => {
    if (filePath.toLowerCase().endsWith('.avif')) {
      res.setHeader('Content-Type', 'image/avif');
    }
  },
}));
app.get('/images/:name', serveStoredImage);

app.get('/health', (_req, res) => res.json({ ok: true }));

// Clear any leftover password-reset tokens from the previous incomplete
// email-reset flow so they cannot be redeemed if the endpoint is re-enabled
// without also shipping mail delivery.
pool.query('UPDATE users SET reset_token = NULL, reset_token_expiry = NULL WHERE reset_token IS NOT NULL')
  .catch((err) => console.warn('[boot] could not clear reset tokens:', err?.message || err));

app.use('/api', createSharedRateLimit(), apiAuthGate, apiRouter);

app.use('/api', (_req, res) => res.status(404).json({ error: 'Not found.' }));

// Malformed JSON bodies and anything a handler forwards with next(err).
app.use((err: any, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  if (err?.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'Invalid JSON body.' });
  }
  console.error('[unhandled]', err);
  res.status(500).json({ error: 'Internal server error.' });
});

const port = Number(process.env.PORT) || 3001;
const host = process.env.HOSTNAME || '0.0.0.0';

app.listen(port, host, () => {
  console.log(`API listening on http://${host}:${port}`);
});
