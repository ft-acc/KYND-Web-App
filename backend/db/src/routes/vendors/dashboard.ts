// dashboard routes for the vendors router.
import { Router } from 'express';
import pool from '../../core/db';
import { DATE_RE, VISIT_FROM_SQL, VISIT_SCOPE_SQL, VISIT_DATE_SQL, VISIT_STATUS_SQL } from './shared';

export function register(router: Router) {
  router.get('/dashboard', async (req, res) => {
    try {
      let from = String(req.query.from || '');
      let to = String(req.query.to || '');
      if (!DATE_RE.test(from) || !DATE_RE.test(to)) {
        const [rangeRows]: any = await pool.query(
          'SELECT DATE_FORMAT(DATE_SUB(CURDATE(), INTERVAL 29 DAY), "%Y-%m-%d") AS f, DATE_FORMAT(CURDATE(), "%Y-%m-%d") AS t'
        );
        from = rangeRows[0].f;
        to = rangeRows[0].t;
      } else if (from > to) {
        [from, to] = [to, from];
      }

      const rangeDays = (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000;
      if (!Number.isFinite(rangeDays) || rangeDays < 0 || rangeDays > 400) {
        return res.status(400).json({ error: 'Date range must be at most 400 days.' });
      }
      const range = [from, to];

      // Vendor baseline — vendors with no work in the range still appear in the
      // comparison table with zeroed metrics.
      const [vendorRows]: any = await pool.query(
        `SELECT id, name, city, status, onboarding_status FROM vendors ORDER BY name`
      );

      // Job rollup per vendor. Revenue counts completed Kynd jobs at the
      // customer's price (bookings.total), vendor cost at the agreed net; own
      // jobs' gross stays in its own bucket — the platform earns nothing there.
      const [jobRows]: any = await pool.query(
        `SELECT j.vendor_id,
              COUNT(*) AS jobs,
              SUM(j.source = 'kynd') AS kynd_jobs,
              SUM(j.source = 'own') AS own_jobs,
              SUM(j.status = 'accepted') AS pending_jobs,
              SUM(j.status = 'assigned') AS assigned_jobs,
              SUM(j.status = 'in_progress') AS in_progress_jobs,
              SUM(j.status IN ('completed', 'paid')) AS completed_jobs,
              SUM(j.status = 'cancelled') AS cancelled_jobs,
              COALESCE(SUM(IF(j.status IN ('completed', 'paid') AND j.source = 'kynd',
                              COALESCE(b.total, j.gross), 0)), 0) AS revenue,
              COALESCE(SUM(IF(j.status IN ('completed', 'paid') AND j.source = 'kynd',
                              j.net, 0)), 0) AS vendor_cost,
              COALESCE(SUM(IF(j.status IN ('completed', 'paid') AND j.source = 'own',
                              j.gross, 0)), 0) AS own_revenue
         FROM jobs j
         LEFT JOIN bookings b ON b.id = j.booking_id
        WHERE DATE(j.window_start) BETWEEN ? AND ?
        GROUP BY j.vendor_id`,
        range
      );

      // Marketplace visit rollup per vendor (status + money in one pass).
      const [visitRows]: any = await pool.query(
        `SELECT f.vendor_id,
              COUNT(*) AS visits,
              SUM(${VISIT_STATUS_SQL} = 'upcoming') AS upcoming_visits,
              SUM(${VISIT_STATUS_SQL} = 'completed') AS completed_visits,
              SUM(${VISIT_STATUS_SQL} = 'cancelled') AS cancelled_visits,
              COALESCE(SUM(IF(${VISIT_STATUS_SQL} = 'completed', f.customer_total, 0)), 0) AS revenue,
              COALESCE(SUM(IF(${VISIT_STATUS_SQL} = 'completed', f.net, 0)), 0) AS vendor_cost
         ${VISIT_FROM_SQL}
         ${VISIT_SCOPE_SQL}
          AND ${VISIT_DATE_SQL} BETWEEN ? AND ?
        GROUP BY f.vendor_id`,
        range
      );

      // Average on-site duration (hours) per vendor + category.
      const [jobTimeRows]: any = await pool.query(
        `SELECT j.vendor_id, COALESCE(NULLIF(j.category, ''), 'Other') AS category,
              AVG(TIMESTAMPDIFF(MINUTE, j.started_at, j.completed_at) / 60) AS avg_hours,
              COUNT(*) AS jobs
         FROM jobs j
        WHERE j.status IN ('completed', 'paid')
          AND j.started_at IS NOT NULL AND j.completed_at IS NOT NULL
          AND j.completed_at > j.started_at
          AND DATE(j.window_start) BETWEEN ? AND ?
        GROUP BY j.vendor_id, category`,
        range
      );
      const [visitTimeRows]: any = await pool.query(
        `SELECT f.vendor_id, COALESCE(cc.name, 'Other') AS category,
              AVG(TIMESTAMPDIFF(MINUTE, w.started_at, COALESCE(f.completed_at, o.completed_at)) / 60) AS avg_hours,
              COUNT(*) AS jobs
         ${VISIT_FROM_SQL}
          JOIN booking_visit_work w
            ON w.booking_id = f.booking_id AND w.occurrence_key = f.occurrence_key
          LEFT JOIN catalog_services cs
            ON cs.id = CAST(JSON_UNQUOTE(JSON_EXTRACT(f.rate_items, '$[0].catalogId')) AS UNSIGNED)
          LEFT JOIN catalog_categories cc ON cc.id = cs.category_id
         ${VISIT_SCOPE_SQL}
          AND w.started_at IS NOT NULL
          AND COALESCE(f.completed_at, o.completed_at) IS NOT NULL
          AND COALESCE(f.completed_at, o.completed_at) > w.started_at
          AND ${VISIT_DATE_SQL} BETWEEN ? AND ?
        GROUP BY f.vendor_id, category`,
        range
      );

      // Reviews via the marketplace provider's vendor link, and via the booking
      // itself for offer-claimed jobs (whose provider_id was released).
      const [providerReviewRows]: any = await pool.query(
        `SELECT sp.vendor_id, COUNT(*) AS reviews, AVG(r.rating) AS avg_rating
         FROM reviews r
         JOIN service_providers sp ON sp.id = r.provider_id
        WHERE sp.vendor_id IS NOT NULL AND DATE(r.created_at) BETWEEN ? AND ?
        GROUP BY sp.vendor_id`,
        range
      );
      const [bookingReviewRows]: any = await pool.query(
        `SELECT b.vendor_id, COUNT(*) AS reviews, AVG(r.rating) AS avg_rating
         FROM reviews r
         JOIN bookings b ON b.id = r.booking_id
        WHERE b.vendor_id IS NOT NULL AND DATE(r.created_at) BETWEEN ? AND ?
        GROUP BY b.vendor_id`,
        range
      );

      const [expenseRows]: any = await pool.query(
        `SELECT vendor_id, COALESCE(SUM(amount), 0) AS total
         FROM expenses WHERE expense_date BETWEEN ? AND ? GROUP BY vendor_id`,
        range
      );

      const [offerRows]: any = await pool.query(
        `SELECT status, COUNT(*) AS count FROM offers
        WHERE DATE(created_at) BETWEEN ? AND ? GROUP BY status`,
        range
      );

      // Daily trend of completed work and its customer-facing value.
      const [trendRows]: any = await pool.query(
        `SELECT day, SUM(completed) AS completed, SUM(revenue) AS revenue
         FROM (
           SELECT DATE(j.window_start) AS day,
                  SUM(j.status IN ('completed', 'paid')) AS completed,
                  COALESCE(SUM(IF(j.status IN ('completed', 'paid') AND j.source = 'kynd',
                                  COALESCE(b.total, j.gross), 0)), 0) AS revenue
             FROM jobs j
             LEFT JOIN bookings b ON b.id = j.booking_id
            WHERE DATE(j.window_start) BETWEEN ? AND ?
            GROUP BY DATE(j.window_start)
           UNION ALL
           SELECT ${VISIT_DATE_SQL} AS day,
                  SUM(${VISIT_STATUS_SQL} = 'completed') AS completed,
                  COALESCE(SUM(IF(${VISIT_STATUS_SQL} = 'completed', f.customer_total, 0)), 0) AS revenue
             ${VISIT_FROM_SQL}
             ${VISIT_SCOPE_SQL}
              AND ${VISIT_DATE_SQL} BETWEEN ? AND ?
            GROUP BY ${VISIT_DATE_SQL}
         ) d
        GROUP BY day
        ORDER BY day`,
        [...range, ...range]
      );

      const [[payoutSummary]]: any = await pool.query(
        `SELECT COUNT(IF(status = 'pending', 1, NULL)) AS pending_count,
              COALESCE(SUM(IF(status = 'pending', net, 0)), 0) AS pending_total,
              COALESCE(SUM(IF(status = 'scheduled', net, 0)), 0) AS scheduled_total,
              COALESCE(SUM(IF(status = 'paid' AND DATE(paid_at) BETWEEN ? AND ?, net, 0)), 0) AS paid_in_range
         FROM vendor_payouts`,
        range
      );

      // ---- Assemble per-vendor comparison rows --------------------------------
      const byVendor = new Map<number, any>();
      const row = (vendorId: number) => {
        if (!byVendor.has(vendorId)) {
          byVendor.set(vendorId, {
            jobs: 0, visits: 0, pending: 0, active: 0, completed: 0, cancelled: 0,
            revenue: 0, vendorCost: 0, ownRevenue: 0, expenses: 0,
            ratingSum: 0, reviews: 0, timeWeight: 0, timeSum: 0,
          });
        }
        return byVendor.get(vendorId);
      };

      for (const r of jobRows as any[]) {
        const v = row(Number(r.vendor_id));
        const jobs = Number(r.jobs) || 0;
        v.jobs += jobs;
        v.pending += Number(r.pending_jobs) || 0;
        v.active += (Number(r.assigned_jobs) || 0) + (Number(r.in_progress_jobs) || 0);
        v.completed += Number(r.completed_jobs) || 0;
        v.cancelled += Number(r.cancelled_jobs) || 0;
        v.revenue += Number(r.revenue) || 0;
        v.vendorCost += Number(r.vendor_cost) || 0;
        v.ownRevenue += Number(r.own_revenue) || 0;
      }
      for (const r of visitRows as any[]) {
        const v = row(Number(r.vendor_id));
        const visits = Number(r.visits) || 0;
        v.visits += visits;
        v.pending += Number(r.upcoming_visits) || 0;
        v.completed += Number(r.completed_visits) || 0;
        v.cancelled += Number(r.cancelled_visits) || 0;
        v.revenue += Number(r.revenue) || 0;
        v.vendorCost += Number(r.vendor_cost) || 0;
      }
      for (const r of [...jobTimeRows, ...visitTimeRows] as any[]) {
        const v = row(Number(r.vendor_id));
        const n = Number(r.jobs) || 0;
        v.timeSum += (Number(r.avg_hours) || 0) * n;
        v.timeWeight += n;
      }
      for (const r of [...providerReviewRows, ...bookingReviewRows] as any[]) {
        const v = row(Number(r.vendor_id));
        const n = Number(r.reviews) || 0;
        v.ratingSum += (Number(r.avg_rating) || 0) * n;
        v.reviews += n;
      }
      for (const r of expenseRows as any[]) {
        row(Number(r.vendor_id)).expenses += Number(r.total) || 0;
      }

      const vendors = (vendorRows as any[]).map((vendor) => {
        const v = byVendor.get(Number(vendor.id)) || {
          jobs: 0, visits: 0, pending: 0, active: 0, completed: 0, cancelled: 0,
          revenue: 0, vendorCost: 0, ownRevenue: 0, expenses: 0,
          ratingSum: 0, reviews: 0, timeWeight: 0, timeSum: 0,
        };
        const workload = v.jobs + v.visits;
        const closed = v.completed + v.cancelled;
        return {
          id: vendor.id,
          name: vendor.name,
          city: vendor.city,
          status: vendor.status,
          onboardingStatus: vendor.onboarding_status || 'approved',
          jobs: v.jobs,
          visits: v.visits,
          workload,
          pending: v.pending,
          active: v.active,
          completed: v.completed,
          cancelled: v.cancelled,
          completionRate: closed > 0 ? Math.round((v.completed / closed) * 100) : null,
          revenue: Math.round(v.revenue * 100) / 100,
          vendorCost: Math.round(v.vendorCost * 100) / 100,
          ownRevenue: Math.round(v.ownRevenue * 100) / 100,
          expenses: Math.round(v.expenses * 100) / 100,
          avgRating: v.reviews > 0 ? Math.round((v.ratingSum / v.reviews) * 100) / 100 : null,
          reviews: v.reviews,
          avgCompletionHours: v.timeWeight > 0 ? Math.round((v.timeSum / v.timeWeight) * 10) / 10 : null,
        };
      });

      // Composite ranking: share of completed work (40), share of Kynd revenue
      // (30), customer rating (20 — unrated vendors score a neutral 3.5/5), and
      // completion rate (10). Shares keep the score meaningful with any number
      // of vendors instead of absolute thresholds.
      const maxCompleted = Math.max(1, ...vendors.map((v) => v.completed));
      const maxRevenue = Math.max(1, ...vendors.map((v) => v.revenue));
      for (const v of vendors) {
        const score =
          40 * (v.completed / maxCompleted) +
          30 * (v.revenue / maxRevenue) +
          20 * (((v.avgRating ?? 3.5)) / 5) +
          10 * ((v.completionRate ?? 0) / 100);
        (v as any).score = Math.round(score * 10) / 10;
      }
      vendors.sort((a, b) => (b as any).score - (a as any).score);

      // ---- Totals --------------------------------------------------------------
      const totals = { pending: 0, active: 0, completed: 0, cancelled: 0, jobs: 0, visits: 0,
        revenue: 0, vendorCost: 0, ownRevenue: 0, expenses: 0, ratingSum: 0, reviews: 0,
        timeSum: 0, timeWeight: 0 };
      for (const v of byVendor.values()) {
        totals.jobs += v.jobs;
        totals.visits += v.visits;
        totals.pending += v.pending;
        totals.active += v.active;
        totals.completed += v.completed;
        totals.cancelled += v.cancelled;
        totals.revenue += v.revenue;
        totals.vendorCost += v.vendorCost;
        totals.ownRevenue += v.ownRevenue;
        totals.expenses += v.expenses;
        totals.ratingSum += v.ratingSum;
        totals.reviews += v.reviews;
        totals.timeSum += v.timeSum;
        totals.timeWeight += v.timeWeight;
      }

      const offers: Record<string, number> = {};
      for (const r of offerRows as any[]) offers[r.status] = Number(r.count) || 0;

      const platformFees = totals.revenue - totals.vendorCost;
      const netMargin = platformFees - totals.expenses;

      return res.json({
        range: { from, to },
        kpi: {
          revenue: Math.round(totals.revenue * 100) / 100,
          vendorCost: Math.round(totals.vendorCost * 100) / 100,
          platformFees: Math.round(platformFees * 100) / 100,
          overheads: Math.round(totals.expenses * 100) / 100,
          netMargin: Math.round(netMargin * 100) / 100,
          marginPct: totals.revenue > 0 ? Math.round((netMargin / totals.revenue) * 1000) / 10 : 0,
          ownRevenue: Math.round(totals.ownRevenue * 100) / 100,
          jobs: totals.jobs,
          visits: totals.visits,
          workload: totals.jobs + totals.visits,
          pending: totals.pending,
          active: totals.active,
          completed: totals.completed,
          cancelled: totals.cancelled,
          avgRating: totals.reviews > 0 ? Math.round((totals.ratingSum / totals.reviews) * 100) / 100 : null,
          reviews: totals.reviews,
          avgCompletionHours: totals.timeWeight > 0
            ? Math.round((totals.timeSum / totals.timeWeight) * 10) / 10
            : null,
          payoutsPending: Number(payoutSummary?.pending_count) || 0,
          payoutsPendingTotal: Number(payoutSummary?.pending_total) || 0,
          payoutsScheduledTotal: Number(payoutSummary?.scheduled_total) || 0,
          payoutsPaidInRange: Number(payoutSummary?.paid_in_range) || 0,
        },
        offers: {
          open: offers.open || 0,
          accepted: offers.accepted || 0,
          declined: offers.declined || 0,
          expired: offers.expired || 0,
          taken: offers.taken || 0,
        },
        byCategory: Object.values(
          ([...jobTimeRows, ...visitTimeRows] as any[]).reduce((acc: any, r: any) => {
            const key = r.category || 'Other';
            const n = Number(r.jobs) || 0;
            if (!acc[key]) acc[key] = { category: key, jobs: 0, timeSum: 0 };
            acc[key].jobs += n;
            acc[key].timeSum += (Number(r.avg_hours) || 0) * n;
            return acc;
          }, {})
        ).map((c: any) => ({
          category: c.category,
          jobs: c.jobs,
          avgHours: Math.round((c.timeSum / c.jobs) * 10) / 10,
        })).sort((a: any, b: any) => b.jobs - a.jobs),
        trend: (trendRows as any[]).map((r) => ({
          date: String(r.day).slice(0, 10),
          completed: Number(r.completed) || 0,
          revenue: Math.round((Number(r.revenue) || 0) * 100) / 100,
        })),
        vendors,
      });
    } catch (error) {
      console.error('[GET /api/vendors/dashboard]', error);
      return res.status(500).json({ error: 'Failed to load the vendor dashboard.' });
    }
  });
}
