// jobs routes for the vendor router.
import { Router } from 'express';
import type { PoolConnection } from 'mysql2/promise';
import pool from '../../core/db';
import { canSeeVendorMoney, canManageVendorTeam } from '../../core/session';
import { money, sgtDateTime } from '../../core/values';
import { validateImageUpload, optimizePhotoUpload } from '../../lib/imageUpload';
import { providerSupportsServices, skillRequirementsForJob } from '../../lib/providerSkills';
import { topUpOccurrences } from '../../lib/occurrences';
import { recordVendorCompletion, VendorPricingError } from '../../lib/vendorFinance';
import { awardReferralRewardOnCompletion } from '../../lib/referrals';
import { claimLockedVendorOffer, lockVendorOffer } from '../../lib/vendorOffers';
import { uploadJobPhoto, requireVendorSession, normalizeSgMobile, SG_MOBILE_RE, catalogDurationHours, jobSkillState, quickAddCategoryTags, checklistTemplate, fieldScopedJob, teamLeaveMap, parseItemDuration, marketplaceMemberWork, memberConflicts, mktPaths, marketplaceVisitStatus, loadMarketplaceVisit, ensureVisitWork, marketplaceMessage, loadOwnedJob, JOB_STATUS_FLOW, JOB_STATUS_TIMESTAMP, parseHours } from './shared';

