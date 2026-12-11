// money routes for the vendor router.
import { Router } from 'express';
import pool from '../../core/db';
import { canSeeVendorMoney } from '../../core/session';
import { money, sgtDateTime } from '../../core/values';
import { requireVendorSession, asSgtDate, dayLabel, shortLabel, marketplaceMemberWork, EXPENSE_CATEGORIES } from './shared';

export function register(router: Router) {
  // Money / Overview page: owner-only earnings breakdown computed from `jobs`
  // (completed/paid work, split Kynd vs own), marketplace bookings/occurrences
  // assigned to the vendor's team (they never become `jobs` rows — same merge
  // as /vendor/home, using the saved approved vendor rate less fees), and
  // `vendor_payouts`. Revenue is before staff pay and logged expenses.
  router.get('/money', async (req, res) => {
    try {
      const session = await requireVendorSession(req, res);
      if (!session) return;
      if (!canSeeVendorMoney(session.role)) {
        return res.status(403).json({ error: 'Only the owner can view Money.' });
      }
      const vendorId = session.vendorId;

      // ---- Earned: this week (to date) vs last week same point, and last
      // calendar month vs the month before — both split Kynd/own by `net`
      // (what the vendor actually keeps, after Kynd's platform fee). All date
      // boundaries are computed in MySQL (not JS `Date` math) since DATETIME
      // columns are SGT wall-clock — see AGENTS.md.
      const [[weekBounds]]: any = await pool.query(
        `SELECT CURDATE() AS today, NOW() AS now,
              DATE_SUB(CURDATE(), INTERVAL WEEKDAY(CURDATE()) DAY) AS week_start,
              DATE_SUB(NOW(), INTERVAL 30 DAY) AS last30_start,
              DATE_SUB(DATE_SUB(CURDATE(), INTERVAL WEEKDAY(CURDATE()) DAY), INTERVAL 7 WEEK) AS chart_start`
      );
      const today = weekBounds.today;
      const weekStart = weekBounds.week_start;

      async function earnedBetween(start: string | Date, end: string | Date) {
        const [[row]]: any = await pool.query(
          `SELECT COALESCE(SUM(CASE WHEN source = 'kynd' THEN net ELSE 0 END), 0) AS kynd_total,
                COALESCE(SUM(CASE WHEN source = 'own' THEN net ELSE 0 END), 0) AS own_total
           FROM jobs
          WHERE vendor_id = ? AND status IN ('completed', 'paid')
            AND COALESCE(completed_at, paid_at) >= ? AND COALESCE(completed_at, paid_at) < ?`,
          [vendorId, start, end]
        );
        return { kynd: money(row.kynd_total), own: money(row.own_total) };
      }

      const thisWeekEarned = await earnedBetween(weekStart, weekBounds.now);
      const [[lastWeekBounds]]: any = await pool.query(
        `SELECT DATE_SUB(?, INTERVAL 7 DAY) AS start, DATE_SUB(?, INTERVAL 7 DAY) AS end`,
        [weekStart, weekBounds.now]
      );
      const lastWeekSamePoint = await earnedBetween(lastWeekBounds.start, lastWeekBounds.end);

      const [[monthBoundsRow]]: any = await pool.query(
        `SELECT DATE_FORMAT(DATE_SUB(CURDATE(), INTERVAL 1 MONTH), '%Y-%m-01') AS last_month_start,
              DATE_FORMAT(CURDATE(), '%Y-%m-01') AS this_month_start,
              DATE_FORMAT(DATE_SUB(CURDATE(), INTERVAL 2 MONTH), '%Y-%m-01') AS prev_month_start`
      );
      const lastMonthEarned = await earnedBetween(monthBoundsRow.last_month_start, monthBoundsRow.this_month_start);
      const prevMonthEarned = await earnedBetween(monthBoundsRow.prev_month_start, monthBoundsRow.last_month_start);

      // Marketplace visits assigned to the vendor's team never become `jobs`
      // rows — add them on top of each figure, same as /vendor/home. A visit's
      // value is the saved vendor net; its day is the
      // completion timestamp, with the scheduled slot as a legacy fallback.
      // Filter by completion, so late/early completions stay in the right period.
      const mktWork = await marketplaceMemberWork(vendorId, {
        from: [String(monthBoundsRow.prev_month_start), String(weekBounds.chart_start)].sort()[0],
        to: weekBounds.now,
        dateBasis: 'completed',
      });
      const mktDay = (v: any) => String(v.completedAt || v.windowStart).slice(0, 10);
      const mktEarnedBetween = (start: any, end: any) =>
        mktWork.reduce((s: number, v: any) => {
          const d = String(v.completedAt || v.windowStart);
          return v.status === 'completed' && d >= String(start) && d < String(end)
            ? s + (v.net || 0)
            : s;
        }, 0);
      const weekMkt = mktEarnedBetween(weekStart, weekBounds.now);
      const lastWeekMkt = mktEarnedBetween(lastWeekBounds.start, lastWeekBounds.end);
      const lastMonthMkt = mktEarnedBetween(monthBoundsRow.last_month_start, monthBoundsRow.this_month_start);
      const prevMonthMkt = mktEarnedBetween(monthBoundsRow.prev_month_start, monthBoundsRow.last_month_start);

      const weekTotal = money(thisWeekEarned.kynd + weekMkt + thisWeekEarned.own);
      const lastWeekTotal = money(lastWeekSamePoint.kynd + lastWeekMkt + lastWeekSamePoint.own);
      const lastMonthTotal = money(lastMonthEarned.kynd + lastMonthMkt + lastMonthEarned.own);
      const prevMonthTotal = money(prevMonthEarned.kynd + prevMonthMkt + prevMonthEarned.own);

      const earned = {
        week: {
          label: 'This week',
          total: weekTotal,
          rangeLabel: `${dayLabel(weekStart)} – ${dayLabel(today)}`,
          aheadOfLast: money(weekTotal - lastWeekTotal),
          kynd: money(thisWeekEarned.kynd + weekMkt),
          own: thisWeekEarned.own,
        },
        month: {
          label: 'Last month',
          total: lastMonthTotal,
          rangeLabel: asSgtDate(monthBoundsRow.last_month_start).toLocaleDateString('en-SG', { month: 'long', timeZone: 'Asia/Singapore' }),
          aheadOfLast: money(lastMonthTotal - prevMonthTotal),
          kynd: money(lastMonthEarned.kynd + lastMonthMkt),
          own: lastMonthEarned.own,
        },
      };

      // Same earned revenue and completion dates as the headline total.
      const [weekRows]: any = await pool.query(
        `SELECT DATE_SUB(DATE(COALESCE(completed_at, paid_at)), INTERVAL WEEKDAY(COALESCE(completed_at, paid_at)) DAY) AS week_start,
              COALESCE(SUM(CASE WHEN source = 'kynd' THEN net ELSE 0 END), 0) AS kynd,
              COALESCE(SUM(CASE WHEN source = 'own' THEN net ELSE 0 END), 0) AS own
         FROM jobs
        WHERE vendor_id = ? AND status IN ('completed', 'paid')
          AND COALESCE(completed_at, paid_at) >= ?
          AND COALESCE(completed_at, paid_at) < ?
        GROUP BY week_start
        ORDER BY week_start ASC`,
        [vendorId, weekBounds.chart_start, weekBounds.now]
      );
      const weekMap = new Map((weekRows as any[]).map((r) => [String(r.week_start).slice(0, 10), r]));
      const weeklyRevenue: any[] = [];
      for (let i = 7; i >= 0; i--) {
        const [[wk]]: any = await pool.query(`SELECT DATE_SUB(?, INTERVAL ? WEEK) AS ws`, [weekStart, i]);
        const ws = String(wk.ws).slice(0, 10);
        const we = (sgtDateTime(new Date(new Date(`${ws}T00:00:00+08:00`).getTime() + 7 * 86400000)) || '').slice(0, 10);
        const row = weekMap.get(ws);
        const mktWk = mktWork.reduce((s: number, v: any) => {
          const d = mktDay(v);
          return v.status === 'completed' && d >= ws && d < we ? s + (v.net || 0) : s;
        }, 0);
        weeklyRevenue.push({
          label: shortLabel(ws),
          kynd: money(Number(row?.kynd || 0) + mktWk),
          own: money(row?.own || 0),
          inProgress: i === 0,
        });
      }

      // ---- Kynd payouts: straight from vendor_payouts. "Expected" date for a
      // still-scheduled payout is period_end + 3 days (same grace period the
      // Home screen's pending-payout alert quotes).
      const [payoutRows]: any = await pool.query(
        `SELECT id, period_start, period_end, jobs, net, status, paid_at,
              DATE_ADD(period_end, INTERVAL 3 DAY) AS expected_date
         FROM vendor_payouts
        WHERE vendor_id = ?
        ORDER BY period_end DESC
        LIMIT 10`,
        [vendorId]
      );
      const payouts = (payoutRows as any[]).map((p) => ({
        id: p.id,
        period: `${shortLabel(p.period_start)} – ${shortLabel(p.period_end)}`,
        jobs: Number(p.jobs) || 0,
        amount: money(p.net),
        status: p.status,
        note: p.status === 'paid'
          ? `Paid ${shortLabel(p.paid_at || p.period_end)}`
          : p.status === 'pending'
            ? `Was due ${shortLabel(p.period_end)}`
            : `Expected ${shortLabel(p.expected_date)}`,
      }));

      // ---- Revenue by category (last 30 days), before operating costs. ----
      const [categoryRows]: any = await pool.query(
        `SELECT COALESCE(category, 'Other') AS name, SUM(net) AS amount
         FROM jobs
        WHERE vendor_id = ? AND status IN ('completed', 'paid')
          AND COALESCE(completed_at, paid_at) >= ? AND COALESCE(completed_at, paid_at) < ?
        GROUP BY name
        ORDER BY amount DESC`,
        [vendorId, weekBounds.last30_start, weekBounds.now]
      );

      // Marketplace visits completed in the same 30-day window — categorised
      // by the first booked service's catalog category, matching what
      // `offers.category` (and therefore `jobs.category`) carries.
      const mktDone30d = mktWork.filter((v: any) => !v.pricingPending && String(v.completedAt || v.windowStart) >= weekBounds.last30_start);
      const mktCatalogIds = [...new Set(mktDone30d.flatMap((v: any) => v.catalogIds || []))] as number[];
      const catNameByService = new Map<number, string>();
      if (mktCatalogIds.length) {
        const [svcRows]: any = await pool.query(
          `SELECT s.id, c.name AS category_name
           FROM catalog_services s
           JOIN catalog_categories c ON c.id = s.category_id
          WHERE s.id IN (${mktCatalogIds.map(() => '?').join(',')})`,
          mktCatalogIds
        );
        for (const r of svcRows as any[]) catNameByService.set(Number(r.id), r.category_name);
      }

      const catTotals = new Map<string, number>();
      for (const r of categoryRows as any[]) {
        catTotals.set(r.name, (catTotals.get(r.name) || 0) + money(r.amount));
      }
      for (const v of mktDone30d) {
        const name = catNameByService.get(Number(v.catalogIds?.[0])) || 'Other';
        catTotals.set(name, (catTotals.get(name) || 0) + (v.net || 0));
      }
      const revenueByCategory = [...catTotals.entries()]
        .map(([name, amount]) => ({ name, amount: money(amount) }))
        .sort((a, b) => b.amount - a.amount)
        .slice(0, 10);

      // ---- Revenue by team member (last 30 days). ----
      const [teamRows]: any = await pool.query(
        `SELECT sp.id, COALESCE(sp.name, 'Unassigned') AS name, SUM(j.net) AS amount
         FROM jobs j
         LEFT JOIN service_providers sp ON sp.id = j.assignee_provider_id
        WHERE j.vendor_id = ? AND j.status IN ('completed', 'paid')
          AND COALESCE(j.completed_at, j.paid_at) >= ? AND COALESCE(j.completed_at, j.paid_at) < ?
        GROUP BY sp.id
        ORDER BY amount DESC`,
        [vendorId, weekBounds.last30_start, weekBounds.now]
      );
      const memberTotals = new Map<number, { name: string; amount: number }>();
      for (const r of teamRows as any[]) {
        const e = memberTotals.get(Number(r.id)) || { name: r.name, amount: 0 };
        e.amount += money(r.amount);
        memberTotals.set(Number(r.id), e);
      }
      for (const v of mktDone30d) {
        if (!v.providerId) continue;
        const e = memberTotals.get(Number(v.providerId)) || { name: v.assignee?.name || 'Team member', amount: 0 };
        e.amount += v.net || 0;
        memberTotals.set(Number(v.providerId), e);
      }
      const teamRevenue = [...memberTotals.values()]
        .map((m) => ({ name: m.name, amount: money(m.amount) }))
        .sort((a, b) => b.amount - a.amount)
        .slice(0, 10);

      const [[invoiceTotals]]: any = await pool.query(
        `SELECT COALESCE(SUM(amount), 0) AS total, COUNT(*) AS count,
              COALESCE(SUM(due_date < CURDATE()), 0) AS overdue
         FROM invoices WHERE vendor_id = ? AND status = 'sent'`,
        [vendorId]
      );
      const outstandingInvoices = {
        total: money(invoiceTotals.total),
        count: Number(invoiceTotals.count),
        overdue: Number(invoiceTotals.overdue),
      };
      return res.json({ earned, weeklyRevenue, payouts, revenueByCategory, teamRevenue, outstandingInvoices,
        pricingPending: mktWork.filter((v) => v.pricingPending).length });
    } catch (error) {
      console.error('[GET /api/vendor/money]', error);
      return res.status(500).json({ error: 'Failed to load vendor money.' });
    }
  });

  // Forecast page: owner-only. Next 4 Mon–Sun weeks (starting next week), each
  // split into "booked" (already on the calendar, real) and a "likely" range
  // on top of that. The range isn't a statistical model — for each day we take
  // the trailing-8-weeks average for that same weekday as a rough ceiling on
  // top of what's already booked, same heuristic as the Home screen's 30-day
  // forecast but broken out per week with Busy/Normal/Quiet badges. Capacity
  // notes compare each week's busiest day against the vendor's active team
  // size (vendor-wide headcount, not per-category — `service_providers.services`
  // and `jobs.category` aren't guaranteed to use matching vocabulary).
  router.get('/forecast', async (req, res) => {
    try {
      const session = await requireVendorSession(req, res);
      if (!session) return;
      if (!canSeeVendorMoney(session.role)) {
        return res.status(403).json({ error: 'Only the owner can view Forecast.' });
      }
      const vendorId = session.vendorId;

      // Weeks start next Monday — the current (partial) week is covered by
      // the Money page's "This week" card, not here.
      const [[bounds]]: any = await pool.query(
        `SELECT DATE_ADD(DATE_SUB(CURDATE(), INTERVAL WEEKDAY(CURDATE()) DAY), INTERVAL 7 DAY) AS next_monday`
      );
      const nextMonday = bounds.next_monday;

      const [[teamRow]]: any = await pool.query(
        `SELECT COUNT(*) AS cnt FROM service_providers WHERE vendor_id = ? AND status = 'active'`,
        [vendorId]
      );
      const availableTeam = Number(teamRow.cnt) || 0;

      // Trailing-8-weeks average weekly total/jobs, used both as the "likely"
      // ceiling per day and as the Busy/Normal/Quiet baseline per week.
      const [[avgRow]]: any = await pool.query(
        `SELECT COALESCE(SUM(net), 0) / 8 AS avg_weekly_amount, COALESCE(COUNT(*), 0) / 8 AS avg_weekly_jobs
         FROM jobs
        WHERE vendor_id = ? AND status != 'cancelled'
          AND window_start >= DATE_SUB(?, INTERVAL 8 WEEK) AND window_start < ?`,
        [vendorId, nextMonday, nextMonday]
      );
      // Marketplace bookings assigned to the vendor's team never become `jobs`
      // rows — merge them the same way /vendor/home and /vendor/money do,
      // valued at the saved vendor net, like jobs. The window covers the
      // trailing 8 weeks (averages) through the end of the 4 forecast weeks.
      const nmMs = new Date(`${String(nextMonday).slice(0, 10)}T00:00:00+08:00`).getTime();
      const mktAvgFrom = (sgtDateTime(new Date(nmMs - 8 * 7 * 86400000)) || '').slice(0, 10);
      const mktWork = await marketplaceMemberWork(vendorId, {
        from: mktAvgFrom,
        to: sgtDateTime(new Date(nmMs + 28 * 86400000)) || '',
      });
      const mktActive = mktWork.filter((v: any) => v.status !== 'cancelled');
      const nextMondayDay = String(nextMonday).slice(0, 10);
      // Visits in the trailing-8-week window feed the averages; windowStart is
      // the visit's calendar day, weekday taken from the date label itself.
      const mktTrailing = mktActive.filter((v: any) => {
        const d = String(v.windowStart).slice(0, 10);
        return d >= mktAvgFrom && d < nextMondayDay;
      });
      const mktWeekdaySum = new Map<number, number>();
      for (const v of mktTrailing) {
        const dow = new Date(`${String(v.windowStart).slice(0, 10)}T00:00:00Z`).getUTCDay();
        mktWeekdaySum.set(dow, (mktWeekdaySum.get(dow) || 0) + (v.net || 0));
      }
      // Category name per visit for the capacity notes' "top category" label —
      // resolved once from every visit's first booked service, matching the
      // `offers.category` convention (catalog_categories.name).
      const mktCatalogIds = [...new Set(mktActive.flatMap((v: any) => v.catalogIds || []))] as number[];
      const catNameByService = new Map<number, string>();
      if (mktCatalogIds.length) {
        const [svcRows]: any = await pool.query(
          `SELECT s.id, c.name AS category_name
           FROM catalog_services s
           JOIN catalog_categories c ON c.id = s.category_id
          WHERE s.id IN (${mktCatalogIds.map(() => '?').join(',')})`,
          mktCatalogIds
        );
        for (const r of svcRows as any[]) catNameByService.set(Number(r.id), r.category_name);
      }

      const avgWeeklyAmount = money(Number(avgRow.avg_weekly_amount) + mktTrailing.reduce((s, v) => s + (v.net || 0), 0) / 8);
      const avgWeeklyJobs = (Number(avgRow.avg_weekly_jobs) || 0) + mktTrailing.length / 8;

      // Trailing-8-occurrences average for each weekday (0=Sun..6=Sat in
      // MySQL's DAYOFWEEK-1), used to project open/under-booked days.
      const [weekdayRows]: any = await pool.query(
        `SELECT (DAYOFWEEK(window_start) - 1) AS dow, COALESCE(SUM(net), 0) / 8 AS avg_amount
         FROM jobs
        WHERE vendor_id = ? AND status != 'cancelled'
          AND window_start >= DATE_SUB(?, INTERVAL 8 WEEK) AND window_start < ?
        GROUP BY dow`,
        [vendorId, nextMonday, nextMonday]
      );
      const weekdayAvg = new Map<number, number>((weekdayRows as any[]).map((r) => [
        Number(r.dow),
        money(Number(r.avg_amount) + (mktWeekdaySum.get(Number(r.dow)) || 0) / 8),
      ]));
      for (const [dow, sum] of mktWeekdaySum) {
        if (!weekdayAvg.has(dow)) weekdayAvg.set(dow, money(sum / 8));
      }

      const weeks: any[] = [];
      const capacityCandidates: any[] = [];
      let totalLow = 0;
      let totalHigh = 0;
      let totalBooked = 0;
      let totalBookedJobs = 0;

      for (let i = 0; i < 4; i++) {
        const [[wk]]: any = await pool.query(`SELECT DATE_ADD(?, INTERVAL ? WEEK) AS week_start`, [nextMonday, i]);
        const weekStart = wk.week_start;
        const ws = String(weekStart).slice(0, 10);
        const we = (sgtDateTime(new Date(new Date(`${ws}T00:00:00+08:00`).getTime() + 7 * 86400000)) || '').slice(0, 10);
        const mktWeek = mktActive.filter((v: any) => {
          const d = String(v.windowStart).slice(0, 10);
          return d >= ws && d < we;
        });

        const [[sums]]: any = await pool.query(
          `SELECT COALESCE(SUM(net), 0) AS booked, COUNT(*) AS booked_jobs
           FROM jobs
          WHERE vendor_id = ? AND status != 'cancelled'
            AND window_start >= ? AND window_start < DATE_ADD(?, INTERVAL 7 DAY)`,
          [vendorId, weekStart, weekStart]
        );
        const booked = money(Number(sums.booked) + mktWeek.reduce((s, v) => s + (v.net || 0), 0));
        const bookedJobs = (Number(sums.booked_jobs) || 0) + mktWeek.length;

        // Likely ceiling: for each day of the week, how much headroom is left
        // above what's booked vs. the historical weekday average.
        let weeklyAvgTotal = 0;
        for (let d = 0; d < 7; d++) {
          const [[dow]]: any = await pool.query(`SELECT DAYOFWEEK(DATE_ADD(?, INTERVAL ? DAY)) - 1 AS dow`, [weekStart, d]);
          weeklyAvgTotal += weekdayAvg.get(Number(dow.dow)) || 0;
        }
        const high = money(Math.max(booked, weeklyAvgTotal) * 1.15);
        const low = booked;

        // Per-day load merges marketplace visits onto the same day as `jobs` —
        // counting their separate daily maxima would under-count a day that
        // mixes both (same reason /vendor/home merges them for staffing).
        const [dayRows]: any = await pool.query(
          `SELECT DATE(window_start) AS d, COUNT(*) AS cnt
           FROM jobs
          WHERE vendor_id = ? AND status != 'cancelled'
            AND window_start >= ? AND window_start < DATE_ADD(?, INTERVAL 7 DAY)
          GROUP BY DATE(window_start)`,
          [vendorId, weekStart, weekStart]
        );
        const perDay = new Map<string, number>();
        for (const r of dayRows as any[]) perDay.set(String(r.d).slice(0, 10), Number(r.cnt) || 0);
        for (const v of mktWeek) {
          const d = String(v.windowStart).slice(0, 10);
          perDay.set(d, (perDay.get(d) || 0) + 1);
        }
        const maxJobsPerDay = Math.max(0, ...perDay.values());

        const [catRows]: any = await pool.query(
          `SELECT category, COUNT(*) AS cnt
           FROM jobs
          WHERE vendor_id = ? AND status != 'cancelled'
            AND window_start >= ? AND window_start < DATE_ADD(?, INTERVAL 7 DAY)
          GROUP BY category`,
          [vendorId, weekStart, weekStart]
        );
        const catCount = new Map<string, number>();
        for (const r of catRows as any[]) {
          if (r.category) catCount.set(r.category, Number(r.cnt) || 0);
        }
        for (const v of mktWeek) {
          const name = catNameByService.get(Number(v.catalogIds?.[0]));
          if (name) catCount.set(name, (catCount.get(name) || 0) + 1);
        }
        const topCategory = [...catCount.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || 'Jobs';

        const badge = weeklyAvgTotal > avgWeeklyAmount * 1.1 ? 'Busy' : weeklyAvgTotal < avgWeeklyAmount * 0.85 ? 'Quiet' : 'Normal';
        const label = `Week of ${shortLabel(weekStart)}`;

        weeks.push({ label, badge, low, high, booked, bookedJobs });
        totalLow += low;
        totalHigh += high;
        totalBooked += booked;
        totalBookedJobs += bookedJobs;

        if (maxJobsPerDay > availableTeam) {
          capacityCandidates.push({
            rank: 0,
            tone: 'accent',
            metric: `${maxJobsPerDay} vs ${availableTeam}`,
            metricLabel: 'people needed vs available',
            scope: `${topCategory} · ${label}`,
            detail: `Expected demand needs ${maxJobsPerDay} people a day. You have ${availableTeam} available.`,
            action: 'Add a shift',
            to: '/schedule',
          });
        } else if (avgWeeklyJobs > 0 && bookedJobs < avgWeeklyJobs * 0.7) {
          const pctBelow = Math.round((1 - bookedJobs / avgWeeklyJobs) * 100);
          capacityCandidates.push({
            rank: 1,
            tone: 'neutral',
            metric: `${bookedJobs} jobs`,
            metricLabel: 'booked so far',
            scope: `${topCategory} · ${label}`,
            detail: `About ${pctBelow}% fewer bookings than a usual week. A good week for leave or training.`,
            action: 'Plan leave',
            to: '/team',
          });
        } else if (availableTeam > 0) {
          const pctOfCapacity = Math.min(Math.round((bookedJobs / (availableTeam * 7)) * 100), 100);
          capacityCandidates.push({
            rank: 2,
            tone: 'sage',
            metric: `${pctOfCapacity}%`,
            metricLabel: 'of team capacity booked',
            scope: `${topCategory} · ${label}`,
            detail: `Your team has room for more ${topCategory.toLowerCase()} jobs this week. Review their availability.`,
            action: 'See schedule',
            to: '/schedule',
          });
        }
      }

      // Same variety-first pick as the Home screen's "Needs attention": one of
      // each tone before repeating, capped at 3.
      capacityCandidates.sort((a, b) => a.rank - b.rank);
      const byTone = new Map<number, any[]>();
      for (const c of capacityCandidates) {
        if (!byTone.has(c.rank)) byTone.set(c.rank, []);
        byTone.get(c.rank)!.push(c);
      }
      const pickedNotes: any[] = [];
      for (const [, items] of [...byTone.entries()].sort((a, b) => a[0] - b[0])) {
        if (pickedNotes.length < 3 && items[0]) pickedNotes.push(items[0]);
      }
      const capacityNotes = pickedNotes.slice(0, 3).map(({ rank, ...rest }) => rest);

      const [[rangeEndRow]]: any = await pool.query(
        `SELECT DATE_SUB(DATE_ADD(?, INTERVAL 4 WEEK), INTERVAL 1 DAY) AS d`,
        [nextMonday]
      );
      const range = {
        label: `Likely revenue, ${shortLabel(nextMonday)} – ${shortLabel(rangeEndRow.d)}`,
        low: money(totalLow),
        high: money(totalHigh),
        booked: money(totalBooked),
        bookedJobs: totalBookedJobs,
      };

      return res.json({ range, weeks, capacityNotes });
    } catch (error) {
      console.error('[GET /api/vendor/forecast]', error);
      return res.status(500).json({ error: 'Failed to load vendor forecast.' });
    }
  });

  // Expenses page: recent expenses, jobs they can be linked to, the team's pay
  // rates, and a real "cost per job" breakdown (last 30 days) computed from
  // completed/paid jobs' `net`, each assignee's pay rate, and any expenses
  // explicitly linked to that job. Costs that were never logged (or logged
  // without a job link) simply aren't counted — this never estimates or
  // fabricates a number it can't back with a row in the DB.
  router.get('/expenses', async (req, res) => {
    try {
      const session = await requireVendorSession(req, res);
      if (!session) return;
      if (!canSeeVendorMoney(session.role)) {
        return res.status(403).json({ error: 'Only the owner can view Expenses.' });
      }
      const vendorId = session.vendorId;

      const [expenseRows]: any = await pool.query(
        `SELECT e.id, e.category, e.note, e.amount, e.expense_date, e.job_id,
              j.service_label, j.customer_name
         FROM expenses e
         LEFT JOIN jobs j ON j.id = e.job_id
        WHERE e.vendor_id = ?
        ORDER BY e.expense_date DESC, e.id DESC
        LIMIT 50`,
        [vendorId]
      );
      const expenses = (expenseRows as any[]).map((e) => ({
        id: e.id,
        category: e.category,
        note: e.note,
        amount: money(e.amount),
        date: shortLabel(e.expense_date),
        job: e.job_id ? `${e.service_label} · ${e.customer_name}` : null,
      }));

      const [[totalRow]]: any = await pool.query(
        `SELECT COALESCE(SUM(amount), 0) AS total FROM expenses WHERE vendor_id = ?`,
        [vendorId]
      );

      // Recent jobs this vendor can link a new expense to.
      const [jobRows]: any = await pool.query(
        `SELECT id, service_label, customer_name
         FROM jobs
        WHERE vendor_id = ? AND status != 'cancelled'
          AND window_start >= DATE_SUB(NOW(), INTERVAL 30 DAY)
        ORDER BY window_start DESC
        LIMIT 40`,
        [vendorId]
      );
      const linkableJobs = (jobRows as any[]).map((j) => ({ id: j.id, label: `${j.service_label} · ${j.customer_name}` }));

      const [staffRows]: any = await pool.query(
        `SELECT id, name, pay_mode, pay_rate FROM service_providers
        WHERE vendor_id = ? AND status != 'inactive'
        ORDER BY name`,
        [vendorId]
      );
      const staff = (staffRows as any[]).map((s) => ({ id: s.id, name: s.name, mode: s.pay_mode, rate: money(s.pay_rate) }));

      const [[costBounds]]: any = await pool.query(
        `SELECT DATE_SUB(NOW(), INTERVAL 30 DAY) AS start, NOW() AS end`
      );
      // Cost per job, last 30 days: only service labels with at least one
      // completed/paid job, averaged across however many of those jobs exist.
      const [costRows]: any = await pool.query(
        `SELECT j.service_label AS label,
              COUNT(*) AS job_count,
              SUM(j.net) AS earn,
              SUM(CASE
                    WHEN sp.id IS NULL THEN 0
                    WHEN sp.pay_mode = 'job' THEN sp.pay_rate
                    ELSE sp.pay_rate * (GREATEST(COALESCE(TIMESTAMPDIFF(MINUTE, j.window_start, j.window_end), 120), 0) / 60.0)
                  END) AS staff,
              SUM(COALESCE(ex.total, 0)) AS supplies
         FROM jobs j
         LEFT JOIN service_providers sp ON sp.id = j.assignee_provider_id
         LEFT JOIN (SELECT job_id, SUM(amount) AS total FROM expenses WHERE vendor_id = ? AND job_id IS NOT NULL GROUP BY job_id) ex
           ON ex.job_id = j.id
        WHERE j.vendor_id = ? AND j.status IN ('completed', 'paid')
          AND COALESCE(j.completed_at, j.paid_at) >= ? AND COALESCE(j.completed_at, j.paid_at) < ?
        GROUP BY j.service_label
        ORDER BY job_count DESC`,
        [vendorId, vendorId, costBounds.start, costBounds.end]
      );
      const costs = new Map<string, { label: string; jobCount: number; earn: number; staff: number; supplies: number }>();
      for (const r of costRows as any[]) {
        costs.set(r.label, {
          label: r.label, jobCount: Number(r.job_count),
          earn: Number(r.earn), staff: Number(r.staff), supplies: Number(r.supplies),
        });
      }
      const marketplace = await marketplaceMemberWork(vendorId, {
        from: costBounds.start, to: costBounds.end, dateBasis: 'completed', includeStaffCost: true,
      });
      for (const visit of marketplace) {
        if (visit.pricingPending) continue;
        const r = costs.get(visit.serviceLabel) || { label: visit.serviceLabel, jobCount: 0, earn: 0, staff: 0, supplies: 0 };
        r.jobCount++;
        r.earn += visit.net || 0;
        r.staff += visit.staffCost || 0;
        costs.set(r.label, r);
      }
      const costPerJob = [...costs.values()].sort((a, b) => b.jobCount - a.jobCount).map((r) => {
        const earn = money(r.earn / r.jobCount);
        const staffCost = money(r.staff / r.jobCount);
        const supplies = money(r.supplies / r.jobCount);
        const net = money(earn - staffCost - supplies);
        return {
          label: r.label,
          jobCount: r.jobCount,
          earn,
          staff: staffCost,
          supplies,
          net,
          margin: earn > 0 ? Math.round((net / earn) * 100) : 0,
        };
      });

      return res.json({
        expenses,
        total: money(totalRow.total),
        categories: EXPENSE_CATEGORIES,
        linkableJobs,
        staff,
        costPerJob,
        pricingPending: marketplace.filter((visit) => visit.pricingPending).length,
      });
    } catch (error) {
      console.error('[GET /api/vendor/expenses]', error);
      return res.status(500).json({ error: 'Failed to load expenses.' });
    }
  });

  router.post('/expenses', async (req, res) => {
    try {
      const session = await requireVendorSession(req, res);
      if (!session) return;
      if (!canSeeVendorMoney(session.role)) {
        return res.status(403).json({ error: 'Only the owner can add expenses.' });
      }

      const { category, note, amount, jobId } = req.body || {};
      if (!EXPENSE_CATEGORIES.includes(category)) {
        return res.status(400).json({ error: `Category must be one of: ${EXPENSE_CATEGORIES.join(', ')}.` });
      }
      if (!String(note || '').trim()) {
        return res.status(400).json({ error: 'A note is required.' });
      }
      const amt = Number(amount);
      if (!Number.isFinite(amt) || amt <= 0) {
        return res.status(400).json({ error: 'Amount must be a positive number.' });
      }

      let jobIdValue: number | null = null;
      if (jobId) {
        const [jobRows]: any = await pool.query(
          'SELECT id FROM jobs WHERE id = ? AND vendor_id = ?',
          [jobId, session.vendorId]
        );
        if (!(jobRows as any[])[0]) {
          return res.status(400).json({ error: 'That job was not found.' });
        }
        jobIdValue = Number(jobId);
      }

      const [result]: any = await pool.query(
        `INSERT INTO expenses (vendor_id, job_id, category, note, amount)
       VALUES (?, ?, ?, ?, ?)`,
        [session.vendorId, jobIdValue, category, String(note).trim().slice(0, 255), amt]
      );

      return res.status(201).json({ success: true, id: result.insertId });
    } catch (error) {
      console.error('[POST /api/vendor/expenses]', error);
      return res.status(500).json({ error: 'Failed to add expense.' });
    }
  });
}
