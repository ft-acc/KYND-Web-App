// payouts routes for the vendors router.
import { Router } from 'express';
import pool from '../../core/db';
import { attachPeriodJobs, payoutMemberJobs, runVendorPayoutBatch } from '../../lib/payouts';
import { buildPayoutStatementPdf } from '../../lib/pdfStatement';
import { PAYOUT_STATUSES, payoutJson } from './shared';

export function register(router: Router) {
  // All payouts across vendors, newest period first. `?status=` narrows to one
  // status; the summary totals always cover every payout (not the filtered
  // view) so the page's cards don't move when the admin switches tabs.
  router.get('/payouts', async (req, res) => {
    try {
      const status = typeof req.query.status === 'string' ? req.query.status : '';
      const filter = PAYOUT_STATUSES.includes(status) ? 'WHERE p.status = ?' : '';
      const params: any[] = PAYOUT_STATUSES.includes(status) ? [status] : [];

      const [rows]: any = await pool.query(
        `SELECT p.*, v.name AS vendor_name,
              DATE_ADD(p.period_end, INTERVAL 3 DAY) AS expected_date
         FROM vendor_payouts p
         JOIN vendors v ON v.id = p.vendor_id
         ${filter}
        ORDER BY (p.status = 'pending') DESC, p.period_end DESC, p.id DESC
        LIMIT 300`,
        params
      );

      const [[summary]]: any = await pool.query(
        `SELECT COALESCE(SUM(CASE WHEN status = 'pending' THEN net END), 0) AS pending_total,
              COUNT(CASE WHEN status = 'pending' THEN 1 END) AS pending_count,
              COALESCE(SUM(CASE WHEN status = 'scheduled' THEN net END), 0) AS scheduled_total,
              COALESCE(SUM(CASE WHEN status = 'paid' AND paid_at >= DATE_FORMAT(CURDATE(), '%Y-%m-01') THEN net END), 0) AS paid_month_total
         FROM vendor_payouts`
      );

      return res.json({
        payouts: (rows as any[]).map(payoutJson),
        summary: {
          pendingTotal: Number(summary.pending_total) || 0,
          pendingCount: Number(summary.pending_count) || 0,
          scheduledTotal: Number(summary.scheduled_total) || 0,
          paidMonthTotal: Number(summary.paid_month_total) || 0,
        },
      });
    } catch (error) {
      console.error('[GET /api/vendors/payouts]', error);
      return res.status(500).json({ error: 'Failed to load payouts.' });
    }
  });

  // One payout with its member jobs and the vendor's disbursement details —
  // what the admin checks before sending the transfer.
  router.get('/payouts/:id', async (req, res) => {
    try {
      const [rows]: any = await pool.query(
        `SELECT p.*, v.name AS vendor_name, v.contact_email, v.mobile, v.city, v.payout_details,
              DATE_ADD(p.period_end, INTERVAL 3 DAY) AS expected_date
         FROM vendor_payouts p
         JOIN vendors v ON v.id = p.vendor_id
        WHERE p.id = ?`,
        [req.params.id]
      );
      const p = (rows as any[])[0];
      if (!p) return res.status(404).json({ error: 'Payout not found.' });

      let payoutDetails: unknown = null;
      try {
        payoutDetails = typeof p.payout_details === 'string' ? JSON.parse(p.payout_details) : p.payout_details;
      } catch { /* leave null */ }

      const jobs = (await payoutMemberJobs(p)).map((j) => ({
        id: j.id,
        serviceLabel: j.service_label,
        customerName: j.customer_name,
        windowStart: j.window_start,
        gross: Number(j.gross) || 0,
        fee: Number(j.gross) - Number(j.net),
        net: Number(j.net) || 0,
        status: j.status,
      }));

      return res.json({
        payout: payoutJson(p),
        vendor: {
          name: p.vendor_name,
          contactEmail: p.contact_email,
          mobile: p.mobile,
          city: p.city,
          payoutDetails,
        },
        jobs,
      });
    } catch (error) {
      console.error('[GET /api/vendors/payouts/:id]', error);
      return res.status(500).json({ error: 'Failed to load payout.' });
    }
  });

  // Generate payout rows for every vendor — the same sweep the weekly cron
  // runs via POST /api/internal/run-payouts. Idempotent; safe to click freely.
  router.post('/payouts/run', async (_req, res) => {
    try {
      const result = await runVendorPayoutBatch();
      return res.json({ success: true, ...result });
    } catch (error: any) {
      if (error?.status === 409) return res.status(409).json({ error: error.message });
      console.error('[POST /api/vendors/payouts/run]', error);
      return res.status(500).json({ error: 'Failed to run the payout batch.' });
    }
  });

  // Move a payout forward: 'scheduled' → 'pending' (release it early — member
  // jobs get stamped and totals finalised first) or → 'paid' (money sent;
  // member jobs flip to 'paid' with paid_at). Paid rows are terminal.
  router.patch('/payouts/:id', async (req, res) => {
    const conn = await pool.getConnection();
    try {
      const [[lock]]: any = await conn.query("SELECT GET_LOCK('vendor_payout_run', 15) AS acquired");
      if (Number(lock.acquired) !== 1) {
        return res.status(409).json({ error: 'A payout update is in progress. Please try again.' });
      }
      const next = String(req.body?.status || '');
      if (!['pending', 'paid'].includes(next)) {
        return res.status(400).json({ error: 'Status must be "pending" or "paid".' });
      }

      const [rows]: any = await conn.query('SELECT * FROM vendor_payouts WHERE id = ?', [req.params.id]);
      const payout = (rows as any[])[0];
      if (!payout) return res.status(404).json({ error: 'Payout not found.' });
      if (payout.status === 'paid' || payout.status === next) {
        return res.status(400).json({ error: `This payout is already ${payout.status}.` });
      }

      await conn.beginTransaction();

      // A 'scheduled' row's members are still un-stamped — lock in the jobs it
      // covers and finalise totals before moving it on.
      if (payout.status === 'scheduled') {
        await attachPeriodJobs(
          conn, payout.id, payout.vendor_id,
          String(payout.period_start).slice(0, 10), String(payout.period_end).slice(0, 10)
        );
      }

      if (next === 'paid') {
        await conn.query(`UPDATE vendor_payouts SET status = 'paid', paid_at = NOW() WHERE id = ?`, [payout.id]);
        await conn.query(`UPDATE jobs SET status = 'paid', paid_at = NOW() WHERE payout_id = ? AND status = 'completed'`, [payout.id]);
      } else {
        await conn.query(`UPDATE vendor_payouts SET status = 'pending' WHERE id = ?`, [payout.id]);
      }

      await conn.commit();
      return res.json({ success: true, status: next });
    } catch (error) {
      try { await conn.rollback(); } catch { /* already rolled back */ }
      console.error('[PATCH /api/vendors/payouts/:id]', error);
      return res.status(500).json({ error: 'Failed to update payout.' });
    } finally {
      try { await conn.query("SELECT RELEASE_LOCK('vendor_payout_run')"); } catch { /* connection releases it */ }
      conn.release();
    }
  });

  // Same statement the vendor downloads — lets the admin attach it to the
  // transfer or inspect what the vendor sees.
  router.get('/payouts/:id/statement', async (req, res) => {
    try {
      const [rows]: any = await pool.query(
        `SELECT p.*, v.name AS vendor_name, v.contact_email, v.mobile, v.city,
              DATE_ADD(p.period_end, INTERVAL 3 DAY) AS expected_date
         FROM vendor_payouts p
         JOIN vendors v ON v.id = p.vendor_id
        WHERE p.id = ?`,
        [req.params.id]
      );
      const p = (rows as any[])[0];
      if (!p) return res.status(404).json({ error: 'Payout not found.' });

      const jobs = await payoutMemberJobs(p);
      const statementJobs = jobs.map((j) => ({
        day: new Date(String(j.window_start).replace(' ', 'T') + '+08:00')
          .toLocaleDateString('en-SG', { day: 'numeric', month: 'short', timeZone: 'Asia/Singapore' }),
        service: j.service_label || 'Service',
        customer: j.customer_name || '',
        gross: Number(j.gross) || 0,
        fee: Number(j.gross) - Number(j.net),
        net: Number(j.net) || 0,
      }));
      const totals = statementJobs.length > 0
        ? statementJobs.reduce(
            (acc, j) => ({ gross: acc.gross + j.gross, fee: acc.fee + j.fee, net: acc.net + j.net }),
            { gross: 0, fee: 0, net: 0 }
          )
        : { gross: Number(p.gross) || 0, fee: Number(p.fee) || 0, net: Number(p.net) || 0 };

      const pdf = await buildPayoutStatementPdf({
        payoutRef: `PO-${String(p.id).padStart(5, '0')}`,
        generated: `Generated ${new Date().toLocaleDateString('en-SG', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Singapore' })}`,
        vendorName: p.vendor_name || 'Vendor',
        vendorEmail: p.contact_email,
        vendorMobile: p.mobile,
        vendorCity: p.city,
        period: `${String(p.period_start).slice(0, 10)} – ${String(p.period_end).slice(0, 10)}`,
        status: p.status.charAt(0).toUpperCase() + p.status.slice(1),
        statusNote: p.status === 'paid' && p.paid_at
          ? `Paid ${String(p.paid_at).slice(0, 10)}`
          : p.status !== 'paid' && p.expected_date
            ? `Expected ${String(p.expected_date).slice(0, 10)}`
            : null,
        jobs: statementJobs,
        totalGross: totals.gross,
        totalNet: totals.net,
      });

      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="kynd-payout-${p.id}.pdf"`);
      return res.send(pdf);
    } catch (error) {
      console.error('[GET /api/vendors/payouts/:id/statement]', error);
      return res.status(500).json({ error: 'Failed to generate statement.' });
    }
  });
}