export function register(router: Router) {
  /* Offer inbox deferred until the multi-vendor stage. Keep handlers for later.
  // Offer inbox: everything Kynd has offered this vendor, split into open
  // (still actionable) and closed (accepted / declined / expired / taken) so
  // the frontend can render the waiting list and the history in one fetch.
  // Least-loaded active team member for an offer's window, plus a heads-up if
  // they're actually on leave or double-booked that day — shown so the vendor
  // can decide with eyes open rather than the suggestion silently vanishing
  // (unlike the Home "unassigned job" alert, which only ever suggests someone
  // who's free).
  async function suggestForOffer(vendorId: any, skillRequirements: string[][], windowStart: string, windowEnd: string | null) {
    const [rows]: any = await pool.query(
      `SELECT sp.id, sp.name, sp.rating, sp.services,
              (SELECT COUNT(*) FROM jobs j
                WHERE j.assignee_provider_id = sp.id AND j.status NOT IN ('completed', 'paid', 'cancelled')) AS load_count
         FROM service_providers sp
        WHERE sp.vendor_id = ? AND sp.status = 'active'
        ORDER BY load_count ASC, sp.name ASC
        LIMIT 20`,
      [vendorId]
    );
    const candidate = (rows as any[]).find((m: any) => providerSupportsServices(m, skillRequirements));
    if (!candidate) return null;

    const end = windowEnd || sgtDateTime(new Date(new Date(`${String(windowStart).replace(' ', 'T')}+08:00`).getTime() + 2 * 3600000));
    const { leave, clashes } = await memberConflicts(vendorId, candidate.id, String(windowStart), String(end));
    let clashNote: string | null = null;
    if (leave.length > 0) {
      const l = leave[0];
      clashNote = `On leave ${l.start_date === l.end_date ? l.start_date : `${l.start_date} – ${l.end_date}`}`;
    } else if (clashes.length > 0) {
      const c = clashes[0];
      clashNote = `${c.service_label} ${String(c.window_start).slice(11, 16)}–${String(c.window_end || '').slice(11, 16)}`;
    }

    return { id: candidate.id, name: candidate.name, rating: Number(candidate.rating) || 0, clashNote };
  }

  router.get('/offers', async (req, res) => {
    try {
      const session = await requireVendorSession(req, res);
      if (!session) return;

      const [rows]: any = await pool.query(
        `SELECT o.id, o.booking_id, o.service_label, o.category, o.area, o.window_start, o.window_end,
                o.price, o.fee_pct, o.status, o.decline_reason, o.expires_at,
                TIMESTAMPDIFF(MINUTE, NOW(), o.expires_at) AS expires_in_minutes,
                b.notes, sp.vendor_id AS holder_vendor_id
           FROM offers o
           LEFT JOIN bookings b ON b.id = o.booking_id
           LEFT JOIN service_providers sp ON sp.id = b.provider_id
          WHERE o.vendor_id = ?
          ORDER BY o.expires_at DESC
          LIMIT 50`,
        [session.vendorId]
      );

      const open: any[] = [];
      const closed: any[] = [];
      for (const r of rows as any[]) {
        // An offer whose expiry has passed reads as expired even if nothing has
        // swept its status yet (the expiry cron is a later phase).
        const stillOpen = r.status === 'open' && Number(r.expires_in_minutes) > 0;
        const skillRequirements = await skillRequirementsForJob({ ...r, source: 'kynd' });
        const item = {
          id: r.id,
          bookingId: r.booking_id,
          serviceLabel: r.service_label,
          category: r.category,
          area: r.area,
          windowStart: r.window_start,
          windowEnd: r.window_end,
          notes: r.notes || null,
          suggested: stillOpen ? await suggestForOffer(session.vendorId, skillRequirements, r.window_start, r.window_end) : null,
          price: money(r.price),
          feePct: Number(r.fee_pct) || 0,
          status: stillOpen ? 'open' : r.status === 'open' ? 'expired' : r.status,
          expiresAt: r.expires_at,
          expiresInMinutes: Math.max(0, Number(r.expires_in_minutes) || 0),
          declineReason: r.decline_reason,
          // True when the marketplace pool holds the booking through one of
          // this vendor's own members — the offer lapsing then means "already
          // with your team", not "offered to another partner".
          heldByTeam: r.holder_vendor_id != null
            && Number(r.holder_vendor_id) === Number(session.vendorId),
        };
        (stillOpen ? open : closed).push(item);
      }
      open.sort((a, b) => new Date(a.expiresAt).getTime() - new Date(b.expiresAt).getTime());

      const categories = [...new Set([...open, ...closed].map((o) => o.category).filter(Boolean))];

      return res.json({ open, closed, categories });
    } catch (error) {
      console.error('[GET /api/vendor/offers]', error);
      return res.status(500).json({ error: 'Failed to load offers.' });
    }
  });

  // Accept an offer: marks it accepted and creates the vendor-side job in one
  // transaction. The conditional UPDATE is the race guard — if two seats accept
  // at once, or it expired a second ago, the loser gets a 409 instead of a job.
  // "Accept and assign": accepting an offer optionally takes the suggested (or
  // any other) team member straight into the job in one step. Still a simple
  // direct assign, not the leave/clash-checked flow those other endpoints use —
  // the vendor already saw any clash note on the offer card before accepting.
  router.post('/offers/:id/accept', async (req, res) => {
    const conn = await pool.getConnection();
    try {
      const session = await requireVendorSession(req, res);
      if (!session) return;

      await conn.beginTransaction();
      const lockedOffer = await lockVendorOffer(conn, session.vendorId, req.params.id);
      if (lockedOffer.state === 'not_found') {
        await conn.rollback();
        return res.status(404).json({ error: 'Offer not found.' });
      }

      // A retried request after a successful commit is idempotent. Sibling
      // offers closed by the winner remain conflicts, not successful accepts.
      if (lockedOffer.state === 'accepted') {
        await conn.commit();
        return res.json({ success: true, jobId: lockedOffer.jobId });
      }
      if (lockedOffer.state !== 'open') {
        await conn.rollback();
        return res.status(409).json({ error: 'This offer is no longer available.' });
      }
      const offer = lockedOffer.offer;

      let assigneeId: number | null = null;
      const requestedAssignee = req.body?.assigneeId;
      if (requestedAssignee) {
        const [memberRows]: any = await conn.query(
          'SELECT id, name, services FROM service_providers WHERE id = ? AND vendor_id = ? AND status = ?',
          [requestedAssignee, session.vendorId, 'active']
        );
        const provider = (memberRows as any[])[0];
        if (!provider) {
          await conn.rollback();
          return res.status(400).json({ error: 'That worker is not on your team.' });
        }
        const skill = await jobSkillState({ ...offer, source: 'kynd' }, provider, conn);
        if (!skill.qualified) {
          await conn.rollback();
          return res.status(400).json({ error: `${provider.name} does not have the skill required for '${offer.service_label}'.` });
        }
        assigneeId = Number(requestedAssignee);
      }

      if (!await claimLockedVendorOffer(conn, offer)) {
        await conn.rollback();
        return res.status(409).json({ error: 'This offer is no longer available.' });
      }

      // Same source as the marketplace path (`notifyProviderAssignment`) and
      // the vendor's own direct-book flow (`vendor-services.ts`): the original
      // booking's own contact fields, not a placeholder.
      let customerName = 'Kynd customer';
      let customerPhone: string | null = null;
      let customerAddress: string | null = null;
      let customerArea: string | null = offer.area;
      let previousProviderId: number | null = null;
      if (offer.booking_id) {
        const [bookingRows]: any = await conn.query(
          `SELECT provider_id, contact_name, contact_phone, contact_address, contact_area
             FROM bookings WHERE id = ? FOR UPDATE`,
          [offer.booking_id]
        );
        const booking = bookingRows?.[0];
        if (booking) {
          previousProviderId = booking.provider_id || null;
          customerName = booking.contact_name || customerName;
          customerPhone = booking.contact_phone || null;
          customerAddress = booking.contact_address || null;
          customerArea = booking.contact_area || customerArea;
        }
      }

      const net = money(Number(offer.price));
      const [jobRes]: any = await conn.query(
        `INSERT INTO jobs (vendor_id, offer_id, booking_id, source, status, assignee_provider_id,
                           customer_name, customer_phone, customer_address, customer_area,
                           service_label, category, window_start, window_end, gross, fee_pct, net)
         VALUES (?, ?, ?, 'kynd', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          session.vendorId, offer.id, offer.booking_id, assigneeId ? 'assigned' : 'accepted', assigneeId,
          customerName, customerPhone, customerAddress, customerArea, offer.service_label, offer.category,
          offer.window_start, offer.window_end, offer.price, 0, net,
        ]
      );

      // Claim the booking for this vendor so the legacy marketplace path (auto
      // assignment at creation, manual admin assignment, the dispatch-due cron
      // and the missed-job sweep) recognises it is now owned by this job and
      // stops dispatching/notifying in parallel. Any marketplace provider slot
      // already held for it is released — their calendar frees up and their
      // job count is corrected — since this vendor's team now does the work.
      if (offer.booking_id) {
        await conn.query(
          `UPDATE bookings
              SET vendor_id = ?, vendor_job_id = ?, provider_id = NULL, assigned_at = NULL
            WHERE id = ?`,
          [session.vendorId, jobRes.insertId, offer.booking_id]
        );

        // Recurring series keep the released provider on each upcoming visit —
        // clear those too or clash checks treat that worker as busy on slots
        // this vendor's team now owns. (Dispatch and the missed sweep already
        // skip the whole booking via b.vendor_id.)
        await conn.query(
          `UPDATE booking_occurrences SET provider_id = NULL
            WHERE booking_id = ? AND status = 'upcoming'`,
          [offer.booking_id]
        );

        if (previousProviderId) {
          await conn.query(
            'UPDATE service_providers SET total_jobs = GREATEST(total_jobs - 1, 0) WHERE id = ?',
            [previousProviderId]
          );
        }
      }

      await conn.commit();

      return res.json({ success: true, jobId: jobRes.insertId });
    } catch (error) {
      try { await conn.rollback(); } catch { } // Already rolled back.
      console.error('[POST /api/vendor/offers/:id/accept]', error);
      return res.status(500).json({ error: 'Failed to accept offer.' });
    } finally {
      conn.release();
    }
  });

  router.post('/offers/:id/decline', async (req, res) => {
    try {
      const session = await requireVendorSession(req, res);
      if (!session) return;

      const reason = typeof req.body?.reason === 'string' ? req.body.reason.slice(0, 255) : null;
      const [upd]: any = await pool.query(
        `UPDATE offers SET status = 'declined', decline_reason = ?
          WHERE id = ? AND vendor_id = ? AND status = 'open'`,
        [reason, req.params.id, session.vendorId]
      );
      if (upd.affectedRows === 0) {
        return res.status(404).json({ error: 'Offer not found or already closed.' });
      }

      return res.json({ success: true });
    } catch (error) {
      console.error('[POST /api/vendor/offers/:id/decline]', error);
      return res.status(500).json({ error: 'Failed to decline offer.' });
    }
  });

  */

  // Jobs list page: the vendor's non-cancelled jobs (recent past + future) plus
  // the metadata the page and the quick-add modal need — the active team roster
  // with their upcoming windows (for client-side clash flags in the "Assign to"
  // picker) and the service labels this vendor has used before with a typical
  // duration for each.
  router.get('/jobs', async (req, res) => {
    try {
      const session = await requireVendorSession(req, res);
      if (!session) return;
      const vendorId = session.vendorId;

      const isField = session.role === 'vendor_field';
      const canSeeMoney = canSeeVendorMoney(session.role);
      const jobWhereField = isField ? ' AND j.assignee_provider_id = ?' : '';
      const jobParams = isField ? [vendorId, session.providerId || -1] : [vendorId];
      const [jobRows]: any = await pool.query(
        `SELECT j.id, j.status, j.source, j.service_label, j.category,
              j.window_start, j.window_end, j.customer_name, j.customer_area,
              j.customer_phone, j.customer_address, j.gross, j.net,
              j.issue_type, j.issue_resolved_at,
              sp.id AS assignee_id, sp.name AS assignee_name
         FROM jobs j
         LEFT JOIN service_providers sp ON sp.id = j.assignee_provider_id
        WHERE j.vendor_id = ? AND j.status != 'cancelled'${jobWhereField}
          AND j.window_start >= DATE_SUB(CURDATE(), INTERVAL 30 DAY)
        ORDER BY j.window_start ASC
        LIMIT 300`,
        jobParams
      );
      const jobs: any[] = (jobRows as any[]).map((j) => {
        const startsSoon = j.window_start && new Date(`${String(j.window_start).replace(' ', 'T')}+08:00`).getTime() - Date.now() < 4 * 3600000;
        const showPhone = !isField || j.status === 'in_progress' || startsSoon;
        return {
          id: j.id,
          status: j.status,
          source: j.source,
          serviceLabel: j.service_label,
          category: j.category,
          windowStart: j.window_start,
          windowEnd: j.window_end,
          customerName: j.customer_name,
          customerArea: j.customer_area,
          customerPhone: showPhone ? j.customer_phone : null,
          customerAddress: j.customer_address,
          gross: canSeeMoney ? money(j.gross) : null,
          net: canSeeMoney ? money(j.net) : null,
          hasIssue: !!j.issue_type && !j.issue_resolved_at,
          assignee: j.assignee_id ? { id: j.assignee_id, name: j.assignee_name } : null,
        };
      });

      // Marketplace bookings: catalog bookings auto-matched (by POST /api/bookings'
      // provider scoring, independent of this vendor) to one of this vendor's own
      // team members. These never create a `jobs` row, so without this they were
      // invisible here even though the vendor's own worker is doing the visit.
      const marketplaceJobs = await marketplaceMemberWork(vendorId, {
        from: sgtDateTime(new Date(Date.now() - 30 * 86400000))!,
        to: '9999-12-31 23:59:59',
        providerIds: session.role === 'vendor_field' ? [session.providerId || -1] : undefined,
      });
      jobs.push(...marketplaceJobs.map(j => ({ ...j, category: null, hasIssue: false })));
      jobs.sort((a, b) => new Date(a.windowStart || 0).getTime() - new Date(b.windowStart || 0).getTime());

      const [teamRows]: any = await pool.query(
        `SELECT id, name, services, working_hours FROM service_providers
        WHERE vendor_id = ? AND status = 'active'
        ORDER BY name`,
        [vendorId]
      );
      const [windowRows]: any = await pool.query(
        `SELECT assignee_provider_id AS provider_id, window_start, window_end
         FROM jobs
        WHERE vendor_id = ? AND assignee_provider_id IS NOT NULL
          AND status NOT IN ('cancelled', 'completed', 'paid')
          AND window_start >= CURDATE()
        ORDER BY window_start`,
        [vendorId]
      );
      const windowsByProvider = new Map<number, any[]>();
      for (const w of windowRows as any[]) {
        if (!windowsByProvider.has(w.provider_id)) windowsByProvider.set(w.provider_id, []);
        windowsByProvider.get(w.provider_id)!.push({ start: w.window_start, end: w.window_end });
      }
      const leaveByProvider = await teamLeaveMap(vendorId, (teamRows as any[]).map((m: any) => m.id));
      const team = (teamRows as any[]).map((m) => ({
        id: m.id,
        name: m.name,
        services: (() => {
          try {
            const parsed = typeof m.services === 'string' ? JSON.parse(m.services) : m.services;
            return Array.isArray(parsed) ? parsed : [];
          } catch { return []; }
        })(),
        bookedWindows: windowsByProvider.get(m.id) || [],
        leave: leaveByProvider.get(m.id) || [],
        workingHours: parseHours(m.working_hours),
      }));

      const [serviceRows]: any = await pool.query(
        `SELECT service_label, category,
              ROUND(AVG(TIMESTAMPDIFF(MINUTE, window_start, COALESCE(window_end, DATE_ADD(window_start, INTERVAL 2 HOUR)))) / 60, 1) AS hours
         FROM jobs
        WHERE vendor_id = ?
        GROUP BY service_label, category
        ORDER BY COUNT(*) DESC, service_label
        LIMIT 40`,
        [vendorId]
      );
      // Every catalog service under the vendor's non-rejected categories, so
      // Quick Add can offer a real dropdown per category chip. The chips carry
      // top-level category names ("Beauty Services"), so `category` here is the
      // parent catalog_categories name; the subcategory name still feeds skill
      // tags since members are tagged at subcategory/service level.
      const [catalogRows]: any = await pool.query(
        `SELECT s.name AS service_label, s.duration, i.price,
              sc.name AS subcategory, cc.name AS category
         FROM vendor_service_category_items i
         JOIN vendor_service_categories vc ON vc.id = i.vendor_category_id
         JOIN catalog_services s ON s.id = i.catalog_service_id
         JOIN catalog_subcategories sc ON sc.id = vc.subcategory_id
         JOIN catalog_categories cc ON cc.id = sc.category_id
        WHERE vc.vendor_id = ? AND vc.status != 'rejected'
        ORDER BY cc.name, sc.name, s.name`,
        [vendorId]
      );
      // label|category (top-level) -> vendor's approved price, also used to
      // price past job labels whose category matches the chip name.
      const catalogPriceMap = new Map<string, number | null>();
      for (const row of catalogRows as any[]) {
        catalogPriceMap.set(`${row.service_label}|${row.category || ''}`, row.price != null ? Number(row.price) : null);
      }
      const seen = new Set<string>();
      const services: any[] = [];
      const pushService = (entry: any) => {
        const key = `${entry.label}|${entry.category || ''}`.toLowerCase();
        if (seen.has(key)) return;
        seen.add(key);
        services.push(entry);
      };
      for (const row of catalogRows as any[]) {
        const tags = [row.service_label, row.subcategory, row.category]
          .map((t: any) => String(t || '').trim())
          .filter((t, i, all) => t && all.findIndex((x) => x.toLowerCase() === t.toLowerCase()) === i);
        pushService({
          label: row.service_label,
          category: row.category,
          hours: catalogDurationHours(row.duration),
          skillTags: tags,
          price: row.price != null ? Number(row.price) : null,
        });
      }
      // Labels the vendor has used on past jobs stay available too — custom
      // work that isn't in the catalog still resolves its skill check here.
      for (const s of serviceRows as any[]) {
        const requirements = await skillRequirementsForJob(
          { service_label: s.service_label, category: s.category, source: 'own' }
        );
        const priceKey = `${s.service_label}|${s.category || ''}`;
        pushService({
          label: s.service_label,
          category: s.category,
          hours: Number(s.hours) || 2,
          skillTags: requirements[0] || [],
          price: catalogPriceMap.get(priceKey) ?? null,
        });
      }

      const visibleJobs = canSeeVendorMoney(session.role) ? jobs
        : jobs.map((job) => ({ ...job, gross: null, net: null }));
      const categoryTags = await quickAddCategoryTags(vendorId, [
        ...(jobRows as any[]).map((r: any) => r.category),
        ...(serviceRows as any[]).map((s: any) => s.category),
      ]);
      return res.json({ jobs: visibleJobs, team, services, categoryTags });
    } catch (error) {
      console.error('[GET /api/vendor/jobs]', error);
      return res.status(500).json({ error: 'Failed to load jobs.' });
    }
  });

  // Quick-add: a job for the vendor's own customer (source 'own', no Kynd fee).
  // The vendor supplies the SGT wall-clock day + start time; we store them
  // verbatim since DATETIME columns are already SGT wall-clock.
  router.post('/jobs', async (req, res) => {
    try {
      const session = await requireVendorSession(req, res);
      if (!session) return;
      if (!canManageVendorTeam(session.role)) {
        return res.status(403).json({ error: 'Only owners and managers can create jobs.' });
      }

      const { customerName, phone, address, serviceLabel, category, date, start, durationHours, price, assigneeId, force } = req.body || {};
      if (!customerName || !serviceLabel || !date || !start) {
        return res.status(400).json({ error: 'Customer name, service, day and start time are required.' });
      }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(start)) {
        return res.status(400).json({ error: 'Day must be YYYY-MM-DD and start must be HH:MM.' });
      }
      const mobile = phone ? normalizeSgMobile(phone) : null;
      if (mobile && !SG_MOBILE_RE.test(mobile)) {
        return res.status(400).json({ error: 'Enter a valid Singapore mobile: +65 followed by 8 digits starting with 8 or 9.' });
      }
      const hours = Math.min(Math.max(Number(durationHours) || 2, 0.5), 12);
      const gross = Math.max(0, Number(price) || 0);

      let assignee: number | null = null;
      if (assigneeId) {
        const [p]: any = await pool.query(
          'SELECT id, name, services FROM service_providers WHERE id = ? AND vendor_id = ? AND status = ?',
          [assigneeId, session.vendorId, 'active']
        );
        const provider = (p as any[])[0];
        if (!provider) {
          return res.status(400).json({ error: 'That worker is not on your team.' });
        }
        const skill = await jobSkillState({ service_label: serviceLabel, category, source: 'own' }, provider);
        if (skill.checked && !skill.qualified) {
          return res.status(400).json({ error: `${provider.name} does not have the skill required for '${serviceLabel}'.` });
        }
        assignee = Number(assigneeId);
      }

      const windowStart = `${date} ${start}:00`;

      // Same advisory conflict check as PATCH /jobs/:id/assign — flag leave or
      // overlapping work; the form resubmits with `force` when deliberate.
      if (assignee && !force) {
        const startMs = new Date(`${windowStart.replace(' ', 'T')}+08:00`).getTime();
        const windowEnd = sgtDateTime(new Date(startMs + hours * 3600000));
        const { leave, clashes } = await memberConflicts(session.vendorId, assignee, windowStart, String(windowEnd));
        if (leave.length > 0 || clashes.length > 0) {
          const [nameRow]: any = await pool.query('SELECT name FROM service_providers WHERE id = ?', [assignee]);
          const reasons: string[] = [];
          for (const l of leave) {
            const span = l.start_date === l.end_date ? l.start_date : `${l.start_date} – ${l.end_date}`;
            reasons.push(`on leave ${span}${l.note ? ` (${l.note})` : ''}`);
          }
          for (const c of clashes.slice(0, 3)) {
            reasons.push(`already has '${c.service_label}' at ${String(c.window_start).slice(11, 16)}`);
          }
          return res.status(409).json({
            error: `${nameRow?.[0]?.name || 'That worker'} ${reasons.join(' and ')}. Assign anyway?`,
            conflicts: {
              onLeave: leave.map((l: any) => ({ startDate: l.start_date, endDate: l.end_date, note: l.note })),
              clashes: clashes.map((c: any) => ({ id: c.id, serviceLabel: c.service_label, windowStart: c.window_start, windowEnd: c.window_end })),
            },
          });
        }
      }

      const [result]: any = await pool.query(
        `INSERT INTO jobs (vendor_id, source, status, assignee_provider_id,
                         customer_name, customer_phone, customer_address,
                         service_label, category, window_start, window_end,
                         gross, fee_pct, net)
       VALUES (?, 'own', ?, ?, ?, ?, ?, ?, ?, ?, DATE_ADD(?, INTERVAL ? MINUTE), ?, 0, ?)`,
        [
          session.vendorId, assignee ? 'assigned' : 'accepted', assignee,
          customerName, mobile, address || null,
          serviceLabel, category || null, windowStart, windowStart, Math.round(hours * 60),
          gross, gross,
        ]
      );

      return res.json({ success: true, jobId: result.insertId });
    } catch (error) {
      console.error('[POST /api/vendor/jobs]', error);
      return res.status(500).json({ error: 'Failed to add job.' });
    }
  });

  // Quick-assign action used from the "Needs attention" unassigned-job alert.
  router.patch('/jobs/:id/assign', async (req, res) => {
    try {
      const session = await requireVendorSession(req, res);
      if (!session) return;
      if (!canManageVendorTeam(session.role)) {
        return res.status(403).json({ error: 'Only owners and managers can reassign jobs.' });
      }

      const { providerId, force } = req.body || {};
      if (!providerId) {
        return res.status(400).json({ error: 'providerId is required.' });
      }

      const [jobRows]: any = await pool.query(
        `SELECT id, vendor_id, source, booking_id, category, status, service_label,
              window_start, window_end, assignee_provider_id
         FROM jobs WHERE id = ?`,
        [req.params.id]
      );
      const job = (jobRows as any[])[0];
      if (!job || Number(job.vendor_id) !== Number(session.vendorId)) {
        return res.status(404).json({ error: 'Job not found.' });
      }
      if (!['accepted', 'assigned'].includes(job.status)) {
        return res.status(409).json({ error: 'Only jobs that have not started can be reassigned.' });
      }

      const [providerRows]: any = await pool.query(
        'SELECT id, name, services FROM service_providers WHERE id = ? AND vendor_id = ? AND status = ?',
        [providerId, session.vendorId, 'active']
      );
      const provider = (providerRows as any[])[0];
      if (!provider) {
        return res.status(400).json({ error: 'That worker is not available on your team.' });
      }
      const skill = await jobSkillState(job, provider);
      if (skill.checked && !skill.qualified) {
        return res.status(400).json({ error: `${provider.name} does not have the skill required for '${job.service_label}'.` });
      }

      // Advisory check: leave spanning the job's day, or another open job that
      // overlaps the window. The client warns first and resubmits with
      // `force: true` when the owner really wants to assign anyway — leave is
      // never a hard block because the owner can arrange cover themselves.
      if (!force && job.window_start && Number(job.assignee_provider_id) !== Number(providerId)) {
        const windowEnd = job.window_end
          || sgtDateTime(new Date(new Date(`${String(job.window_start).replace(' ', 'T')}+08:00`).getTime() + 2 * 3600000));
        const { leave, clashes } = await memberConflicts(
          session.vendorId, providerId, String(job.window_start), String(windowEnd), job.id
        );
        if (leave.length > 0 || clashes.length > 0) {
          const reasons: string[] = [];
          for (const l of leave) {
            const span = l.start_date === l.end_date ? l.start_date : `${l.start_date} – ${l.end_date}`;
            reasons.push(`on leave ${span}${l.note ? ` (${l.note})` : ''}`);
          }
          for (const c of clashes.slice(0, 3)) {
            reasons.push(`already has '${c.service_label}' at ${String(c.window_start).slice(11, 16)}`);
          }
          return res.status(409).json({
            error: `${provider.name} ${reasons.join(' and ')}. Assign anyway?`,
            conflicts: {
              onLeave: leave.map((l: any) => ({ startDate: l.start_date, endDate: l.end_date, note: l.note })),
              clashes: clashes.map((c: any) => ({ id: c.id, serviceLabel: c.service_label, windowStart: c.window_start, windowEnd: c.window_end })),
            },
          });
        }
      }

      const nextStatus = job.status === 'accepted' ? 'assigned' : job.status;
      await pool.query(
        'UPDATE jobs SET assignee_provider_id = ?, status = ? WHERE id = ?',
        [providerId, nextStatus, req.params.id]
      );

      return res.json({ success: true, status: nextStatus });
    } catch (error) {
      console.error('[PATCH /api/vendor/jobs/:id/assign]', error);
      return res.status(500).json({ error: 'Failed to assign job.' });
    }
  });

  router.get(mktPaths(), async (req, res) => {
    try {
      const session = await requireVendorSession(req, res);
      if (!session) return;

      const b = await loadMarketplaceVisit(session, req.params);
      if (!b) return res.status(404).json({ error: 'Job not found.' });

      let serviceLabel = 'Service';
      let category: string | null = null;
      let durationMin = 60;
      try {
        const items = typeof b.items === 'string' ? JSON.parse(b.items) : b.items;
        if (Array.isArray(items) && items.length > 0) {
          durationMin = items.reduce((s: number, it: any) => s + parseItemDuration(it?.duration) * (Number(it?.qty) || 1), 0) || 60;
          serviceLabel = items.map((it: any) => it.name || it.serviceName || 'Service').join(', ');
          const catalogIds = items.map((it: any) => Number(it?.catalogId)).filter((n: number) => Number.isInteger(n) && n > 0);
          if (catalogIds.length) {
            const [catRows]: any = await pool.query(
              `SELECT c.name FROM catalog_services s JOIN catalog_categories c ON c.id = s.category_id
              WHERE s.id IN (?) ORDER BY FIELD(s.id, ?) LIMIT 1`,
              [catalogIds, catalogIds]
            );
            category = catRows[0]?.name || null;
          }
        }
      } catch { /* empty */ }

      // Same lazy checklist seeding as GET /jobs/:id, keyed on the visit row.
      const workId = await ensureVisitWork(b);
      const [countRows]: any = await pool.query(
        'SELECT COUNT(*) AS cnt FROM booking_visit_checklist_items WHERE visit_work_id = ?',
        [workId]
      );
      if (Number(countRows[0]?.cnt) === 0) {
        const template = checklistTemplate(category);
        await pool.query(
          `INSERT INTO booking_visit_checklist_items (visit_work_id, label, position) VALUES ${template.map(() => '(?, ?, ?)').join(', ')}`,
          template.flatMap((label, i) => [workId, label, i])
        );
      }
      const [checklistRows]: any = await pool.query(
        'SELECT id, label, done FROM booking_visit_checklist_items WHERE visit_work_id = ? ORDER BY position',
        [workId]
      );
      const [photoRows]: any = await pool.query(
        `SELECT vp.id, i.filename, vp.created_at
         FROM booking_visit_photos vp
         JOIN images i ON i.id = vp.image_id
        WHERE vp.visit_work_id = ?
        ORDER BY vp.created_at DESC`,
        [workId]
      );
      // Real customer chat: the booking's `messages` thread, which the
      // storefront and provider app read too. Left unread here so the assigned
      // worker still sees new customer messages in their own app.
      const [messageRows]: any = await pool.query(
        'SELECT id, sender_type, content, created_at FROM messages WHERE booking_id = ? ORDER BY created_at ASC',
        [b.id]
      );

      const canSeeMoney = canSeeVendorMoney(session.role);
      const isField = session.role === 'vendor_field';
      const mktStatus = b.status === 'completed' && b.payout_id ? 'paid' : marketplaceVisitStatus(b.status, b.started_at);
      const mktStartsSoon = b.scheduled_at && new Date(`${String(b.scheduled_at).replace(' ', 'T')}+08:00`).getTime() - Date.now() < 4 * 3600000;
      const showMktPhone = !isField || mktStatus === 'in_progress' || mktStartsSoon;
      const mktKey = req.params.occurrenceId ? `mkt-${b.id}-${req.params.occurrenceId}` : `mkt-${b.id}`;
      const job = {
        id: mktKey,
        bookingId: b.id,
        occurrenceId: req.params.occurrenceId ? Number(req.params.occurrenceId) : null,
        schedule: b.schedule,
        status: mktStatus,
        source: 'marketplace',
        serviceLabel,
        category,
        windowStart: b.scheduled_at,
        windowEnd: sgtDateTime(new Date(new Date(`${String(b.scheduled_at).replace(' ', 'T')}+08:00`).getTime() + durationMin * 60000)) || null,
        customerName: b.contact_name,
        customerPhone: showMktPhone ? b.contact_phone : null,
        customerPhoneMasked: !showMktPhone && !!b.contact_phone,
        customerAddress: b.contact_address,
        customerArea: b.contact_area,
        gross: canSeeMoney && b.vendor_gross != null ? money(b.vendor_gross) : null,
        net: canSeeMoney && b.vendor_net != null ? money(b.vendor_net) : null,
        pricingPending: b.vendor_net == null,
        issueType: null,
        issueNote: null,
        hasIssue: false,
        assignee: { id: b.assignee_id, name: b.assignee_name, mobile: b.assignee_mobile, rating: Number(b.assignee_rating) || 0 },
        bookingRef: b.booking_id,
        startedAt: b.started_at,
        completedAt: null,
        paidAt: null,
        createdAt: null,
        lateMinutes: null,
        notes: b.notes || '',
        customerNotes: b.customer_notes || null,
        checklist: (checklistRows as any[]).map((c) => ({ id: c.id, label: c.label, done: !!c.done })),
        photos: (photoRows as any[]).map((p) => ({ id: p.id, url: `/api/vendor/jobs/${mktKey}/photos/${p.id}`, createdAt: p.created_at })),
        messages: (messageRows as any[]).map(marketplaceMessage),
        canMessage: ['upcoming', 'completed'].includes(b.booking_status),
      };

      return res.json({ job, team: [], canSeeMoney, canManageTeam: canManageVendorTeam(session.role) });
    } catch (error) {
      console.error('[GET /api/vendor/jobs/mkt-:bookingId]', error);
      return res.status(500).json({ error: 'Failed to load job.' });
    }
  });

  router.patch(mktPaths('/checklist/:itemId'), async (req, res) => {
    try {
      const session = await requireVendorSession(req, res);
      if (!session) return;
      const visit = await loadMarketplaceVisit(session, req.params);
      if (!visit?.visit_work_id) return res.status(404).json({ error: 'Job not found.' });

      const done = !!req.body?.done;
      const [result]: any = await pool.query(
        'UPDATE booking_visit_checklist_items SET done = ? WHERE id = ? AND visit_work_id = ?',
        [done, req.params.itemId, visit.visit_work_id]
      );
      if (!result.affectedRows) return res.status(404).json({ error: 'Checklist item not found.' });
      return res.json({ success: true, done });
    } catch (error) {
      console.error('[PATCH /api/vendor/jobs/mkt-:bookingId/checklist/:itemId]', error);
      return res.status(500).json({ error: 'Failed to update checklist item.' });
    }
  });

  router.post(mktPaths('/photos'), uploadJobPhoto, async (req, res) => {
    try {
      const session = await requireVendorSession(req, res);
      if (!session) return;
      const visit = await loadMarketplaceVisit(session, req.params);
      if (!visit) return res.status(404).json({ error: 'Job not found.' });

      const file = (req as any).file;
      if (!file) return res.status(400).json({ error: 'No photo provided.' });
      const image = validateImageUpload(file.buffer, file.mimetype, file.originalname);
      if (!image) return res.status(400).json({ error: 'Photo content does not match its file type.' });
      const stored = await optimizePhotoUpload(file.buffer, image.mime, image.extension);

      const workId = await ensureVisitWork(visit);
      const filename = `visit-${visit.id}-${visit.occurrenceKey}-${Date.now()}${stored.extension}`;
      const [imageResult]: any = await pool.query(
        'INSERT INTO images (filename, mime_type, data, size_bytes) VALUES (?, ?, ?, ?)',
        [filename, stored.mime, stored.buffer, stored.size]
      );
      const [photoResult]: any = await pool.query(
        'INSERT INTO booking_visit_photos (visit_work_id, image_id) VALUES (?, ?)',
        [workId, imageResult.insertId]
      );
      const mktKey = req.params.occurrenceId ? `mkt-${visit.id}-${req.params.occurrenceId}` : `mkt-${visit.id}`;
      return res.status(201).json({ photo: { id: photoResult.insertId, url: `/api/vendor/jobs/${mktKey}/photos/${photoResult.insertId}` } });
    } catch (error: any) {
      console.error('[POST /api/vendor/jobs/mkt-:bookingId/photos]', error);
      if (error?.code === 'ER_NET_PACKET_TOO_LARGE') {
        return res.status(413).json({ error: 'Photo is too large for the database.' });
      }
      return res.status(500).json({ error: 'Failed to upload photo.' });
    }
  });

  router.get(mktPaths('/photos/:photoId'), async (req, res) => {
    try {
      const session = await requireVendorSession(req, res);
      if (!session) return;
      const visit = await loadMarketplaceVisit(session, req.params);
      if (!visit?.visit_work_id) return res.status(404).end();

      const [rows]: any = await pool.query(
        `SELECT i.mime_type, i.data
         FROM booking_visit_photos vp
         JOIN images i ON i.id = vp.image_id
        WHERE vp.id = ? AND vp.visit_work_id = ?
        LIMIT 1`,
        [req.params.photoId, visit.visit_work_id]
      );
      const row = (rows as any[])[0];
      if (!row) return res.status(404).end();
      res.setHeader('Content-Type', row.mime_type);
      res.setHeader('Content-Length', String(row.data.length));
      res.setHeader('Cache-Control', 'private, max-age=3600');
      return res.send(row.data);
    } catch (error) {
      console.error('[GET /api/vendor/jobs/mkt-:bookingId/photos/:photoId]', error);
      return res.status(500).json({ error: 'Failed to load photo.' });
    }
  });

  // Sent into the booking's customer chat on behalf of the visit's assigned
  // worker, so the customer sees it from the provider they booked with.
  router.post(mktPaths('/messages'), async (req, res) => {
    try {
      const session = await requireVendorSession(req, res);
      if (!session) return;
      const visit = await loadMarketplaceVisit(session, req.params);
      if (!visit) return res.status(404).json({ error: 'Job not found.' });
      if (!['upcoming', 'completed'].includes(visit.booking_status)) {
        return res.status(400).json({ error: 'Messaging is only available for upcoming or completed bookings.' });
      }

      const body = typeof req.body?.body === 'string' ? req.body.body.trim().slice(0, 2000) : '';
      if (!body) return res.status(400).json({ error: 'Message can\'t be empty.' });

      const [result]: any = await pool.query(
        'INSERT INTO messages (booking_id, sender_type, sender_id, content, created_at) VALUES (?, ?, ?, ?, ?)',
        [visit.id, 'provider', visit.assignee_id, body, sgtDateTime(new Date())]
      );
      const [rows]: any = await pool.query(
        'SELECT id, sender_type, content, created_at FROM messages WHERE id = ?',
        [result.insertId]
      );
      return res.status(201).json({ message: marketplaceMessage(rows[0]) });
    } catch (error) {
      console.error('[POST /api/vendor/jobs/mkt-:bookingId/messages]', error);
      return res.status(500).json({ error: 'Failed to send message.' });
    }
  });

  router.patch(mktPaths('/notes'), async (req, res) => {
    try {
      const session = await requireVendorSession(req, res);
      if (!session) return;
      const visit = await loadMarketplaceVisit(session, req.params);
      if (!visit) return res.status(404).json({ error: 'Job not found.' });

      const notes = typeof req.body?.notes === 'string' ? req.body.notes.trim().slice(0, 5000) : '';
      const workId = await ensureVisitWork(visit);
      await pool.query('UPDATE booking_visit_work SET notes = ? WHERE id = ?', [notes || null, workId]);
      return res.json({ success: true, notes });
    } catch (error) {
      console.error('[PATCH /api/vendor/jobs/mkt-:bookingId/notes]', error);
      return res.status(500).json({ error: 'Failed to save notes.' });
    }
  });

  // Start/complete a marketplace visit. Starting only stamps the vendor-side
  // work row; completing closes the booking (single) or that occurrence
  // (recurring) exactly like the provider app does — vendor finance completion,
  // an audit entry in bookings.history and a series top-up.
  router.patch(mktPaths('/status'), async (req, res) => {
    let db: PoolConnection | null = null;
    try {
      const session = await requireVendorSession(req, res);
      if (!session) return;
      const next = String(req.body?.status || '');
      if (!['in_progress', 'completed'].includes(next)) {
        return res.status(400).json({ error: `A KYND visit can't move to '${next}'.` });
      }

      const visit = await loadMarketplaceVisit(session, req.params);
      if (!visit) return res.status(404).json({ error: 'Job not found.' });
      if (visit.schedule === 'recurring' && !visit.occurrence_id) {
        return res.status(400).json({ error: 'Open a specific visit of this recurring booking.' });
      }
      const current = marketplaceVisitStatus(visit.status, visit.started_at);
      if ((next === 'in_progress' && current !== 'assigned') || (next === 'completed' && current !== 'in_progress')) {
        return res.status(400).json({ error: `A '${current}' visit can't move to '${next}'.` });
      }

      if (next === 'in_progress') {
        const workId = await ensureVisitWork(visit);
        await pool.query('UPDATE booking_visit_work SET started_at = COALESCE(started_at, NOW()) WHERE id = ?', [workId]);
        return res.json({ success: true, status: next });
      }

      db = await pool.getConnection();
      await db.beginTransaction();
      await db.query('SELECT id FROM bookings WHERE id = ? FOR UPDATE', [visit.id]);
      // Recheck under the lock: an admin may have reassigned or closed it.
      const locked = await loadMarketplaceVisit(session, req.params, db);
      if (
        !locked || locked.status !== 'upcoming' || locked.booking_status !== 'upcoming'
        || !Number(locked.is_due) || Number(locked.assignee_id) !== Number(visit.assignee_id)
      ) {
        await db.rollback();
        return res.status(409).json({ error: 'This visit is future, closed, or changed. Refresh and try again.' });
      }
      const entry = JSON.stringify({
        at: sgtDateTime(new Date()),
        type: locked.occurrence_id ? 'completed' : 'status',
        by: 'vendor',
        note: locked.occurrence_id
          ? `Marked visit #${locked.seq} completed by ${session.role}`
          : `Marked completed by ${session.role}`,
      });
      await recordVendorCompletion(db, Number(locked.id), locked.occurrenceKey, true);
      if (locked.occurrence_id) {
        const [updated]: any = await db.query(
          "UPDATE booking_occurrences SET status = 'completed', completed_at = NOW() WHERE id = ? AND status = 'upcoming' AND scheduled_at <= NOW()",
          [locked.occurrence_id]
        );
        if (!updated.affectedRows) {
          await db.rollback();
          return res.status(409).json({ error: 'Only a due upcoming visit can be completed.' });
        }
        await db.query(
          "UPDATE bookings SET history = JSON_ARRAY_APPEND(COALESCE(history, JSON_ARRAY()), '$', JSON_EXTRACT(?, '$')) WHERE id = ?",
          [entry, locked.id]
        );
      } else {
        const [updated]: any = await db.query(
          `UPDATE bookings
            SET status = 'completed', cancelled_by = NULL, cancelled_at = NULL, cancel_reason = NULL,
                history = JSON_ARRAY_APPEND(COALESCE(history, JSON_ARRAY()), '$', JSON_EXTRACT(?, '$'))
          WHERE id = ? AND status = 'upcoming' AND scheduled_at <= NOW()`,
          [entry, locked.id]
        );
        if (!updated.affectedRows) {
          await db.rollback();
          return res.status(409).json({ error: 'Only a due upcoming visit can be completed.' });
        }
      }
      await db.commit();

      await awardReferralRewardOnCompletion(Number(locked.id), pool);

      if (locked.occurrence_id) {
        await topUpOccurrences(Number(locked.id)).catch((err) => console.error('[vendor mkt complete] top-up failed', err));
      }
      return res.json({ success: true, status: next });
    } catch (error) {
      if (db) await db.rollback();
      if (error instanceof VendorPricingError) return res.status(error.status).json({ error: error.message });
      console.error('[PATCH /api/vendor/jobs/mkt-:bookingId/status]', error);
      return res.status(500).json({ error: 'Failed to update visit status.' });
    } finally {
      db?.release();
    }
  });

  router.get('/jobs/:id', async (req, res) => {
    try {
      const session = await requireVendorSession(req, res);
      if (!session) return;
      if (!/^\d+$/.test(String(req.params.id))) {
        return res.status(404).json({ error: 'Job not found.' });
      }

      const [rows]: any = await pool.query(
        `SELECT j.*, sp.name AS assignee_name, sp.mobile AS assignee_mobile,
              sp.rating AS assignee_rating, sp.services AS assignee_services,
              b.booking_id AS booking_ref,
              TIMESTAMPDIFF(MINUTE, j.window_start, NOW()) AS late_minutes
         FROM jobs j
         LEFT JOIN service_providers sp ON sp.id = j.assignee_provider_id
         LEFT JOIN bookings b ON b.id = j.booking_id
        WHERE j.id = ? AND j.vendor_id = ?`,
        [req.params.id, session.vendorId]
      );
      const j = (rows as any[])[0];
      if (!j || !fieldScopedJob(session, j)) {
        return res.status(404).json({ error: 'Job not found.' });
      }

      // Field seats get the customer's phone only close to the visit (the job
      // has started or the window opens within 4h) — plan §6 "customer card
      // (phone masked from field until near start)".
      const isField = session.role === 'vendor_field';
      const startsSoon = j.window_start && new Date(`${String(j.window_start).replace(' ', 'T')}+08:00`).getTime() - Date.now() < 4 * 3600000;
      const showPhone = !isField || j.status === 'in_progress' || startsSoon;

      const canSeeMoney = canSeeVendorMoney(session.role);

      // Seed the checklist from a built-in template the first time this job is
      // opened — jobs created before this feature shipped have no rows yet.
      const [checklistCountRows]: any = await pool.query(
        'SELECT COUNT(*) AS cnt FROM job_checklist_items WHERE job_id = ?',
        [j.id]
      );
      if (Number((checklistCountRows as any[])[0]?.cnt) === 0) {
        const template = checklistTemplate(j.category);
        await pool.query(
          `INSERT INTO job_checklist_items (job_id, label, position) VALUES ${template.map(() => '(?, ?, ?)').join(', ')}`,
          template.flatMap((label, i) => [j.id, label, i])
        );
      }
      const [checklistRows]: any = await pool.query(
        'SELECT id, label, done FROM job_checklist_items WHERE job_id = ? ORDER BY position',
        [j.id]
      );
      const checklist = (checklistRows as any[]).map((c) => ({ id: c.id, label: c.label, done: !!c.done }));

      const [photoRows]: any = await pool.query(
        `SELECT jp.id, i.filename, jp.created_at
         FROM job_photos jp
         JOIN images i ON i.id = jp.image_id
        WHERE jp.job_id = ?
        ORDER BY jp.created_at DESC`,
        [j.id]
      );
      const photos = (photoRows as any[]).map((p) => ({
        id: p.id,
        url: `/api/vendor/jobs/${j.id}/photos/${p.id}`,
        createdAt: p.created_at,
      }));

      const [messageRows]: any = await pool.query(
        'SELECT id, sender_type, body, created_at FROM job_messages WHERE job_id = ? ORDER BY created_at ASC',
        [j.id]
      );
      const messages = (messageRows as any[]).map((m) => ({ id: m.id, senderType: m.sender_type, body: m.body, createdAt: m.created_at }));

      const skillRequirements = await skillRequirementsForJob(j);
      const requiredSkills = [...new Set(skillRequirements.flat())];
      const skillChecked = skillRequirements.length > 0 || (j.source === 'kynd' && Number(j.booking_id) > 0);
      const assigneeSkill = j.assignee_provider_id
        ? await jobSkillState(j, { services: j.assignee_services })
        : null;

      const job = {
        id: j.id,
        status: j.status,
        source: j.source,
        serviceLabel: j.service_label,
        category: j.category,
        windowStart: j.window_start,
        windowEnd: j.window_end,
        customerName: j.customer_name,
        customerPhone: showPhone ? j.customer_phone : null,
        customerPhoneMasked: !showPhone && !!j.customer_phone,
        customerAddress: j.customer_address,
        customerArea: j.customer_area,
        gross: canSeeMoney ? money(j.gross) : null,
        net: canSeeMoney ? money(j.net) : null,
        issueType: j.issue_resolved_at ? null : j.issue_type,
        issueNote: j.issue_resolved_at ? null : j.issue_note,
        hasIssue: !!j.issue_type && !j.issue_resolved_at,
        assignee: j.assignee_provider_id
          ? {
            id: j.assignee_provider_id,
            name: j.assignee_name,
            mobile: j.assignee_mobile,
            rating: Number(j.assignee_rating) || 0,
            qualified: assigneeSkill?.qualified !== false,
          }
          : null,
        skillChecked,
        requiredSkills,
        bookingId: j.booking_id ?? null,
        bookingRef: j.booking_ref,
        startedAt: j.started_at,
        completedAt: j.completed_at,
        paidAt: j.paid_at,
        createdAt: j.created_at,
        // Past its window but not yet started — same condition as the Home
        // "Needs attention" late_start alert.
        lateMinutes: (j.status === 'assigned' || j.status === 'accepted') && Number(j.late_minutes) > 0 ? Number(j.late_minutes) : null,
        notes: j.notes || '',
        checklist,
        photos,
        messages,
      };

      const [teamRows]: any = await pool.query(
        'SELECT id, name, services FROM service_providers WHERE vendor_id = ? AND status = ? ORDER BY name',
        [session.vendorId, 'active']
      );
      // The assign pickers flag clashes client-side, so the roster ships each
      // member's upcoming job windows and leave spans (same shape as GET /jobs).
      const ids = (teamRows as any[]).map((m: any) => m.id);
      const [windowRows]: any = await pool.query(
        `SELECT assignee_provider_id AS provider_id, window_start, window_end
         FROM jobs
        WHERE vendor_id = ? AND assignee_provider_id IN (?) AND id != ?
          AND status NOT IN ('cancelled', 'completed', 'paid')
          AND window_start >= CURDATE()
        ORDER BY window_start`,
        [session.vendorId, ids.length ? ids : [-1], req.params.id]
      );
      const windowsByProvider = new Map<number, any[]>();
      for (const w of windowRows as any[]) {
        if (!windowsByProvider.has(w.provider_id)) windowsByProvider.set(w.provider_id, []);
        windowsByProvider.get(w.provider_id)!.push({ start: w.window_start, end: w.window_end });
      }
      const leaveByProvider = await teamLeaveMap(session.vendorId, ids);
      const team = (teamRows as any[]).map((m: any) => {
        let services: string[] = [];
        try {
          const parsed = typeof m.services === 'string' ? JSON.parse(m.services) : m.services;
          if (Array.isArray(parsed)) services = parsed;
        } catch { /* keep an empty list */ }
        return {
          id: m.id,
          name: m.name,
          services,
          qualified: skillRequirements.length
            ? providerSupportsServices(m, skillRequirements)
            : !(j.source === 'kynd' && Number(j.booking_id) > 0),
          bookedWindows: windowsByProvider.get(m.id) || [],
          leave: leaveByProvider.get(m.id) || [],
        };
      });

      const categoryTags = await quickAddCategoryTags(session.vendorId, [j.category]);
      return res.json({
        job,
        team,
        canSeeMoney,
        canManageTeam: canManageVendorTeam(session.role),
        categoryTags,
      });
    } catch (error) {
      console.error('[GET /api/vendor/jobs/:id]', error);
      return res.status(500).json({ error: 'Failed to load job.' });
    }
  });

  // Toggle one checklist item done/not done.
  router.patch('/jobs/:id/checklist/:itemId', async (req, res) => {
    try {
      const session = await requireVendorSession(req, res);
      if (!session) return;
      const job = await loadOwnedJob(session, req.params.id);
      if (!job) return res.status(404).json({ error: 'Job not found.' });

      const done = !!req.body?.done;
      const [result]: any = await pool.query(
        'UPDATE job_checklist_items SET done = ? WHERE id = ? AND job_id = ?',
        [done, req.params.itemId, req.params.id]
      );
      if (!result.affectedRows) return res.status(404).json({ error: 'Checklist item not found.' });

      return res.json({ success: true, done });
    } catch (error) {
      console.error('[PATCH /api/vendor/jobs/:id/checklist/:itemId]', error);
      return res.status(500).json({ error: 'Failed to update checklist item.' });
    }
  });

  // Add an on-site photo. Bytes land in `images` (same table admin artwork
  // uploads use), job_photos just links the job to that row.
  router.post('/jobs/:id/photos', uploadJobPhoto, async (req, res) => {
    try {
      const session = await requireVendorSession(req, res);
      if (!session) return;
      const job = await loadOwnedJob(session, req.params.id);
      if (!job) return res.status(404).json({ error: 'Job not found.' });

      const file = (req as any).file;
      if (!file) return res.status(400).json({ error: 'No photo provided.' });
      const image = validateImageUpload(file.buffer, file.mimetype, file.originalname);
      if (!image) return res.status(400).json({ error: 'Photo content does not match its file type.' });
      const stored = await optimizePhotoUpload(file.buffer, image.mime, image.extension);

      const filename = `job-${req.params.id}-${Date.now()}${stored.extension}`;
      const [imageResult]: any = await pool.query(
        'INSERT INTO images (filename, mime_type, data, size_bytes) VALUES (?, ?, ?, ?)',
        [filename, stored.mime, stored.buffer, stored.size]
      );
      const [photoResult]: any = await pool.query(
        'INSERT INTO job_photos (job_id, image_id) VALUES (?, ?)',
        [req.params.id, imageResult.insertId]
      );

      return res.status(201).json({ photo: { id: photoResult.insertId, url: `/api/vendor/jobs/${req.params.id}/photos/${photoResult.insertId}` } });
    } catch (error: any) {
      console.error('[POST /api/vendor/jobs/:id/photos]', error);
      if (error?.code === 'ER_NET_PACKET_TOO_LARGE') {
        return res.status(413).json({ error: 'Photo is too large for the database.' });
      }
      return res.status(500).json({ error: 'Failed to upload photo.' });
    }
  });

  router.get('/jobs/:id/photos/:photoId', async (req, res) => {
    try {
      const session = await requireVendorSession(req, res);
      if (!session) return;
      const job = await loadOwnedJob(session, req.params.id);
      if (!job) return res.status(404).end();

      const [rows]: any = await pool.query(
        `SELECT i.mime_type, i.data
         FROM job_photos jp
         JOIN images i ON i.id = jp.image_id
        WHERE jp.id = ? AND jp.job_id = ?
        LIMIT 1`,
        [req.params.photoId, req.params.id]
      );
      const row = (rows as any[])[0];
      if (!row) return res.status(404).end();
      res.setHeader('Content-Type', row.mime_type);
      res.setHeader('Content-Length', String(row.data.length));
      res.setHeader('Cache-Control', 'private, max-age=3600');
      return res.send(row.data);
    } catch (error) {
      console.error('[GET /api/vendor/jobs/:id/photos/:photoId]', error);
      return res.status(500).json({ error: 'Failed to load photo.' });
    }
  });

  router.delete('/jobs/:id/photos/:photoId', async (req, res) => {
    try {
      const session = await requireVendorSession(req, res);
      if (!session) return;
      const job = await loadOwnedJob(session, req.params.id);
      if (!job) return res.status(404).json({ error: 'Job not found.' });

      const [rows]: any = await pool.query(
        'SELECT image_id FROM job_photos WHERE id = ? AND job_id = ?',
        [req.params.photoId, req.params.id]
      );
      const photo = (rows as any[])[0];
      if (!photo) return res.status(404).json({ error: 'Photo not found.' });

      await pool.query('DELETE FROM job_photos WHERE id = ?', [req.params.photoId]);
      await pool.query('DELETE FROM images WHERE id = ?', [photo.image_id]);

      return res.json({ success: true });
    } catch (error) {
      console.error('[DELETE /api/vendor/jobs/:id/photos/:photoId]', error);
      return res.status(500).json({ error: 'Failed to delete photo.' });
    }
  });

  // Vendor-side message to the customer — stands in for the "Kynd customer
  // chat" thread; there's no customer-facing reply path for this yet.
  router.post('/jobs/:id/messages', async (req, res) => {
    try {
      const session = await requireVendorSession(req, res);
      if (!session) return;
      const job = await loadOwnedJob(session, req.params.id);
      if (!job) return res.status(404).json({ error: 'Job not found.' });

      const body = typeof req.body?.body === 'string' ? req.body.body.trim().slice(0, 2000) : '';
      if (!body) return res.status(400).json({ error: 'Message can\'t be empty.' });

      const [result]: any = await pool.query(
        'INSERT INTO job_messages (job_id, sender_type, sender_id, body) VALUES (?, ?, ?, ?)',
        [req.params.id, 'vendor', session.id, body]
      );
      const [newRows]: any = await pool.query(
        'SELECT id, sender_type, body, created_at FROM job_messages WHERE id = ?',
        [result.insertId]
      );
      const m = (newRows as any[])[0];
      return res.status(201).json({ message: { id: m.id, senderType: m.sender_type, body: m.body, createdAt: m.created_at } });
    } catch (error) {
      console.error('[POST /api/vendor/jobs/:id/messages]', error);
      return res.status(500).json({ error: 'Failed to send message.' });
    }
  });

  router.patch('/jobs/:id/notes', async (req, res) => {
    try {
      const session = await requireVendorSession(req, res);
      if (!session) return;
      const job = await loadOwnedJob(session, req.params.id);
      if (!job) return res.status(404).json({ error: 'Job not found.' });

      const notes = typeof req.body?.notes === 'string' ? req.body.notes.trim().slice(0, 5000) : '';
      await pool.query('UPDATE jobs SET notes = ? WHERE id = ?', [notes || null, req.params.id]);
      return res.json({ success: true, notes });
    } catch (error) {
      console.error('[PATCH /api/vendor/jobs/:id/notes]', error);
      return res.status(500).json({ error: 'Failed to save notes.' });
    }
  });

  // Advance/cancel a job. Field seats may start + complete their own jobs but
  // can't cancel or touch payment; 'paid' is owner-only since it's a money
  // action (canSeeVendorMoney, same rule as the /money endpoints).
  router.patch('/jobs/:id/status', async (req, res) => {
    try {
      const session = await requireVendorSession(req, res);
      if (!session) return;

      const next = String(req.body?.status || '');
      const [rows]: any = await pool.query(
        `SELECT j.id, j.vendor_id, j.status, j.assignee_provider_id, j.source,
              j.booking_id, j.service_label, j.category, sp.name AS assignee_name,
              sp.services AS assignee_services
         FROM jobs j
         LEFT JOIN service_providers sp ON sp.id = j.assignee_provider_id
        WHERE j.id = ?`,
        [req.params.id]
      );
      const job = (rows as any[])[0];
      if (!job || Number(job.vendor_id) !== Number(session.vendorId) || !fieldScopedJob(session, job)) {
        return res.status(404).json({ error: 'Job not found.' });
      }

      const allowed = JOB_STATUS_FLOW[job.status] || [];
      if (!allowed.includes(next)) {
        return res.status(400).json({ error: `A '${job.status}' job can't move to '${next}'.` });
      }
      if (next === 'in_progress') {
        if (!job.assignee_provider_id) {
          return res.status(400).json({ error: 'Assign a worker before starting this job.' });
        }
        const skill = await jobSkillState(job, { services: job.assignee_services });
        if (skill.checked && !skill.qualified) {
          return res.status(409).json({ error: `${job.assignee_name || 'The assigned worker'} does not have the skill required for '${job.service_label}'. Reassign this job before starting it.` });
        }
      }
      if (next === 'paid' && !canSeeVendorMoney(session.role)) {
        return res.status(403).json({ error: 'Only the owner can mark a job paid.' });
      }
      if (next === 'cancelled' && session.role === 'vendor_field') {
        return res.status(403).json({ error: 'Field seats can\'t cancel jobs — contact your manager.' });
      }

      const tsCol = JOB_STATUS_TIMESTAMP[next];
      await pool.query(
        `UPDATE jobs SET status = ?${tsCol ? `, ${tsCol} = NOW()` : ''} WHERE id = ?`,
        [next, req.params.id]
      );

      return res.json({ success: true, status: next });
    } catch (error) {
      console.error('[PATCH /api/vendor/jobs/:id/status]', error);
      return res.status(500).json({ error: 'Failed to update job status.' });
    }
  });

  // Flag a job with an issue (late start, customer complaint, …) or resolve the
  // flag. Flagging overwrites any previously resolved flag; resolving stamps
  // issue_resolved_at so GET /jobs stops surfacing it in the Issues column.
  router.patch('/jobs/:id/issue', async (req, res) => {
    try {
      const session = await requireVendorSession(req, res);
      if (!session) return;

      const [rows]: any = await pool.query(
        'SELECT id, vendor_id, status, assignee_provider_id FROM jobs WHERE id = ?',
        [req.params.id]
      );
      const job = (rows as any[])[0];
      if (!job || Number(job.vendor_id) !== Number(session.vendorId) || !fieldScopedJob(session, job)) {
        return res.status(404).json({ error: 'Job not found.' });
      }
      if (job.status === 'cancelled') {
        return res.status(400).json({ error: 'This job is cancelled.' });
      }

      if (req.body?.resolve) {
        await pool.query('UPDATE jobs SET issue_resolved_at = NOW() WHERE id = ?', [req.params.id]);
        return res.json({ success: true, resolved: true });
      }

      const issueType = String(req.body?.issueType || '').trim().slice(0, 50);
      if (!issueType) {
        return res.status(400).json({ error: 'issueType is required.' });
      }
      const note = typeof req.body?.note === 'string' ? req.body.note.trim().slice(0, 255) : null;
      await pool.query(
        'UPDATE jobs SET issue_type = ?, issue_note = ?, issue_resolved_at = NULL WHERE id = ?',
        [issueType, note || null, req.params.id]
      );

      return res.json({ success: true, resolved: false });
    } catch (error) {
      console.error('[PATCH /api/vendor/jobs/:id/issue]', error);
      return res.status(500).json({ error: 'Failed to update the issue flag.' });
    }
  });
}
