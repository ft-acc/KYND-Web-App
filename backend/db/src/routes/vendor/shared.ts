// Helpers shared by the vendor router parts. Split out of src/routes/vendor.ts;
// every part registers its routes on the same Router instance so the mounted
// path and the route table are unchanged.
import multer from 'multer';
import type { NextFunction, Request, Response } from 'express';
import type { PoolConnection } from 'mysql2/promise';
import pool from '../../core/db';
import { isVendorRole, canSeeVendorMoney } from '../../core/session';
import { getSession } from '../../core/session';
import { money, parseJsonColumn, sgtDateTime } from '../../core/values';
import { providerSupportsServices, skillRequirementsForJob, skillTagsForCategory } from '../../lib/providerSkills';



// Job photo uploads — same memory-storage + `images` table pattern as
// routes/images.ts (bytes go to the DB, not public/, so they survive a
// redeploy). Kept local to this router since it's the only vendor upload.
export const JOB_PHOTO_MIMETYPES = ['image/webp', 'image/png', 'image/jpeg', 'image/jpg', 'image/gif', 'image/avif'];

export const jobPhotoUpload = multer({
  storage: multer.memoryStorage(),
  fileFilter: (_req, file, cb) => {
    cb(null, JOB_PHOTO_MIMETYPES.includes(file.mimetype));
  },
  limits: {
    fileSize: 5 * 1024 * 1024,
    files: 1,
    fields: 8,
    fieldSize: 32 * 1024,
    parts: 9,
  },
});

export function uploadJobPhoto(req: Request, res: Response, next: NextFunction) {
  jobPhotoUpload.single('photo')(req, res, (err: any) => {
    if (!err) return next();
    if (err instanceof multer.MulterError) {
      return res.status(err.code === 'LIMIT_FILE_SIZE' ? 413 : 400).json({ error: err.message });
    }
    return res.status(400).json({ error: err?.message || 'Upload failed.' });
  });
}



// Every handler in this router is scoped to the authenticated vendor seat's
// own vendor_id — there is no cross-vendor query anywhere here. `/vendor/` is
// allowlisted in apiAuthGate, so each handler verifies the session itself
// (same pattern as routes/provider.ts).
export async function requireVendorSession(req: any, res: any) {
  const session = await getSession(req);
  if (!session) {
    res.status(401).json({ error: 'Authentication required.' });
    return null;
  }
  if (!isVendorRole(session.role) || !session.vendorId) {
    res.status(403).json({ error: 'Vendor access required.' });
    return null;
  }
  return session;
}

export const FEE_PCT_DEFAULT = 15;

export function normalizeSgMobile(value: unknown): string {
  const digits = String(value || '').replace(/\D/g, '');
  const after65 = digits.startsWith('65') ? digits.slice(2) : digits;
  return `+65${after65.slice(0, 8)}`;
}

export const SG_MOBILE_RE = /^\+65[89]\d{7}$/;



// catalog_services.duration is free text ("1.5 hrs"); pull the hour figure
// out so Quick Add can prefill the job window. Anything unparsable or
// outside a sane visit length falls back to the 2-hour default.
export function catalogDurationHours(duration: unknown): number {
  const m = /([\d.]+)\s*h/i.exec(String(duration || ''));
  const h = m ? Number(m[1]) : 0;
  return h > 0 ? Math.min(h, 12) : 2;
}



// Kynd work must always resolve back to the booked catalog services. Vendor
// jobs for their own customers can use free-text labels, so they get a skill
// check whenever the supplied service/category resolves to the catalog but
// remain assignable when it is genuinely custom work.
export async function jobSkillState(job: any, provider: any, db: typeof pool | PoolConnection = pool) {
  const requirements = await skillRequirementsForJob(job, db);
  const bookingBound = job?.source === 'kynd' && Number(job?.booking_id) > 0;
  const checked = requirements.length > 0 || bookingBound;
  return {
    requirements,
    checked,
    qualified: requirements.length ? providerSupportsServices(provider, requirements) : !bookingBound,
  };
}



