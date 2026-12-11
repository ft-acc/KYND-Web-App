// Helpers shared by the vendors router parts. Split out of src/routes/vendors.ts;
// every part registers its routes on the same Router instance so the mounted
// path and the route table are unchanged.



// Superadmin-only: onboarding partner companies onto the platform. This router
// isn't on the public allowlist in http/session.ts, so apiAuthGate already
// requires an admin session (super_admin/admin) before any handler runs —
// no per-route check needed here, unlike routes/vendor.ts (vendor seats) or
// routes/vendor-services.ts (mixed public/admin).
export function parseCategories(value: unknown): string[] {
  let parsed = value;
  for (let i = 0; i < 2 && typeof parsed === 'string'; i++) {
    try {
      parsed = JSON.parse(parsed);
    } catch {
      break;
    }
  }
  return Array.isArray(parsed) ? parsed.map(String).filter(Boolean) : [];
}



// ---------------------------------------------------------------------------
// Consolidated vendor management dashboard. One round-trip aggregates every
// vendor-facing metric the Superadmin overview tab renders:
//
//   - job performance: `jobs` rows (Kynd offers accepted + vendors' own
//     customer bookings) plus marketplace visits (`vendor_booking_financials`
//     snapshots, occurrence_key = booking_occurrences.id, 0 = single booking —
//     same convention as src/lib/vendorFinance.ts), bucketed by status;
//   - P&L: customer-facing revenue on completed Kynd work minus what the
//     vendor is owed (net) = platform fee/margin; vendor-reported `expenses`
//     surface as recorded overheads; vendors' own-customer revenue is kept
//     separate since the platform never touches that money;
//   - completion time: jobs.started_at -> completed_at and
//     booking_visit_work.started_at -> visit completion, per vendor and
//     category (a visit's category resolves through rate_items[0].catalogId);
//   - satisfaction: reviews reach a vendor two ways — via the assigned
//     provider's vendor_id (marketplace visits) or the booking's vendor_id
//     (offer-claimed jobs);
//   - offers funnel + a daily completed/revenue trend for the range.
//
// Everything counts work *scheduled* in the range (jobs.window_start, the
// visit's scheduled_at); overheads use expense_date. Params from/to are
// YYYY-MM-DD (SGT wall clock, same as the DATETIME columns); default = the
// last 30 days, capped at 400.
// ---------------------------------------------------------------------------
export const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;



// Marketplace-visit rows: real visits only — recurring series templates
// (occurrence_key = 0 on a recurring booking) are excluded. Bookings already
// claimed into a `jobs` row (b.vendor_id set / a jobs row exists) are counted
// there instead.
export const VISIT_FROM_SQL = `
    FROM vendor_booking_financials f
    JOIN bookings b ON b.id = f.booking_id
    LEFT JOIN booking_occurrences o ON o.id = f.occurrence_key AND o.booking_id = b.id`;

export const VISIT_SCOPE_SQL = `
   WHERE ((f.occurrence_key = 0 AND b.schedule <> 'recurring') OR o.id IS NOT NULL)
     AND b.vendor_id IS NULL
     AND NOT EXISTS (SELECT 1 FROM jobs jj WHERE jj.booking_id = b.id)`;

export const VISIT_DATE_SQL = `DATE(COALESCE(o.scheduled_at, b.scheduled_at, b.placed_at))`;

export const VISIT_STATUS_SQL = `COALESCE(o.status, b.status)`;



// ---------------------------------------------------------------------------
// Vendor payouts — the admin side of the pipeline in src/lib/payouts.ts.
// "Run payout batch" sweeps each vendor's completed Kynd jobs into weekly
// (Mon–Sun) vendor_payouts rows; 'pending' rows are what Kynd owes. An admin
// transfers the money out-of-band (vendors.payout_details holds the PayNow/
// bank target) and marks the row 'paid', which also flips member jobs to
// 'paid'. These literal /payouts paths are registered before /:id.
// ---------------------------------------------------------------------------
export const PAYOUT_STATUSES = ['scheduled', 'pending', 'paid'];

export function payoutJson(p: any) {
  return {
    id: p.id,
    vendorId: p.vendor_id,
    vendorName: p.vendor_name,
    periodStart: String(p.period_start).slice(0, 10),
    periodEnd: String(p.period_end).slice(0, 10),
    jobs: Number(p.jobs) || 0,
    gross: Number(p.gross) || 0,
    fee: Number(p.fee) || 0,
    net: Number(p.net) || 0,
    status: p.status,
    paidAt: p.paid_at,
    expectedDate: p.expected_date ? String(p.expected_date).slice(0, 10) : null,
  };
}
