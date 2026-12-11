// invoices routes for the vendor router.
import { Router } from 'express';
import pool from '../../core/db';
import { canSeeVendorMoney } from '../../core/session';
import { money } from '../../core/values';
import { requireVendorSession, dayLabel, shortLabel } from './shared';

export function register(router: Router) {
  // Invoices page. Vendors invoice their own-customer jobs (source 'own') once
  // the work is finished — Kynd-booked work is settled through vendor_payouts
  // instead, so it's never invoiceable here. "Overdue" is derived from
  // due_date on read, not stored.
  router.get('/invoices', async (req, res) => {
    try {
      const session = await requireVendorSession(req, res);
      if (!session) return;
      if (!canSeeVendorMoney(session.role)) {
        return res.status(403).json({ error: 'Only the owner can view Invoices.' });
      }
      const vendorId = session.vendorId;

      const [invoiceRows]: any = await pool.query(
        `SELECT i.id, i.customer_name, i.description, i.amount, i.due_date, i.paid_at,
              CASE WHEN i.status = 'sent' AND i.due_date < CURDATE() THEN 'overdue' ELSE i.status END AS status
         FROM invoices i
        WHERE i.vendor_id = ? AND i.status != 'cancelled'
        ORDER BY i.id DESC
        LIMIT 50`,
        [vendorId]
      );
      const invoices = (invoiceRows as any[]).map((i) => ({
        id: i.id,
        invoiceNo: `INV-${String(i.id).padStart(4, '0')}`,
        customer: i.customer_name,
        desc: i.description,
        due: `due ${shortLabel(i.due_date)}`,
        amount: money(i.amount),
        status: i.status,
      }));

      // Finished own-customer jobs that don't have an active invoice yet.
      const [jobRows]: any = await pool.query(
        `SELECT j.id, j.customer_name, j.customer_address, j.customer_area,
              j.service_label, j.window_start, j.gross, sp.name AS worker
         FROM jobs j
         LEFT JOIN service_providers sp ON sp.id = j.assignee_provider_id
        WHERE j.vendor_id = ? AND j.source = 'own' AND j.status = 'completed'
          AND NOT EXISTS (
            SELECT 1 FROM invoices i WHERE i.job_id = j.id AND i.status != 'cancelled'
          )
        ORDER BY j.window_start DESC
        LIMIT 40`,
        [vendorId]
      );
      const invoiceableJobs = (jobRows as any[]).map((j) => ({
        id: j.id,
        customer: j.customer_name,
        service: j.service_label,
        when: dayLabel(j.window_start),
        worker: j.worker,
        amount: money(j.gross),
        address: [j.customer_address, j.customer_area].filter(Boolean).join(', '),
      }));

      const [vendorRows]: any = await pool.query(
        'SELECT name, mobile, city FROM vendors WHERE id = ?',
        [vendorId]
      );
      const vendor = vendorRows?.[0] || {};

      const [[maxRow]]: any = await pool.query(
        'SELECT COALESCE(MAX(id), 0) AS max_id FROM invoices WHERE vendor_id = ?',
        [vendorId]
      );
      const [[dueRow]]: any = await pool.query(
        'SELECT CURDATE() AS issued, DATE_ADD(CURDATE(), INTERVAL 14 DAY) AS due'
      );

      return res.json({
        invoices,
        invoiceableJobs,
        vendor: { name: vendor.name, mobile: vendor.mobile, city: vendor.city },
        nextInvoiceNo: `INV-${String(Number(maxRow.max_id) + 1).padStart(4, '0')}`,
        previewIssued: `Issued ${shortLabel(dueRow.issued)}`,
        previewDue: `Due ${shortLabel(dueRow.due)}`,
      });
    } catch (error) {
      console.error('[GET /api/vendor/invoices]', error);
      return res.status(500).json({ error: 'Failed to load invoices.' });
    }
  });

  // Create an invoice for a finished own-customer job. All invoice fields are
  // taken from the jobs row — the client only picks which job — so a vendor
  // can't invoice an amount or customer that doesn't match real work.
  router.post('/invoices', async (req, res) => {
    try {
      const session = await requireVendorSession(req, res);
      if (!session) return;
      if (!canSeeVendorMoney(session.role)) {
        return res.status(403).json({ error: 'Only the owner can create invoices.' });
      }

      const { jobId } = req.body || {};
      const [jobRows]: any = await pool.query(
        `SELECT id, customer_name, service_label, gross
         FROM jobs
        WHERE id = ? AND vendor_id = ? AND source = 'own' AND status = 'completed'`,
        [jobId, session.vendorId]
      );
      const job = (jobRows as any[])[0];
      if (!job) {
        return res.status(400).json({ error: 'That job was not found or is not ready to invoice.' });
      }

      const [result]: any = await pool.query(
        `INSERT INTO invoices (vendor_id, job_id, customer_name, description, amount, due_date)
       VALUES (?, ?, ?, ?, ?, DATE_ADD(CURDATE(), INTERVAL 14 DAY))`,
        [session.vendorId, job.id, job.customer_name, job.service_label, job.gross]
      );

      return res.status(201).json({ success: true, id: result.insertId });
    } catch (error: any) {
      if (error?.code === 'ER_DUP_ENTRY') {
        return res.status(409).json({ error: 'That job has already been invoiced.' });
      }
      console.error('[POST /api/vendor/invoices]', error);
      return res.status(500).json({ error: 'Failed to create invoice.' });
    }
  });

  router.patch('/invoices/:id', async (req, res) => {
    try {
      const session = await requireVendorSession(req, res);
      if (!session) return;
      if (!canSeeVendorMoney(session.role)) {
        return res.status(403).json({ error: 'Only the owner can update invoices.' });
      }

      const { status } = req.body || {};
      if (status !== 'paid') {
        return res.status(400).json({ error: 'Only marking an invoice paid is supported.' });
      }

      const [upd]: any = await pool.query(
        `UPDATE invoices SET status = 'paid', paid_at = NOW()
        WHERE id = ? AND vendor_id = ? AND status = 'sent'`,
        [req.params.id, session.vendorId]
      );
      if (upd.affectedRows === 0) {
        return res.status(404).json({ error: 'Invoice not found.' });
      }

      return res.json({ success: true });
    } catch (error) {
      console.error('[PATCH /api/vendor/invoices/:id]', error);
      return res.status(500).json({ error: 'Failed to update invoice.' });
    }
  });
}