// Category chip → member skill tags that satisfy it, for the quick-add "Assign
// to" picker — a member tagged with a subcategory or service nested under the
// category must not read "No matching skill" (same expansion
// skillRequirementsForJob applies server-side). Names that aren't canonical
// catalog categories get no entry: those chips are custom work with no skill
// check at all.
export async function quickAddCategoryTags(vendorId: any, extraNames: unknown[] = []) {
  const [vendorRows]: any = await pool.query('SELECT categories FROM vendors WHERE id = ?', [vendorId]);
  let vendorCategories: any[] = [];
  try {
    const parsed = typeof vendorRows?.[0]?.categories === 'string'
      ? JSON.parse(vendorRows[0].categories)
      : vendorRows?.[0]?.categories;
    if (Array.isArray(parsed)) vendorCategories = parsed;
  } catch { /* treat an unparseable column as no configured categories */ }
  const names = [...new Set(
    [...vendorCategories, ...extraNames].map((n) => String(n || '').trim()).filter(Boolean)
  )];
  const pairs = await Promise.all(names.map(async (n) => [n, await skillTagsForCategory(n)] as const));
  return Object.fromEntries(pairs.filter(([, tags]) => tags.length > 0));
}



// Default job checklist, seeded once per job (see GET /jobs/:id). Cleaning
// categories get the detailed home-clean checklist; everything else gets a
// generic four-step version.
export function checklistTemplate(category: string | null): string[] {
  if (category && /clean/i.test(category)) {
    return [
      'Greet customer and confirm scope',
      'Kitchen surfaces and sink',
      'Bathrooms',
      'Floors vacuumed and mopped',
      'Bins emptied',
      'Before and after photos',
    ];
  }
  return [
    'Greet customer and confirm scope',
    'Complete the job as described',
    'Tidy up the work area',
    'Before and after photos',
  ];
}



// Pool is configured with `dateStrings: true`, so DATE/DATETIME columns
// arrive as bare "YYYY-MM-DD[ HH:MM:SS]" strings with no offset — anchor
// them to +08:00 explicitly (like src/lib/sgt.ts's parseSgt) instead of
// letting `new Date(...)` fall back to the server process's own timezone.
export function asSgtDate(d: string): Date {
  return new Date(`${String(d).slice(0, 10)}T00:00:00+08:00`);
}

