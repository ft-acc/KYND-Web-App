// home routes for the vendor router.
import { Router } from 'express';
import pool from '../../core/db';
import { canSeeVendorMoney, canManageVendorTeam } from '../../core/session';
import { money, sgtDateTime } from '../../core/values';
import { requireVendorSession, jobSkillState, marketplaceMemberWork } from './shared';

export function register(router: Router) {
  // Aggregated payload for the Home screen: greeting context, prioritised
  // "Needs attention" alerts (computed, not stored), today's jobs, the count of
  // open offers, this week's earnings (owner only) and a 30-day forecast with a
  // simple staffing heads-up (owner only).
  router.get('/home', async (req, res) => {
    try {
      const session = await requireVendorSession(req, res);
      if (!session) return;
      const vendorId = session.vendorId;
      const canSeeMoney = canSeeVendorMoney(session.role);

      // ---- Today's jobs -----------------------------------------------------
      const [todayRows]: any = await pool.query(
        `SELECT j.id, j.status, j.source, j.service_label, j.window_start, j.window_end,
              j.customer_name, j.customer_area, j.started_at,
              j.issue_type, j.issue_resolved_at,
              sp.id AS assignee_id, sp.name AS assignee_name
         FROM jobs j
         LEFT JOIN service_providers sp ON sp.id = j.assignee_provider_id
        WHERE j.vendor_id = ? AND DATE(j.window_start) = CURDATE()
        ORDER BY j.window_start ASC`,
        [vendorId]
      );
      const todaysJobs = (todayRows as any[]).map((j) => ({
        id: j.id,
        status: j.status,
        source: j.source,
        serviceLabel: j.service_label,
        windowStart: j.window_start,
        windowEnd: j.window_end,
        customerName: j.customer_name,
        customerArea: j.customer_area,
        hasIssue: !!j.issue_type && !j.issue_resolved_at,
        assignee: j.assignee_id ? { id: j.assignee_id, name: j.assignee_name } : null,
      }));
      // Marketplace visits today live only in bookings/occurrences — fold them
      // in so the list reflects what each member actually has on. They stay
      // out of the late-job alerts below: there's no "started" state for
      // them, so every in-progress visit would look perpetually late.
      const todaySgt = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Singapore' });
      const mktToday = await marketplaceMemberWork(vendorId, { from: `${todaySgt} 00:00:00`, to: `${todaySgt} 23:59:59` });
      for (const v of mktToday) {
        todaysJobs.push({
          id: v.id,
          status: v.status,
          source: 'kynd',
          serviceLabel: v.serviceLabel,
          windowStart: v.windowStart,
          windowEnd: v.windowEnd,
          customerName: v.customerName,
          customerArea: v.customerArea,
          hasIssue: false,
          assignee: v.assignee,
        });
      }
      todaysJobs.sort((a, b) => new Date(a.windowStart || 0).getTime() - new Date(b.windowStart || 0).getTime());
      const todayDone = todaysJobs.filter((j) => j.status === 'completed' || j.status === 'paid').length;
      const todayInProgress = todaysJobs.filter((j) => j.status === 'in_progress').length;
      const todayToGo = todaysJobs.length - todayDone - todayInProgress;

      // ---- Needs attention ---------------------------------------------------
      const alerts: any[] = [];

      const [lateRows]: any = await pool.query(
        `SELECT j.id, j.window_start, j.customer_name, j.customer_area, j.service_label,
              sp.name AS assignee_name,
              TIMESTAMPDIFF(MINUTE, j.window_start, NOW()) AS late_minutes
         FROM jobs j
         LEFT JOIN service_providers sp ON sp.id = j.assignee_provider_id
        WHERE j.vendor_id = ? AND j.status = 'assigned' AND j.window_start < NOW()
        ORDER BY late_minutes DESC
        LIMIT 3`,
        [vendorId]
      );
      for (const r of lateRows as any[]) {
        alerts.push({
          rank: 0,
          type: 'late_start',
          metric: `${r.late_minutes} min`,
          metricLabel: 'late',
          title: `${r.assignee_name || 'Worker'} is running ${r.late_minutes} min late`,
          detail: `${r.customer_name} · ${r.customer_area || ''} · ${r.service_label}`,
          action: { label: 'Open job', jobId: r.id },
        });
      }

      const [unassignedRows]: any = await pool.query(
        `SELECT j.id, j.booking_id, j.source, j.category, j.window_start, j.window_end,
              j.customer_name, j.customer_area, j.service_label
         FROM jobs j
        WHERE j.vendor_id = ? AND j.status = 'accepted' AND j.assignee_provider_id IS NULL
        ORDER BY j.window_start ASC
        LIMIT 3`,
        [vendorId]
      );
      for (const r of unassignedRows as any[]) {
        // Suggest the vendor's least-loaded active worker who is free at the job's window.
        const [suggestRows]: any = await pool.query(
          `SELECT sp.id, sp.name, sp.services,
                (SELECT COUNT(*) FROM jobs j2
                  WHERE j2.assignee_provider_id = sp.id AND j2.status NOT IN ('completed','paid','cancelled')) AS load_count,
                (SELECT COUNT(*) FROM jobs j3
                  WHERE j3.assignee_provider_id = sp.id AND j3.status NOT IN ('cancelled')
                    AND j3.window_start < ? AND COALESCE(j3.window_end, DATE_ADD(j3.window_start, INTERVAL 2 HOUR)) > ?) AS clashes
           FROM service_providers sp
          WHERE sp.vendor_id = ? AND sp.status = 'active'
         HAVING clashes = 0
          ORDER BY load_count ASC
          LIMIT 10`,
          [r.window_end || r.window_start, r.window_start, vendorId]
        );
        let suggestion: any = null;
        for (const candidate of suggestRows as any[]) {
          const skill = await jobSkillState(r, candidate);
          if (skill.qualified) {
            suggestion = candidate;
            break;
          }
        }
        alerts.push({
          rank: 1,
          type: 'unassigned',
          metric: new Date(r.window_start).toLocaleDateString('en-SG', { weekday: 'short' }),
          metricLabel: 'to fill',
          title: 'Accepted job has no one assigned',
          detail: `${r.service_label}, ${r.customer_area || r.customer_name}`,
          action: suggestion
            ? { label: `Assign ${suggestion.name.split(' ')[0]}`, jobId: r.id, providerId: suggestion.id }
            : { label: 'Assign someone', jobId: r.id },
        });
      }

      if (canSeeMoney) {
        const [payoutRows]: any = await pool.query(
          `SELECT id, net, DATEDIFF(NOW(), period_end) AS days_pending
           FROM vendor_payouts
          WHERE vendor_id = ? AND status = 'pending'
          ORDER BY period_end DESC
          LIMIT 1`,
          [vendorId]
        );
        if ((payoutRows as any[])[0]) {
          const p = (payoutRows as any[])[0];
          alerts.push({
            rank: 2,
            type: 'payout_pending',
            metric: `${p.days_pending} days`,
            metricLabel: 'pending',
            title: `Payout of S$${money(p.net).toLocaleString('en-SG')} is pending`,
            detail: 'Payouts usually land within 3 working days.',
            action: { label: 'View payout', payoutId: p.id },
          });
        }
      }

      if (canManageVendorTeam(session.role)) {
        const [certRows]: any = await pool.query(
          `SELECT c.id, c.name, c.expires_at, sp.id AS provider_id, sp.name AS provider_name,
                DATEDIFF(c.expires_at, CURDATE()) AS days_to_expiry,
                (SELECT COUNT(*) FROM jobs j
                  WHERE j.assignee_provider_id = sp.id AND j.vendor_id = ?
                    AND j.window_start > c.expires_at AND j.status NOT IN ('cancelled')) AS jobs_after_expiry
           FROM team_member_certs c
           JOIN service_providers sp ON sp.id = c.provider_id
          WHERE sp.vendor_id = ? AND c.expires_at IS NOT NULL
            AND c.expires_at BETWEEN CURDATE() AND DATE_ADD(CURDATE(), INTERVAL 14 DAY)
          ORDER BY c.expires_at ASC
          LIMIT 3`,
          [vendorId, vendorId]
        );
        for (const r of certRows as any[]) {
          alerts.push({
            rank: 3,
            type: 'cert_expiring',
            metric: `${r.days_to_expiry} days`,
            metricLabel: 'to expiry',
            title: `${r.provider_name.split(' ')[0]}'s Kynd training expires`,
            detail: r.jobs_after_expiry > 0
              ? `Expires ${new Date(r.expires_at).toLocaleDateString('en-SG', { day: 'numeric', month: 'short' })} · has ${r.jobs_after_expiry} Kynd jobs booked after that date`
              : `Expires ${new Date(r.expires_at).toLocaleDateString('en-SG', { day: 'numeric', month: 'short' })}`,
            action: { label: 'Send reminder', providerId: r.provider_id, certId: r.id },
          });
        }
      }

      // Prefer variety across the four alert types rather than letting a single
      // noisy category (e.g. several late jobs at once) crowd out the others —
      // take one of each type first, then fill any remaining slots.
      alerts.sort((a, b) => a.rank - b.rank);
      const byType = new Map<number, any[]>();
      for (const a of alerts) {
        if (!byType.has(a.rank)) byType.set(a.rank, []);
        byType.get(a.rank)!.push(a);
      }
      const picked: any[] = [];
      for (const [, items] of [...byType.entries()].sort((a, b) => a[0] - b[0])) {
        if (picked.length < 4 && items[0]) picked.push(items[0]);
      }
      for (const [, items] of [...byType.entries()].sort((a, b) => a[0] - b[0])) {
        for (const extra of items.slice(1)) {
          if (picked.length >= 4) break;
          picked.push(extra);
        }
      }
      const needsAttention = picked.slice(0, 4).map(({ rank, ...rest }) => rest);

      /* Offer inbox deferred until the multi-vendor stage.
      const [offerCountRows]: any = await pool.query(
        `SELECT COUNT(*) AS cnt FROM offers WHERE vendor_id = ? AND status = 'open' AND expires_at > NOW()`,
        [vendorId]
      );
      const offersWaiting = Number((offerCountRows as any[])[0]?.cnt || 0);
      */

      let thisWeek: any = null;
      let forecast: any = null;

      if (canSeeMoney) {
        // ---- This week's money -------------------------------------------
        const [[weekBounds]]: any = await pool.query(
          `SELECT DATE_SUB(CURDATE(), INTERVAL WEEKDAY(CURDATE()) DAY) AS week_start,
                DATE_ADD(DATE_SUB(CURDATE(), INTERVAL WEEKDAY(CURDATE()) DAY), INTERVAL 6 DAY) AS week_end`
        );
        const weekStart = String(weekBounds.week_start).slice(0, 10);
        const weekEnd = String(weekBounds.week_end).slice(0, 10);

        const [[earned]]: any = await pool.query(
          `SELECT COALESCE(SUM(CASE WHEN source = 'kynd' THEN net ELSE 0 END), 0) AS kynd_total,
                COALESCE(SUM(CASE WHEN source = 'own' THEN net ELSE 0 END), 0) AS own_total
           FROM jobs
          WHERE vendor_id = ? AND status IN ('completed', 'paid')
            AND COALESCE(completed_at, paid_at) >= ? AND COALESCE(completed_at, paid_at) <= NOW()`,
          [vendorId, weekStart]
        );
        const [[booked]]: any = await pool.query(
          `SELECT COALESCE(SUM(net), 0) AS total
           FROM jobs
          WHERE vendor_id = ? AND status IN ('accepted', 'assigned', 'in_progress')
            AND window_start > NOW() AND window_start <= DATE_ADD(?, INTERVAL 1 DAY)`,
          [vendorId, weekEnd]
        );
        const [[lastWeek]]: any = await pool.query(
          `SELECT COALESCE(SUM(net), 0) AS total
           FROM jobs
          WHERE vendor_id = ? AND status IN ('completed', 'paid')
            AND COALESCE(completed_at, paid_at) >= DATE_SUB(?, INTERVAL 7 DAY)
            AND COALESCE(completed_at, paid_at) < DATE_SUB(NOW(), INTERVAL 7 DAY)`,
          [vendorId, weekStart]
        );

        // Marketplace visits hold their money only in bookings/occurrences —
        // they never reach `jobs` — so each figure below adds them separately.
        // A visit's value is its saved approved vendor amount less platform
        // fees, independently of the customer's discounts; completed visits
        // count in the week they were done (occurrence completed_at, else the
        // slot), upcoming ones count as booked pipeline.
        const nowSgtStr = sgtDateTime(new Date()) || '';
        const todaySgtStr = nowSgtStr.slice(0, 10);
        const mktFrom30d = sgtDateTime(new Date(Date.now() - 30 * 86400000)) || '';
        const mktWork = await marketplaceMemberWork(vendorId, {
          from: mktFrom30d,
          to: sgtDateTime(new Date(Date.now() + 31 * 86400000)) || '',
          dateBasis: 'activity',
        });
        const earnDay = (v: any) => String(v.completedAt || v.windowStart).slice(0, 10);
        const lastWeekStart = String(sgtDateTime(new Date(new Date(`${weekStart}T00:00:00+08:00`).getTime() - 7 * 86400000)) || '').slice(0, 10);
        const weekEndNext = String(sgtDateTime(new Date(new Date(`${weekEnd}T00:00:00+08:00`).getTime() + 86400000)) || '').slice(0, 10);
        const in30dSgt = sgtDateTime(new Date(Date.now() + 30 * 86400000)) || '';

        const sumNet = (list: any[]) => list.reduce((s, v) => s + (v.net || 0), 0);
        const mktEarnedWeek = sumNet(mktWork.filter((v) => v.status === 'completed' && earnDay(v) >= weekStart && earnDay(v) <= weekEnd && earnDay(v) <= todaySgtStr));
        const lastWeekNow = sgtDateTime(new Date(Date.now() - 7 * 86400000)) || '';
        const mktEarnedLastWeek = sumNet(mktWork.filter((v) => v.status === 'completed' && (v.completedAt || v.windowStart) >= lastWeekStart && (v.completedAt || v.windowStart) < lastWeekNow));
        const mktBookedWeek = sumNet(mktWork.filter((v) => v.status !== 'cancelled' && v.status !== 'completed' && v.windowStart > nowSgtStr && v.windowStart <= `${weekEndNext} 00:00:00`));
        const mktBooked30d = sumNet(mktWork.filter((v) => v.status !== 'cancelled' && v.status !== 'completed' && v.windowStart > nowSgtStr && v.windowStart <= in30dSgt));
        const mktEarned30d = sumNet(mktWork.filter((v) => v.status === 'completed' && earnDay(v) >= mktFrom30d.slice(0, 10)));
        const pricingPending = mktWork.filter((v) => v.pricingPending).length;
        if (pricingPending) needsAttention.push({
          type: 'pricing', title: `${pricingPending} visits need vendor rate review`,
          detail: 'Their earnings are excluded until an approved vendor amount is recorded. Contact Kynd support.',
          href: '/jobs',
        });

        const kyndTotal = money(Number(earned.kynd_total) + mktEarnedWeek);
        const ownTotal = money(earned.own_total);
        const total = money(kyndTotal + ownTotal);
        const lastWeekTotal = money(Number(lastWeek.total) + mktEarnedLastWeek);

        thisWeek = {
          total,
          kyndTotal,
          ownTotal,
          bookedRestOfWeek: money(Number(booked.total) + mktBookedWeek),
          aheadOfLastWeek: money(total - lastWeekTotal),
          weekStart,
        };

        // ---- Next 30 days forecast -----------------------------------------
        const [[alreadyBookedRow]]: any = await pool.query(
          `SELECT COALESCE(SUM(net), 0) AS total
           FROM jobs
          WHERE vendor_id = ? AND status IN ('accepted', 'assigned', 'in_progress')
            AND window_start > NOW() AND window_start <= DATE_ADD(NOW(), INTERVAL 30 DAY)`,
          [vendorId]
        );
        const [[paceRow]]: any = await pool.query(
          `SELECT COALESCE(SUM(net), 0) / 30 AS avg_daily
           FROM jobs
          WHERE vendor_id = ? AND status IN ('completed', 'paid')
            AND COALESCE(completed_at, paid_at) >= DATE_SUB(NOW(), INTERVAL 30 DAY)`,
          [vendorId]
        );
        const alreadyBooked = money(Number(alreadyBookedRow.total) + mktBooked30d);
        const avgDaily = (Number(paceRow.avg_daily) || 0) + mktEarned30d / 30;
        // Heuristic: the high end adds a slice of the trailing-30-day booking
        // pace on top of what's already booked, as a rough "if this pace
        // keeps up" estimate. Not a statistical forecast.
        const high = money(alreadyBooked + avgDaily * 30 * 0.2);
        const low = alreadyBooked;

        const [[teamCountRow]]: any = await pool.query(
          `SELECT COUNT(*) AS cnt FROM service_providers WHERE vendor_id = ? AND status != 'inactive'`,
          [vendorId]
        );
        const availableTeam = Number(teamCountRow.cnt) || 0;

        const weeks: any[] = [];
        let staffingNote: string | null = null;
        for (let i = 0; i < 4; i++) {
          const [[wk]]: any = await pool.query(
            `SELECT DATE_ADD(DATE_ADD(DATE_SUB(CURDATE(), INTERVAL WEEKDAY(CURDATE()) DAY), INTERVAL 7 DAY), INTERVAL ? WEEK) AS week_start`,
            [i]
          );
          const weekStartI = wk.week_start;
          const [[sums]]: any = await pool.query(
            `SELECT COALESCE(SUM(net), 0) AS amount, COUNT(*) AS jobs_count
             FROM jobs
            WHERE vendor_id = ? AND status NOT IN ('cancelled')
              AND window_start >= ? AND window_start < DATE_ADD(?, INTERVAL 7 DAY)`,
            [vendorId, weekStartI, weekStartI]
          );
          // Daily load = vendor jobs + marketplace visits on the same day —
          // staffing advice has to see both or it under-counts.
          const [dayRows]: any = await pool.query(
            `SELECT DATE(window_start) AS d, COUNT(*) AS cnt
             FROM jobs
            WHERE vendor_id = ? AND status NOT IN ('cancelled')
              AND window_start >= ? AND window_start < DATE_ADD(?, INTERVAL 7 DAY)
            GROUP BY DATE(window_start)`,
            [vendorId, weekStartI, weekStartI]
          );
          const wsI = String(weekStartI).slice(0, 10);
          const weI = String(sgtDateTime(new Date(new Date(`${wsI}T00:00:00+08:00`).getTime() + 7 * 86400000)) || '').slice(0, 10);
          const wkMkt = mktWork.filter((v) => v.status !== 'cancelled' && v.status !== 'completed' && v.windowStart.slice(0, 10) >= wsI && v.windowStart.slice(0, 10) < weI);
          const perDay = new Map<string, number>();
          for (const r of dayRows as any[]) perDay.set(String(r.d).slice(0, 10), Number(r.cnt) || 0);
          for (const v of wkMkt) {
            const d = v.windowStart.slice(0, 10);
            perDay.set(d, (perDay.get(d) || 0) + 1);
          }
          const maxJobsPerDay = Math.max(0, ...perDay.values());
          const needsMore = maxJobsPerDay > availableTeam;
          if (needsMore && !staffingNote) {
            staffingNote = `Week of ${new Date(weekStartI).toLocaleDateString('en-SG', { day: 'numeric', month: 'short' })} needs ${maxJobsPerDay} cleaners a day. You have ${availableTeam} available.`;
          }
          weeks.push({
            label: new Date(weekStartI).toLocaleDateString('en-SG', { day: 'numeric', month: 'short' }),
            weekStart: weekStartI,
            amount: money(Number(sums.amount) + sumNet(wkMkt)),
            jobsCount: (Number(sums.jobs_count) || 0) + wkMkt.length,
            needsMore,
          });
        }

        forecast = { low, high, alreadyBooked, weeks, staffingNote, availableTeam };
      }

      return res.json({
        today: { date: new Date().toISOString().slice(0, 10), jobsCount: todaysJobs.length, done: todayDone, inProgress: todayInProgress, toGo: todayToGo },
        needsAttention,
        todaysJobs,
        // Later multi-vendor stage: offersWaiting,
        thisWeek,
        forecast,
      });
    } catch (error) {
      console.error('[GET /api/vendor/home]', error);
      return res.status(500).json({ error: 'Failed to load vendor home.' });
    }
  });
}
