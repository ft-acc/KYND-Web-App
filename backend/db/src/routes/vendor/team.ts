// team routes for the vendor router.
import { Router } from 'express';
import bcrypt from 'bcryptjs';
import pool from '../../core/db';
import { canSeeVendorMoney, canManageVendorTeam } from '../../core/session';
import { money, sgtDateTime } from '../../core/values';
import { canonicalSkillTags, providerSupportsServices, skillRequirementsForJob } from '../../lib/providerSkills';
import { requireVendorSession, normalizeSgMobile, SG_MOBILE_RE, teamLeaveMap, marketplaceMemberWork, memberConflicts, parseServices, ON_TIME_GRACE_MINUTES, MEMBER_DEFAULT_HOURS, parseHours } from './shared';

export function register(router: Router) {
  // Team roster: the vendor's own workers (service_providers scoped to this
  // vendor_id), same table and fields the admin's own Providers page shows,
  // plus how many jobs this worker has today and whether any of their training
  // certs expire within the next 14 days.
  router.get('/team', async (req, res) => {
    try {
      const session = await requireVendorSession(req, res);
      if (!session) return;
      const vendorId = session.vendorId;
      const isField = session.role === 'vendor_field';
      const canSeeMoney = canSeeVendorMoney(session.role);
      const fieldFilter = isField ? ' AND sp.id = ?' : '';
      const teamParams = isField
        ? [vendorId, vendorId, vendorId, session.providerId || -1]
        : [vendorId, vendorId, vendorId];

      const [rows]: any = await pool.query(
        `SELECT sp.id, sp.name, sp.email, sp.mobile, sp.services, sp.city, sp.status,
              sp.rating, sp.total_jobs, sp.avatar, sp.joined, sp.pay_mode, sp.pay_rate, sp.is_team_lead,
              ((SELECT COUNT(*) FROM jobs j
                 WHERE j.assignee_provider_id = sp.id AND j.vendor_id = ?
                   AND DATE(j.window_start) = CURDATE() AND j.status != 'cancelled')
               + COALESCE(mkt.mkt_today, 0)) AS jobs_today,
              (SELECT MIN(c.expires_at) FROM team_member_certs c
                WHERE c.provider_id = sp.id AND c.expires_at IS NOT NULL
                  AND c.expires_at BETWEEN CURDATE() AND DATE_ADD(CURDATE(), INTERVAL 14 DAY)) AS cert_expiring_at,
              (SELECT COUNT(*) FROM team_member_certs c
                WHERE c.provider_id = sp.id AND c.name LIKE '%kynd%'
                  AND (c.expires_at IS NULL OR c.expires_at >= CURDATE())) AS kynd_trained_count,
              (SELECT j.customer_area FROM jobs j
                WHERE j.assignee_provider_id = sp.id AND j.vendor_id = ? AND j.status = 'in_progress'
                ORDER BY j.window_start LIMIT 1) AS current_job_area
         FROM service_providers sp
         LEFT JOIN (
           SELECT provider_id, COUNT(*) AS mkt_today FROM (
             SELECT COALESCE(o.provider_id, b.provider_id) AS provider_id
               FROM booking_occurrences o
               JOIN bookings b ON b.id = o.booking_id
              WHERE o.status != 'cancelled' AND b.status != 'cancelled' AND b.vendor_id IS NULL
                AND NOT EXISTS (SELECT 1 FROM jobs jx WHERE jx.booking_id = b.id)
                AND DATE(o.scheduled_at) = CURDATE()
             UNION ALL
             SELECT b2.provider_id
               FROM bookings b2
              WHERE b2.schedule <> 'recurring' AND b2.status != 'cancelled' AND b2.vendor_id IS NULL
                AND NOT EXISTS (SELECT 1 FROM jobs jx WHERE jx.booking_id = b2.id)
                AND DATE(b2.scheduled_at) = CURDATE()
           ) m GROUP BY provider_id
         ) mkt ON mkt.provider_id = sp.id
        WHERE sp.vendor_id = ?${fieldFilter}
        ORDER BY sp.name`,
        teamParams
      );

      const leaveByProvider = await teamLeaveMap(vendorId, (rows as any[]).map((r) => r.id));
      const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Singapore' });

      const team = (rows as any[]).map((r) => {
        const leave = leaveByProvider.get(r.id) || [];
        const activeLeave = leave.find((l) => l.startDate <= today && l.endDate >= today) || null;
        return {
          id: r.id,
          name: r.name,
          email: r.email,
          mobile: r.mobile,
          services: parseServices(r.services),
          city: r.city,
          status: r.status,
          payMode: canSeeMoney ? r.pay_mode : null,
          payRate: canSeeMoney ? money(r.pay_rate) : null,
          rating: Number(r.rating) || 0,
          totalJobs: Number(r.total_jobs) || 0,
          avatar: r.avatar,
          joined: r.joined,
          isTeamLead: !!r.is_team_lead,
          jobsToday: Number(r.jobs_today) || 0,
          certExpiringAt: r.cert_expiring_at,
          trainingComplete: Number(r.kynd_trained_count) > 0,
          currentJobArea: r.current_job_area || null,
          leave,
          onLeaveToday: !!activeLeave,
          activeLeave,
        };
      });

      return res.json({ team, canManage: canManageVendorTeam(session.role) });
    } catch (error) {
      console.error('[GET /api/vendor/team]', error);
      return res.status(500).json({ error: 'Failed to load team.' });
    }
  });

  // Add a team member — the same fields as the admin's "Add service provider"
  // form, scoped to this vendor. `vendor_id` links the new worker to this
  // vendor so they never show up in the platform's admin-assigned pool.
  router.post('/team', async (req, res) => {
    try {
      const session = await requireVendorSession(req, res);
      if (!session) return;
      if (!canManageVendorTeam(session.role)) {
        return res.status(403).json({ error: 'Only owners and managers can add team members.' });
      }

      const { name, email, mobile, services, status = 'active', password, isTeamLead } = req.body || {};
      if (!name || !email || !mobile || !Array.isArray(services) || services.length === 0) {
        return res.status(400).json({ error: 'Name, email, mobile and at least one service are required.' });
      }
      const normalizedMobile = normalizeSgMobile(mobile);
      if (!SG_MOBILE_RE.test(normalizedMobile)) {
        return res.status(400).json({ error: 'Enter a valid Singapore mobile: +65 followed by 8 digits starting with 8 or 9.' });
      }

      // Skill tags drive /api/availability + booking auto-assign, so they must
      // be real catalog names — reject anything else instead of storing a tag
      // that can never match a booking.
      const { tags: skillTags, unknown: unknownSkills } = await canonicalSkillTags(services);
      if (unknownSkills.length) {
        return res.status(400).json({
          error: `Unknown ${unknownSkills.length === 1 ? 'service' : 'services'}: ${unknownSkills.join(', ')}. Pick skills from your service categories.`,
        });
      }

      const [vendorRows]: any = await pool.query('SELECT city FROM vendors WHERE id = ?', [session.vendorId]);
      const city = vendorRows?.[0]?.city || 'Singapore';

      const passwordHash = password ? await bcrypt.hash(password, 10) : null;

      const [result]: any = await pool.query(
        `INSERT INTO service_providers (vendor_id, name, email, password_hash, mobile, services, city, status, is_team_lead, working_hours)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [session.vendorId, name, String(email).trim().toLowerCase(), passwordHash, normalizedMobile, JSON.stringify(skillTags), city, status, isTeamLead ? 1 : 0, JSON.stringify(MEMBER_DEFAULT_HOURS)]
      );

      return res.status(201).json({ success: true, id: result.insertId });
    } catch (error: any) {
      if (error?.code === 'ER_DUP_ENTRY') {
        return res.status(409).json({ error: 'A provider with that email already exists.' });
      }
      console.error('[POST /api/vendor/team]', error);
      return res.status(500).json({ error: 'Failed to add team member.' });
    }
  });

  // Update a team member — either just the status (e.g. benching someone
  // without deleting them) or the full editable profile (name/email/mobile/
  // services, from the Team page's "Edit" action). Fields are only touched
  // when present in the body, so a status-only PATCH still works as before.
  router.patch('/team/:id', async (req, res) => {
    try {
      const session = await requireVendorSession(req, res);
      if (!session) return;
      if (!canManageVendorTeam(session.role)) {
        return res.status(403).json({ error: 'Only owners and managers can update team members.' });
      }

      const { name, email, mobile, services, status, password, payMode, payRate, isTeamLead } = req.body || {};
      const fields: string[] = [];
      const params: any[] = [];
      let revokeSessions = false;

      if (isTeamLead !== undefined) {
        fields.push('is_team_lead = ?');
        params.push(isTeamLead ? 1 : 0);
      }
      if (payMode !== undefined) {
        if (!['hour', 'job'].includes(payMode)) {
          return res.status(400).json({ error: 'payMode must be "hour" or "job".' });
        }
        fields.push('pay_mode = ?');
        params.push(payMode);
      }
      if (payRate !== undefined) {
        const rate = Number(payRate);
        if (!Number.isFinite(rate) || rate < 0) {
          return res.status(400).json({ error: 'payRate must be a non-negative number.' });
        }
        fields.push('pay_rate = ?');
        params.push(rate);
      }
      if (status !== undefined) {
        if (!['active', 'inactive', 'busy'].includes(status)) {
          return res.status(400).json({ error: 'Invalid status.' });
        }
        fields.push('status = ?');
        params.push(status);
        revokeSessions = true;
      }
      if (name !== undefined) {
        if (!String(name).trim()) return res.status(400).json({ error: 'Name cannot be empty.' });
        fields.push('name = ?');
        params.push(String(name).trim());
      }
      if (email !== undefined) {
        if (!String(email).trim()) return res.status(400).json({ error: 'Email cannot be empty.' });
        fields.push('email = ?');
        params.push(String(email).trim().toLowerCase());
      }
      if (mobile !== undefined) {
        const normalizedMobile = normalizeSgMobile(mobile);
        if (!SG_MOBILE_RE.test(normalizedMobile)) {
          return res.status(400).json({ error: 'Enter a valid Singapore mobile: +65 followed by 8 digits starting with 8 or 9.' });
        }
        fields.push('mobile = ?');
        params.push(normalizedMobile);
      }
      if (services !== undefined) {
        if (!Array.isArray(services) || services.length === 0) {
          return res.status(400).json({ error: 'At least one service is required.' });
        }
        const { tags: skillTags, unknown: unknownSkills } = await canonicalSkillTags(services);
        if (unknownSkills.length) {
          return res.status(400).json({
            error: `Unknown ${unknownSkills.length === 1 ? 'service' : 'services'}: ${unknownSkills.join(', ')}. Pick skills from your service categories.`,
          });
        }
        fields.push('services = ?');
        params.push(JSON.stringify(skillTags));
      }
      if (password) {
        fields.push('password_hash = ?');
        params.push(await bcrypt.hash(password, 10));
        revokeSessions = true;
      }

      if (revokeSessions) fields.push('session_version = session_version + 1');

      if (fields.length === 0) {
        return res.status(400).json({ error: 'No changes provided.' });
      }

      const [upd]: any = await pool.query(
        `UPDATE service_providers SET ${fields.join(', ')} WHERE id = ? AND vendor_id = ?`,
        [...params, req.params.id, session.vendorId]
      );
      if (upd.affectedRows === 0) {
        return res.status(404).json({ error: 'Team member not found.' });
      }

      return res.json({ success: true });
    } catch (error: any) {
      if (error?.code === 'ER_DUP_ENTRY') {
        return res.status(409).json({ error: 'A provider with that email already exists.' });
      }
      console.error('[PATCH /api/vendor/team/:id]', error);
      return res.status(500).json({ error: 'Failed to update team member.' });
    }
  });

  // Who could cover a slot right now: every active member's leave and job
  // clashes for [at, at + durationMin). Powers the assign pickers' warnings;
  // `at` accepts 'YYYY-MM-DD HH:MM' or ISO-ish 'YYYY-MM-DDTHH:MM'.
  router.get('/team/availability', async (req, res) => {
    try {
      const session = await requireVendorSession(req, res);
      if (!session) return;

      const raw = String(req.query.at || '').trim().replace('T', ' ');
      if (!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}(:\d{2})?$/.test(raw)) {
        return res.status(400).json({ error: 'at must be "YYYY-MM-DD HH:MM".' });
      }
      const windowStart = raw.length === 16 ? `${raw}:00` : raw;
      const durationMin = Math.min(Math.max(Number(req.query.durationMin) || 120, 15), 12 * 60);
      const startMs = new Date(`${windowStart.replace(' ', 'T')}+08:00`).getTime();
      const windowEnd = sgtDateTime(new Date(startMs + durationMin * 60000));
      const day = windowStart.slice(0, 10);
      let verifiedBookingId: number | null = null;
      if (req.query.bookingId) {
        const candidateBookingId = Number(req.query.bookingId);
        if (Number.isInteger(candidateBookingId) && candidateBookingId > 0) {
          const [ownedBookingRows]: any = await pool.query(
            `SELECT b.id
             FROM bookings b
             LEFT JOIN service_providers sp ON sp.id = b.provider_id
            WHERE b.id = ?
              AND (b.vendor_id = ? OR sp.vendor_id = ?
                   OR EXISTS (SELECT 1 FROM jobs j WHERE j.booking_id = b.id AND j.vendor_id = ?)
                   OR EXISTS (SELECT 1 FROM booking_occurrences o JOIN service_providers osp ON osp.id = o.provider_id WHERE o.booking_id = b.id AND osp.vendor_id = ?))
            LIMIT 1`,
            [candidateBookingId, session.vendorId, session.vendorId, session.vendorId, session.vendorId]
          );
          if ((ownedBookingRows as any[])[0]) verifiedBookingId = candidateBookingId;
        }
      }
      const skillRequested = !!(verifiedBookingId || req.query.serviceLabel || req.query.category);
      const skillRequirements = await skillRequirementsForJob({
        booking_id: verifiedBookingId,
        service_label: req.query.serviceLabel,
        category: req.query.category,
        source: skillRequested ? 'kynd' : 'own',
      });

      const [teamRows]: any = await pool.query(
        `SELECT sp.id, sp.name, sp.rating, sp.working_hours, sp.services,
              ((SELECT COUNT(*) FROM jobs j
                 WHERE j.assignee_provider_id = sp.id AND j.vendor_id = ?
                   AND DATE(j.window_start) = ? AND j.status != 'cancelled')
               + COALESCE(mkt.mkt_today, 0)) AS jobs_today
         FROM service_providers sp
         LEFT JOIN (
           SELECT provider_id, COUNT(*) AS mkt_today FROM (
             SELECT COALESCE(o.provider_id, b.provider_id) AS provider_id
               FROM booking_occurrences o
               JOIN bookings b ON b.id = o.booking_id
              WHERE o.status != 'cancelled' AND b.status != 'cancelled' AND b.vendor_id IS NULL
                AND NOT EXISTS (SELECT 1 FROM jobs jx WHERE jx.booking_id = b.id)
                AND DATE(o.scheduled_at) = ?
             UNION ALL
             SELECT b2.provider_id
               FROM bookings b2
              WHERE b2.schedule <> 'recurring' AND b2.status != 'cancelled' AND b2.vendor_id IS NULL
                AND NOT EXISTS (SELECT 1 FROM jobs jx WHERE jx.booking_id = b2.id)
                AND DATE(b2.scheduled_at) = ?
           ) m GROUP BY provider_id
         ) mkt ON mkt.provider_id = sp.id
        WHERE sp.vendor_id = ? AND sp.status = ?
        ORDER BY sp.name`,
        [session.vendorId, day, day, day, session.vendorId, 'active']
      );

      // Outside-hours check: the member's working_hours entry for the slot's
      // weekday must be open and fully cover [startTime, endTime).
      const WEEKDAY_KEYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
      const dayKey = WEEKDAY_KEYS[new Date(`${windowStart.replace(' ', 'T')}+08:00`).getDay()];
      const startTime = windowStart.slice(11, 16);
      const endTime = String(windowEnd).slice(11, 16);

      const members = await Promise.all((teamRows as any[]).map(async (m: any) => {
        const { leave, clashes } = await memberConflicts(session.vendorId, m.id, windowStart, String(windowEnd));
        const hours = parseHours(m.working_hours);
        const todayHours = hours.find((h) => h.day === dayKey);
        const outsideHours = !todayHours || !todayHours.open || startTime < todayHours.start || endTime > todayHours.end;
        const qualified = skillRequirements.length
          ? providerSupportsServices(m, skillRequirements)
          : !skillRequested;
        return {
          id: m.id,
          name: m.name,
          rating: Number(m.rating) || 0,
          jobsToday: Number(m.jobs_today) || 0,
          onLeave: leave.map((l: any) => ({ startDate: l.start_date, endDate: l.end_date, note: l.note })),
          clashes: clashes.map((c: any) => ({ id: c.id, serviceLabel: c.service_label, windowStart: c.window_start, windowEnd: c.window_end })),
          outsideHours,
          qualified,
          available: leave.length === 0 && clashes.length === 0 && !outsideHours,
        };
      }));

      return res.json({ at: windowStart, windowEnd, members });
    } catch (error) {
      console.error('[GET /api/vendor/team/availability]', error);
      return res.status(500).json({ error: 'Failed to check availability.' });
    }
  });

  // One team member's profile page: headline stats (jobs done, on-time %,
  // rating, a rough "busy" utilisation % against their working hours, and the
  // % of their completed jobs that are repeat customers), their working hours,
  // this week's jobs, skills (services) and training certs.
  router.get('/team/:id', async (req, res) => {
    try {
      const session = await requireVendorSession(req, res);
      if (!session) return;
      const vendorId = session.vendorId;
      const memberId = Number(req.params.id);
      if (!Number.isInteger(memberId)) return res.status(404).json({ error: 'Team member not found.' });
      if (session.role === 'vendor_field' && memberId !== session.providerId) {
        return res.status(403).json({ error: 'You can only view your own profile.' });
      }

      const [rows]: any = await pool.query(
        `SELECT id, name, email, mobile, services, city, status, rating, avatar,
              joined, pay_mode, pay_rate, is_team_lead, working_hours
         FROM service_providers WHERE id = ? AND vendor_id = ?`,
        [memberId, vendorId]
      );
      const row = rows?.[0];
      if (!row) return res.status(404).json({ error: 'Team member not found.' });

      const [[jobStats]]: any = await pool.query(
        `SELECT
         COUNT(CASE WHEN status IN ('completed','paid') THEN 1 END) AS jobs_done,
         COUNT(CASE WHEN status IN ('completed','paid') AND started_at IS NOT NULL
                      AND window_start >= DATE_SUB(NOW(), INTERVAL 30 DAY) THEN 1 END) AS on_time_eligible,
         COUNT(CASE WHEN status IN ('completed','paid') AND started_at IS NOT NULL
                      AND window_start >= DATE_SUB(NOW(), INTERVAL 30 DAY)
                      AND started_at <= DATE_ADD(window_start, INTERVAL ? MINUTE) THEN 1 END) AS on_time_hits,
         COALESCE(SUM(CASE WHEN status NOT IN ('cancelled') AND window_start >= DATE_SUB(NOW(), INTERVAL 30 DAY)
                      THEN TIMESTAMPDIFF(MINUTE, window_start, COALESCE(window_end, DATE_ADD(window_start, INTERVAL 2 HOUR))) END), 0) AS busy_minutes_30d
       FROM jobs WHERE vendor_id = ? AND assignee_provider_id = ?`,
        [ON_TIME_GRACE_MINUTES, vendorId, memberId]
      );

      const [[teamOnTime]]: any = await pool.query(
        `SELECT
         COUNT(CASE WHEN status IN ('completed','paid') AND started_at IS NOT NULL
                      AND window_start >= DATE_SUB(NOW(), INTERVAL 30 DAY) THEN 1 END) AS eligible,
         COUNT(CASE WHEN status IN ('completed','paid') AND started_at IS NOT NULL
                      AND window_start >= DATE_SUB(NOW(), INTERVAL 30 DAY)
                      AND started_at <= DATE_ADD(window_start, INTERVAL ? MINUTE) THEN 1 END) AS hits
       FROM jobs WHERE vendor_id = ? AND assignee_provider_id IS NOT NULL`,
        [ON_TIME_GRACE_MINUTES, vendorId]
      );

      const [[repeatStats]]: any = await pool.query(
        `SELECT COUNT(*) AS total, COALESCE(SUM(CASE WHEN rep_count > 1 THEN 1 ELSE 0 END), 0) AS repeat_count
         FROM (
           SELECT customer_phone, COUNT(*) OVER (PARTITION BY customer_phone) AS rep_count
             FROM jobs
            WHERE vendor_id = ? AND assignee_provider_id = ? AND status IN ('completed','paid')
              AND customer_phone IS NOT NULL AND customer_phone != ''
         ) t`,
        [vendorId, memberId]
      );

      const hours = parseHours(row.working_hours);
      const openHoursPerWeek = hours
        .filter((h) => h.open)
        .reduce((sum, h) => {
          const [sh, sm] = h.start.split(':').map(Number);
          const [eh, em] = h.end.split(':').map(Number);
          return sum + Math.max(0, (eh * 60 + em) - (sh * 60 + sm)) / 60;
        }, 0);
      const availableMinutes30d = openHoursPerWeek * 60 * (30 / 7);
      const busyPct = availableMinutes30d > 0
        ? Math.min(100, Math.round((Number(jobStats.busy_minutes_30d) / availableMinutes30d) * 100))
        : null;

      const onTimeEligible = Number(jobStats.on_time_eligible) || 0;
      const onTimePct = onTimeEligible > 0 ? Math.round((Number(jobStats.on_time_hits) / onTimeEligible) * 100) : null;
      const teamOnTimePct = Number(teamOnTime.eligible) > 0
        ? Math.round((Number(teamOnTime.hits) / Number(teamOnTime.eligible)) * 100)
        : null;

      const repeatTotal = Number(repeatStats.total) || 0;
      const repeatPct = repeatTotal > 0 ? Math.round((Number(repeatStats.repeat_count) / repeatTotal) * 100) : null;

      // Recent + upcoming jobs, not strictly "this week" — a two-week window
      // either side of today covers what's actually useful on a profile page
      // (a just-paid-out job from last week, what's in progress now, what's next).
      const [recentJobs]: any = await pool.query(
        `SELECT id, service_label, customer_name, customer_area, status, window_start, window_end,
              issue_type, issue_resolved_at
         FROM jobs
        WHERE vendor_id = ? AND assignee_provider_id = ? AND status != 'cancelled'
          AND window_start >= DATE_SUB(CURDATE(), INTERVAL 14 DAY)
          AND window_start < DATE_ADD(CURDATE(), INTERVAL 14 DAY)
        ORDER BY window_start
        LIMIT 8`,
        [vendorId, memberId]
      );

      // Marketplace visits for the same ±14-day window — they never reach the
      // `jobs` table, so without this the member's Jobs card looks empty even
      // while they hold Kynd bookings (see the merge in GET /jobs).
      const memberDayStart = new Date(`${new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Singapore' })}T00:00:00+08:00`).getTime();
      const mktVisits = await marketplaceMemberWork(vendorId, {
        providerIds: [memberId],
        from: String(sgtDateTime(new Date(memberDayStart - 14 * 86400000))),
        to: String(sgtDateTime(new Date(memberDayStart + 14 * 86400000))),
      });
      const memberJobs = [
        ...(recentJobs as any[]).map((j) => ({
          id: j.id,
          serviceLabel: j.service_label,
          customerName: j.customer_name,
          customerArea: j.customer_area,
          status: j.issue_type && !j.issue_resolved_at ? 'issue' : j.status,
          windowStart: j.window_start,
          windowEnd: j.window_end,
        })),
        ...mktVisits.map((v) => ({
          id: v.id,
          serviceLabel: v.serviceLabel,
          customerName: v.customerName,
          customerArea: v.customerArea,
          status: v.status,
          windowStart: v.windowStart,
          windowEnd: v.windowEnd,
        })),
      ]
        .sort((a, b) => new Date(a.windowStart || 0).getTime() - new Date(b.windowStart || 0).getTime())
        .slice(0, 8);

      const [[mktDone]]: any = await pool.query(
        `SELECT (SELECT COUNT(*) FROM bookings b
                 WHERE b.provider_id = ? AND b.schedule <> 'recurring' AND b.status = 'completed'
                   AND b.vendor_id IS NULL
                   AND NOT EXISTS (SELECT 1 FROM jobs jx WHERE jx.booking_id = b.id))
            + (SELECT COUNT(*) FROM booking_occurrences o
                 JOIN bookings b2 ON b2.id = o.booking_id
                 WHERE COALESCE(o.provider_id, b2.provider_id) = ? AND o.status = 'completed'
                   AND b2.vendor_id IS NULL
                   AND NOT EXISTS (SELECT 1 FROM jobs jx WHERE jx.booking_id = b2.id)) AS cnt`,
        [memberId, memberId]
      );

      // Same "late" definition as the Home page's needs-attention alerts
      // (assigned, slot already started, nobody's marked it in progress yet),
      // scoped to this one member so their profile can surface it directly.
      const [lateRows]: any = await pool.query(
        `SELECT id, service_label, customer_name, customer_area, window_start,
              TIMESTAMPDIFF(MINUTE, window_start, NOW()) AS late_minutes
         FROM jobs
        WHERE vendor_id = ? AND assignee_provider_id = ? AND status = 'assigned' AND window_start < NOW()
        ORDER BY late_minutes DESC
        LIMIT 1`,
        [vendorId, memberId]
      );
      const lateJob = (lateRows as any[])[0]
        ? {
            id: lateRows[0].id,
            lateMinutes: Number(lateRows[0].late_minutes),
            customerName: lateRows[0].customer_name,
            customerArea: lateRows[0].customer_area,
            windowStart: lateRows[0].window_start,
          }
        : null;

      const [certs]: any = await pool.query(
        `SELECT id, name, issued_at, expires_at FROM team_member_certs WHERE provider_id = ? ORDER BY expires_at IS NULL, expires_at, name`,
        [memberId]
      );
      const todaySgt = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Singapore' });
      const trainingComplete = (certs as any[]).some((c) =>
        /kynd/i.test(c.name) && (!c.expires_at || c.expires_at >= todaySgt)
      );

      const leaveByProvider = await teamLeaveMap(vendorId, [memberId]);
      const services = parseServices(row.services);

      return res.json({
        member: {
          id: row.id,
          name: row.name,
          email: row.email,
          mobile: row.mobile,
          city: row.city,
          status: row.status,
          roleTitle: services[0] || 'Team member',
          isTeamLead: !!row.is_team_lead,
          avatar: row.avatar,
          joined: row.joined,
          payMode: canSeeVendorMoney(session.role) ? row.pay_mode : null,
          payRate: canSeeVendorMoney(session.role) ? money(row.pay_rate) : null,
        },
        stats: {
          jobsDone: (Number(jobStats.jobs_done) || 0) + (Number(mktDone?.cnt) || 0),
          onTimePct,
          teamOnTimePct,
          rating: Number(row.rating) || 0,
          busyPct,
          repeatPct,
        },
        workingHours: hours,
        jobs: memberJobs,
        lateJob,
        skills: services,
        certifications: (certs as any[]).map((c) => ({
          id: c.id,
          name: c.name,
          issuedAt: c.issued_at,
          expiresAt: c.expires_at,
        })),
        trainingComplete,
        leave: leaveByProvider.get(memberId) || [],
        canManage: canManageVendorTeam(session.role),
      });
    } catch (error) {
      console.error('[GET /api/vendor/team/:id]', error);
      return res.status(500).json({ error: 'Failed to load team member.' });
    }
  });

  // Log leave for a member — inclusive SGT dates, e.g. a week's family trip or
  // a single MC day. Dates in the past are pointless, so only spans ending
  // today-or-later are accepted.
  router.post('/team/:id/leave', async (req, res) => {
    try {
      const session = await requireVendorSession(req, res);
      if (!session) return;
      if (!canManageVendorTeam(session.role)) {
        return res.status(403).json({ error: 'Only owners and managers can log leave.' });
      }

      const { startDate, endDate, note } = req.body || {};
      if (!/^\d{4}-\d{2}-\d{2}$/.test(String(startDate)) || !/^\d{4}-\d{2}-\d{2}$/.test(String(endDate))) {
        return res.status(400).json({ error: 'startDate and endDate must be YYYY-MM-DD.' });
      }
      if (endDate < startDate) {
        return res.status(400).json({ error: 'endDate cannot be before startDate.' });
      }
      const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Singapore' });
      if (endDate < today) {
        return res.status(400).json({ error: 'That leave period has already passed.' });
      }
      if ((new Date(`${endDate}T00:00:00`).getTime() - new Date(`${startDate}T00:00:00`).getTime()) > 180 * 86400000) {
        return res.status(400).json({ error: 'Leave is capped at 180 days — split longer breaks up.' });
      }

      const [providerRows]: any = await pool.query(
        'SELECT id FROM service_providers WHERE id = ? AND vendor_id = ?',
        [req.params.id, session.vendorId]
      );
      if (!(providerRows as any[])[0]) {
        return res.status(404).json({ error: 'Team member not found.' });
      }

      const [result]: any = await pool.query(
        'INSERT INTO team_member_leave (vendor_id, provider_id, start_date, end_date, note) VALUES (?, ?, ?, ?, ?)',
        [session.vendorId, req.params.id, startDate, endDate, String(note || '').trim().slice(0, 160)]
      );

      return res.status(201).json({ success: true, id: result.insertId });
    } catch (error) {
      console.error('[POST /api/vendor/team/:id/leave]', error);
      return res.status(500).json({ error: 'Failed to save leave.' });
    }
  });

  router.delete('/team/:id/leave/:leaveId', async (req, res) => {
    try {
      const session = await requireVendorSession(req, res);
      if (!session) return;
      if (!canManageVendorTeam(session.role)) {
        return res.status(403).json({ error: 'Only owners and managers can remove leave.' });
      }

      const [result]: any = await pool.query(
        'DELETE FROM team_member_leave WHERE id = ? AND provider_id = ? AND vendor_id = ?',
        [req.params.leaveId, req.params.id, session.vendorId]
      );
      if (result.affectedRows === 0) {
        return res.status(404).json({ error: 'Leave entry not found.' });
      }
      return res.json({ success: true });
    } catch (error) {
      console.error('[DELETE /api/vendor/team/:id/leave/:leaveId]', error);
      return res.status(500).json({ error: 'Failed to remove leave.' });
    }
  });
}
