import { Router } from 'express';

// Advisory-only geography hint for the storefront banner.
//
// Nothing here may gate access: VPN users and overseas relatives booking for a
// family member in Singapore must be able to finish a booking, so an unknown or
// non-SG result only changes copy — never permissions. We read Cloudflare's
// `CF-IPCountry` header when the edge provides it and never the socket address,
// so the answer is identical for every proxy hop and cannot leak client IPs
// into logs or decisions.
const router = Router();

router.get('/', (req, res) => {
  const header = String(req.headers['cf-ipcountry'] || '').trim().toUpperCase();
  const known = /^[A-Z]{2}$/.test(header);
  res.set('Cache-Control', 'private, max-age=300');
  res.json({
    // Fail open: an unknown country is treated as Singapore so no visitor is
    // shown a false "we do not serve you" notice.
    isSingapore: known ? header === 'SG' : true,
    country: known ? header : null,
    source: known ? 'edge-header' : 'unknown',
  });
});

export default router;