// Calendar arithmetic on an SGT wall-clock value. Shifting a "YYYY-MM-DD" by
// whole days is timezone-free, so it must not go through MySQL one offset at a
// time (`SELECT DATE_ADD(?, INTERVAL ? WEEK)` inside a loop costs a round trip
// per iteration) and must not go through `new Date('YYYY-MM-DD')`, which is
// parsed as UTC midnight and then rendered in whatever zone the process runs in.
export function addDaysSgt(value: unknown, days: number): string {
  const raw = value instanceof Date ? sgtDateTime(value) || '' : String(value ?? '');
  const [y, m, d] = raw.slice(0, 10).split('-').map(Number);
  if (!y || !m || !d) return '';
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/** Day of week for an SGT wall-clock date (0 = Sunday, matching DAYOFWEEK-1). */
export function wallDow(value: unknown): number {
  const raw = value instanceof Date ? sgtDateTime(value) || '' : String(value ?? '');
  const [y, m, d] = raw.slice(0, 10).split('-').map(Number);
  if (!y || !m || !d) return 0;
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

export function dayLabel(d: string): string {
  return asSgtDate(d).toLocaleDateString('en-SG', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'Asia/Singapore' });
}

export function shortLabel(d: string): string {
  return asSgtDate(d).toLocaleDateString('en-SG', { day: 'numeric', month: 'short', timeZone: 'Asia/Singapore' });
}

export function fullLabel(d: string): string {
  return asSgtDate(d).toLocaleDateString('en-SG', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Singapore' });
}



// A field seat (worker login) only ever sees jobs assigned to its own
// service_providers row; desk seats (owner/manager) see the vendor's whole
// board. Used by every /jobs/:id handler below.
export function fieldScopedJob(session: any, job: any): boolean {
  if (session.role !== 'vendor_field') return true;
  return !!session.providerId && Number(job.assignee_provider_id) === Number(session.providerId);
}



// Current + upcoming leave rows for a set of team members, keyed by
// provider_id. Anything that ended before today is irrelevant to scheduling
// and to the pickers, so it never leaves the DB. `dateStrings` is on the pool,
// so start_date/end_date arrive as 'YYYY-MM-DD' already.
export async function teamLeaveMap(vendorId: any, providerIds: number[]) {
  const map = new Map<number, { id: number; startDate: string; endDate: string; note: string }[]>();
  if (providerIds.length === 0) return map;
  const [rows]: any = await pool.query(
    `SELECT id, provider_id, start_date, end_date, note
       FROM team_member_leave
      WHERE vendor_id = ? AND provider_id IN (?) AND end_date >= CURDATE()
      ORDER BY start_date`,
    [vendorId, providerIds]
  );
  for (const l of rows as any[]) {
    const entry = { id: l.id, startDate: l.start_date, endDate: l.end_date, note: l.note || '' };
    if (!map.has(l.provider_id)) map.set(l.provider_id, []);
    map.get(l.provider_id)!.push(entry);
  }
  return map;
}



// Duration strings on booking items ("60 min", "1.5 hr") — same parser
// shape as the per-file copies in routes/bookings.ts and availability.ts.
export function parseItemDuration(str: unknown): number {
  if (!str) return 60;
  const s = String(str).toLowerCase();
  const hourMatch = s.match(/(\d+(?:\.\d+)?)\s*(?:hour|hr|hrs|h)/);
  if (hourMatch) return Math.round(parseFloat(hourMatch[1]) * 60);
  const minMatch = s.match(/(\d+)\s*(?:min|mins|minute|minutes|m)/);
  if (minMatch) return parseInt(minMatch[1], 10);
  const n = parseFloat(s.replace(/[^0-9.]/g, ''));
  if (Number.isFinite(n)) return n < 20 ? Math.round(n * 60) : Math.round(n);
  return 60;
}



// Marketplace work holding this vendor's members, one row per visit:
// recurring bookings contribute each booking_occurrences row (a visit's
// provider falls back to the series' bookings.provider_id when the
// occurrence isn't stamped, same as lib/occurrences.ts), every other
// booking contributes its own scheduled_at. These never create a `jobs`
// row (see the merge in GET /jobs), so any read path that lists, counts or
// clash-checks a member's work has to fold them in explicitly. Returned
// shaped like slim `jobs` rows — windowEnd is derived from item durations.
export async function marketplaceMemberWork(
  vendorId: any,
  opts: { providerIds?: number[]; from: string; to: string; dateBasis?: 'completed' | 'activity'; includeStaffCost?: boolean }
) {
  const providerClause = opts.providerIds?.length ? 'AND src.provider_id IN (?)' : '';
  const dateColumn = opts.dateBasis
    ? `CASE WHEN src.visit_status = 'completed' THEN COALESCE(src.completed_at, src.scheduled_at) ELSE src.scheduled_at END`
    : 'src.scheduled_at';
  const completedClause = opts.dateBasis === 'completed' ? "AND src.visit_status = 'completed'" : '';
  // Single bookings keep completion in their audit JSON rather than a column.
  // Include those rows here and apply the completion window after parsing it.
  const historyClause = opts.dateBasis ? "OR (src.visit_id IS NULL AND src.visit_status = 'completed')" : '';
  // Placeholder order in the SQL below: vendor_id, vendor_id, from, to, then
  // (optionally) providerIds — keep the params array in that same order.
  const params: any[] = [vendorId, vendorId, opts.from, opts.to];
  if (providerClause) params.push(opts.providerIds);
  const [rows]: any = await pool.query(
    `SELECT src.*, sp.name AS assignee_name, sp.pay_mode, sp.pay_rate, vw.started_at,
            f.gross AS vendor_gross, f.net AS vendor_net, f.completed_at AS finance_completed_at FROM (
        SELECT b.provider_id, NULL AS visit_id, COALESCE(b.scheduled_at, b.placed_at) AS scheduled_at, b.status AS visit_status,
               b.id AS booking_pk, b.items, b.total, NULL AS completed_at, b.history,
               b.contact_name, b.contact_area, b.contact_phone, b.contact_address
          FROM bookings b
         WHERE b.schedule <> 'recurring' AND b.status != 'cancelled' AND b.vendor_id IS NULL
           AND NOT EXISTS (SELECT 1 FROM jobs jx WHERE jx.booking_id = b.id)
           AND b.provider_id IN (SELECT id FROM service_providers WHERE vendor_id = ?)
        UNION ALL
        SELECT COALESCE(o.provider_id, b2.provider_id), o.id, o.scheduled_at, o.status,
               b2.id, b2.items, b2.total, o.completed_at, NULL AS history,
               b2.contact_name, b2.contact_area, b2.contact_phone, b2.contact_address
          FROM booking_occurrences o
          JOIN bookings b2 ON b2.id = o.booking_id
         WHERE o.status != 'cancelled' AND (b2.status != 'cancelled' OR o.status = 'completed') AND b2.vendor_id IS NULL
           AND NOT EXISTS (SELECT 1 FROM jobs jx WHERE jx.booking_id = b2.id)
           AND COALESCE(o.provider_id, b2.provider_id) IN (SELECT id FROM service_providers WHERE vendor_id = ?)
      ) src
      JOIN service_providers sp ON sp.id = src.provider_id
      LEFT JOIN vendor_booking_financials f ON f.booking_id = src.booking_pk
        AND f.occurrence_key = COALESCE(src.visit_id, 0) AND f.vendor_id = sp.vendor_id
      LEFT JOIN booking_visit_work vw ON vw.booking_id = src.booking_pk
        AND vw.occurrence_key = COALESCE(src.visit_id, 0)
     WHERE ((${dateColumn} >= ? AND ${dateColumn} < ?) ${historyClause}) ${providerClause} ${completedClause}
     ORDER BY src.scheduled_at`,
    params
  );
  return (rows as any[]).map((r) => {
    let items: any[] = [];
    let completedAt = r.finance_completed_at || (r.completed_at ? String(r.completed_at) : null);
    try {
      const parsed = typeof r.items === 'string' ? JSON.parse(r.items) : r.items;
      if (Array.isArray(parsed)) items = parsed;
    } catch { /* empty */ }
    if (!completedAt && !r.visit_id && r.visit_status === 'completed') {
      try {
        const history = typeof r.history === 'string' ? JSON.parse(r.history) : r.history;
        const completion = Array.isArray(history)
          ? [...history].reverse().find((entry) => /^Marked completed\b/.test(entry?.note || '') && entry.at)
          : null;
        if (completion) completedAt = String(completion.at);
      } catch { /* Older bookings fall back to their slot/placed_at. */ }
    }
    const durationMin = items.reduce((s: number, it: any) => s + parseItemDuration(it?.duration) * (Number(it?.qty) || 1), 0) || 60;
    const startStr = r.scheduled_at instanceof Date ? String(sgtDateTime(r.scheduled_at)) : String(r.scheduled_at);
    const startMs = new Date(`${startStr.replace(' ', 'T')}+08:00`).getTime();
    const endStr = sgtDateTime(new Date(startMs + durationMin * 60000)) || null;
    return {
      id: `mkt-${r.booking_pk}${r.visit_id ? `-${r.visit_id}` : ''}`,
      visitId: r.visit_id,
      source: 'marketplace',
      status: marketplaceVisitStatus(r.visit_status, r.started_at),
      serviceLabel: items.length ? items.map((it: any) => it.name || it.serviceName || 'Service').join(', ') : 'Service',
      windowStart: startStr,
      windowEnd: endStr,
      customerName: r.contact_name,
      customerArea: r.contact_area,
      customerPhone: r.contact_phone,
      customerAddress: r.contact_address,
      gross: r.vendor_gross == null ? null : money(r.vendor_gross),
      net: r.vendor_net == null ? null : money(r.vendor_net),
      pricingPending: r.vendor_net == null,
      ...(opts.includeStaffCost ? {
        staffCost: money(r.pay_mode === 'job' ? r.pay_rate : Number(r.pay_rate || 0) * durationMin / 60),
      } : {}),
      completedAt,
      catalogIds: items.map((it: any) => Number(it?.catalogId)).filter((n: number) => Number.isInteger(n) && n > 0),
      providerId: r.provider_id,
      assignee: r.provider_id ? { id: r.provider_id, name: r.assignee_name } : null,
    };
  }).filter((visit) => {
    if (!opts.dateBasis) return true;
    const at = visit.status === 'completed' ? visit.completedAt || visit.windowStart : visit.windowStart;
    return at >= opts.from && at < opts.to;
  });
}



// Why a member can't cleanly take a job covering [windowStart, windowEnd):
// leave rows spanning the window's day plus their other open jobs that
// overlap the window. `excludeJobId` ignores the job being assigned (so
// reassigning to the same member doesn't flag itself).
export async function memberConflicts(vendorId: any, providerId: any, windowStart: string, windowEnd: string, excludeJobId: number | null = null) {
  const day = String(windowStart).slice(0, 10);
  const [leaveRows]: any = await pool.query(
    `SELECT id, start_date, end_date, note FROM team_member_leave
      WHERE vendor_id = ? AND provider_id = ? AND start_date <= ? AND end_date >= ?`,
    [vendorId, providerId, day, day]
  );
  const [clashRows]: any = await pool.query(
    `SELECT id, service_label, window_start, window_end FROM jobs
      WHERE vendor_id = ? AND assignee_provider_id = ?
        AND status NOT IN ('completed', 'paid', 'cancelled')
        AND id != ?
        AND window_start < ? AND COALESCE(window_end, DATE_ADD(window_start, INTERVAL 2 HOUR)) > ?`,
    [vendorId, providerId, excludeJobId || -1, windowEnd, windowStart]
  );
  // Marketplace bookings/visits hold the member through bookings.provider_id
  // — the vendor console can't reschedule those, so an overlapping one is a
  // real clash, not just informational.
  const mktVisits = await marketplaceMemberWork(vendorId, {
    providerIds: [providerId],
    from: `${day} 00:00:00`,
    to: `${day} 23:59:59`,
  });
  const mktClashes = mktVisits
    .filter((v) => v.status !== 'cancelled' && v.windowStart < String(windowEnd) && String(v.windowEnd) > String(windowStart))
    .map((v) => ({ id: v.id, service_label: v.serviceLabel, window_start: v.windowStart, window_end: v.windowEnd }));
  return { leave: leaveRows as any[], clashes: [...(clashRows as any[]), ...mktClashes] };
}



// Full detail for the Job page: the job row plus its assignee, the booking
// reference for Kynd-sourced work, and the active roster so the assign/
// reassign picker doesn't need a second fetch. Money fields go out only to
// the owner (canSeeVendorMoney) — managers and field seats get nulls.
// Marketplace bookings (id 'mkt-N' from GET /jobs) have no `jobs` row — the
// booking lives entirely in `bookings`, matched to this vendor's own worker
// by the storefront's provider scoring. Each recurring visit has its own
// detail URL so temporary cover follows the actual visit's owner.
export const MKT_JOB_PATHS = ['/jobs/mkt-:bookingId(\\d+)', '/jobs/mkt-:bookingId(\\d+)-:occurrenceId(\\d+)'];

export const mktPaths = (suffix = '') => MKT_JOB_PATHS.map((p) => `${p}${suffix}`);



// Marketplace visits only carry upcoming/completed/cancelled; the vendor's
// "Mark started" (booking_visit_work.started_at) supplies the in-progress step.
export function marketplaceVisitStatus(status: string, startedAt: unknown) {
  if (status === 'completed' || status === 'cancelled') return status;
  return startedAt ? 'in_progress' : 'assigned';
}



// Loads one marketplace visit (booking, or one occurrence of a recurring
// booking) held by this vendor's team, joined with its vendor-side work row.
// Field seats only see visits assigned to themselves.
export async function loadMarketplaceVisit(session: any, params: any, db: typeof pool | PoolConnection = pool) {
  const occurrenceId = params.occurrenceId ? Number(params.occurrenceId) : null;
  const [rows]: any = await db.query(
    `SELECT b.id, b.booking_id, b.items, b.total, b.schedule, b.status AS booking_status,
            b.notes AS customer_notes, o.id AS occurrence_id, o.seq,
            COALESCE(o.status, b.status) AS status,
            COALESCE(o.scheduled_at, b.scheduled_at) AS scheduled_at,
            (COALESCE(o.scheduled_at, b.scheduled_at) <= NOW()) AS is_due,
            b.contact_name, b.contact_phone, b.contact_address, b.contact_area,
            sp.id AS assignee_id, sp.name AS assignee_name, sp.mobile AS assignee_mobile,
            sp.rating AS assignee_rating, sp.vendor_id,
            f.gross AS vendor_gross, f.net AS vendor_net, f.payout_id,
            vw.id AS visit_work_id, vw.notes, vw.started_at
       FROM bookings b
       LEFT JOIN booking_occurrences o ON o.booking_id = b.id AND o.id = ?
       JOIN service_providers sp ON sp.id = COALESCE(o.provider_id, b.provider_id)
       LEFT JOIN vendor_booking_financials f ON f.booking_id = b.id
         AND f.occurrence_key = COALESCE(o.id, 0) AND f.vendor_id = sp.vendor_id
       LEFT JOIN booking_visit_work vw ON vw.booking_id = b.id AND vw.occurrence_key = COALESCE(o.id, 0)
      WHERE b.id = ? AND (? IS NULL OR o.id IS NOT NULL)
        AND b.vendor_id IS NULL
        AND NOT EXISTS (SELECT 1 FROM jobs j WHERE j.booking_id = b.id)`,
    [occurrenceId, params.bookingId, occurrenceId]
  );
  const b = (rows as any[])[0];
  if (!b || Number(b.vendor_id) !== Number(session.vendorId)) return null;
  if (session.role === 'vendor_field' && Number(b.assignee_id) !== Number(session.providerId)) return null;
  return { ...b, occurrenceKey: occurrenceId || 0 };
}

export async function ensureVisitWork(visit: any): Promise<number> {
  if (visit.visit_work_id) return Number(visit.visit_work_id);
  const [result]: any = await pool.query(
    `INSERT INTO booking_visit_work (booking_id, occurrence_key) VALUES (?, ?)
     ON DUPLICATE KEY UPDATE id = LAST_INSERT_ID(id)`,
    [visit.id, visit.occurrenceKey]
  );
  return Number(result.insertId);
}

export function marketplaceMessage(m: any) {
  return { id: m.id, senderType: m.sender_type === 'provider' ? 'vendor' : 'customer', body: m.content, createdAt: m.created_at };
}



// Shared ownership check for the checklist/photos/messages sub-resources —
// loads just enough of the job row to verify it belongs to this vendor
// (and, for field seats, to themselves).
export async function loadOwnedJob(session: any, jobId: string) {
  const [rows]: any = await pool.query(
    'SELECT id, vendor_id, assignee_provider_id FROM jobs WHERE id = ?',
    [jobId]
  );
  const job = (rows as any[])[0];
  if (!job || Number(job.vendor_id) !== Number(session.vendorId) || !fieldScopedJob(session, job)) {
    return null;
  }
  return job;
}



// Job lifecycle: the only legal forward/back moves. 'assigned' isn't here as
// a *target* — assignment goes through PATCH /jobs/:id/assign, which flips an
// 'accepted' job to 'assigned' itself.
export const JOB_STATUS_FLOW: Record<string, string[]> = {
  accepted: ['in_progress', 'cancelled'],
  assigned: ['in_progress', 'cancelled'],
  in_progress: ['completed', 'cancelled'],
  completed: ['paid'],
};

export const JOB_STATUS_TIMESTAMP: Record<string, string> = {
  in_progress: 'started_at',
  completed: 'completed_at',
  paid: 'paid_at',
};

export function parseServices(value: unknown): string[] {
  const parsed = parseJsonColumn(value);
  if (Array.isArray(parsed)) return parsed.map(String).filter(Boolean);
  if (typeof parsed === 'string') return parsed.split(',').map((s) => s.trim()).filter(Boolean);
  return [];
}



// A job counts as "on time" when the worker started it within 15 minutes of
// the scheduled window — a fixed grace period rather than a config, same as
// the dispatch/missed-job thresholds elsewhere in this file.
export const ON_TIME_GRACE_MINUTES = 15;

export const EXPENSE_CATEGORIES = ['Supplies', 'Chemicals', 'Transport', 'Equipment', 'Other'];



// Load a payout row scoped to this vendor; shared by the detail and
// statement handlers below.
export async function findVendorPayout(vendorId: number, id: string) {
  if (!/^\d+$/.test(String(id))) return null;
  const [rows]: any = await pool.query(
    `SELECT id, vendor_id, period_start, period_end, jobs, gross, fee, net, status, paid_at,
            DATE_ADD(period_end, INTERVAL 3 DAY) AS expected_date
       FROM vendor_payouts WHERE id = ? AND vendor_id = ?`,
    [id, vendorId]
  );
  return (rows as any[])[0] || null;
}

export const SERVICE_UNITS = ['hour', 'sqft', 'day', 'job'];



// ---- Services and hours: vendor picks real storefront subcategories, prices
// each catalog service under them, and sets the hours they're offered. ----
export const WEEKDAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];

export const WEEKDAY_LABEL: Record<string, string> = { mon: 'Mon', tue: 'Tue', wed: 'Wed', thu: 'Thu', fri: 'Fri', sat: 'Sat', sun: 'Sun' };

export const DEFAULT_HOURS = WEEKDAYS.map((day) => ({ day, open: day !== 'sun', start: '08:00', end: '18:00' }));



// A member with no working_hours row isn't "off" — the storefront's
// /api/availability sells their slots at its 9:00-18:00 fallback
// (DEFAULT_WORKING_HOURS there), so the vendor console must show and
// clash-check the same open week rather than reporting them closed.
export const MEMBER_DEFAULT_HOURS = WEEKDAYS.map((day) => ({ day, open: true, start: '09:00', end: '18:00' }));



// One entry per weekday, always in WEEKDAYS order — the vendor's inline hours
// editor toggles each day open/closed with its own start/end time.
export function parseHours(value: any): { day: string; open: boolean; start: string; end: string }[] {
  let arr: any[] = [];
  try {
    arr = typeof value === 'string' ? JSON.parse(value) : value;
  } catch {
    arr = [];
  }
  // Unset or malformed → the platform default open week (see above).
  if (!Array.isArray(arr) || arr.length === 0) return MEMBER_DEFAULT_HOURS.map((h) => ({ ...h }));
  const byDay = new Map(arr.filter((e) => e && WEEKDAYS.includes(e.day)).map((e) => [e.day, e]));
  return WEEKDAYS.map((day) => {
    const e = byDay.get(day);
    return {
      day,
      open: Boolean(e?.open),
      start: typeof e?.start === 'string' ? e.start.slice(0, 5) : '08:00',
      end: typeof e?.end === 'string' ? e.end.slice(0, 5) : '18:00',
    };
  });
}

export function fmtTime(t: string): string {
  const [hStr, mStr] = String(t).split(':');
  let h = Number(hStr);
  const m = Number(mStr);
  const suffix = h >= 12 ? 'pm' : 'am';
  h = h % 12 || 12;
  return m ? `${h}:${String(m).padStart(2, '0')}${suffix}` : `${h}${suffix}`;
}



// Card subtitle like "6 days a week, 8am-6pm" when every open day shares the
// same start/end, or a day-by-day rundown when hours vary.
export function hoursSummary(hours: { day: string; open: boolean; start: string; end: string }[]): { daysLabel: string; hoursLabel: string } {
  const open = hours.filter((h) => h.open);
  if (open.length === 0) return { daysLabel: 'Closed', hoursLabel: '' };

  const uniform = open.every((h) => h.start === open[0].start && h.end === open[0].end);
  const hoursLabel = uniform ? `${fmtTime(open[0].start)}-${fmtTime(open[0].end)}` : 'Hours vary by day';

  let daysLabel: string;
  if (open.length === 7) daysLabel = 'Every day';
  else if (open.length === 6) daysLabel = '6 days a week';
  else daysLabel = open.map((h) => WEEKDAY_LABEL[h.day]).join(', ');

  return { daysLabel, hoursLabel };
}
