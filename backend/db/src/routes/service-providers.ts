import { Router } from 'express';
import pool from '../core/db';
import bcrypt from 'bcryptjs';
import { canonicalSkillTags } from '../lib/providerSkills';
import { parseJsonColumn } from '../core/values';

const router = Router();

function parseServices(value: unknown): string[] {
  const parsed = parseJsonColumn(value);
  if (Array.isArray(parsed)) return parsed.map(String).filter(Boolean);
  if (typeof parsed === 'string') return parsed.split(',').map((s) => s.trim()).filter(Boolean);
  return [];
}

// GET all service providers
router.get('/', async (_req, res) => {
  try {
    const [rows] = await pool.query(
      `SELECT 
        sp.id,
        sp.name,
        sp.email,
        sp.mobile,
        sp.services,
        sp.city,
        sp.status,
        sp.rating,
        sp.total_jobs,
        sp.avatar,
        sp.working_hours,
        sp.joined,
        sp.created_at,
        sp.vendor_id,
        v.name AS vendor_name
      FROM service_providers sp
      LEFT JOIN vendors v ON v.id = sp.vendor_id
      ORDER BY sp.created_at DESC`
    );
    const data = (rows as any[]).map((row) => ({
      ...row,
      services: parseServices(row.services),
      working_hours: row.working_hours == null ? null : parseJsonColumn(row.working_hours),
    }));
    return res.status(200).json({ data });
  } catch (error) {
    console.error('[GET /api/service-providers]', error);
    return res.status(500).json({ error: 'Failed to fetch service providers' });
  }
});

// POST create new service provider
router.post('/', async (req, res) => {
  try {
    const body = req.body;
    const { name, email, mobile, services, city, status = 'active', avatar, working_hours, password } = body;

    if (!name || !email || !mobile || !services || !city) {
      return res.status(400).json({ error: 'Missing required fields' });
    }

    // Skill tags drive /api/availability + booking auto-assign — only real
    // catalog names can ever match, so reject typos instead of storing them.
    const { tags: skillTags, unknown: unknownSkills } = await canonicalSkillTags(services);
    if (unknownSkills.length) {
      return res.status(400).json({
        error: `Unknown ${unknownSkills.length === 1 ? 'service' : 'services'}: ${unknownSkills.join(', ')}`,
      });
    }

    // Optional login password for the provider portal.
    const passwordHash = password ? await bcrypt.hash(password, 10) : null;

    const [result] = await pool.query(
      `INSERT INTO service_providers (name, email, password_hash, mobile, services, city, status, avatar, working_hours)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [name, email.trim().toLowerCase(), passwordHash, mobile, JSON.stringify(skillTags), city, status, avatar || null, working_hours ? JSON.stringify(working_hours) : null]
    );

    return res.status(201).json({
      success: true,
      id: (result as any).insertId
    });
  } catch (error) {
    console.error('[POST /api/service-providers]', error);
    return res.status(500).json({ error: 'Failed to create service provider' });
  }
});

// PUT update service provider
router.put('/', async (req, res) => {
  try {
    const body = req.body;
    const { id, name, email, mobile, services, city, status, avatar, working_hours, password } = body;

    if (!id) {
      return res.status(400).json({ error: 'Provider ID is required' });
    }

    const { tags: skillTags, unknown: unknownSkills } = await canonicalSkillTags(services);
    if (unknownSkills.length) {
      return res.status(400).json({
        error: `Unknown ${unknownSkills.length === 1 ? 'service' : 'services'}: ${unknownSkills.join(', ')}`,
      });
    }

    // Only update the password when a new one is explicitly provided.
    if (password) {
      const passwordHash = await bcrypt.hash(password, 10);
      await pool.query(
        'UPDATE service_providers SET password_hash = ?, session_version = session_version + 1 WHERE id = ?',
        [passwordHash, id]
      );
    }

    const [result] = await pool.query(
      `UPDATE service_providers
       SET session_version = session_version + IF(? IS NOT NULL AND status <> ?, 1, 0),
           name = ?, email = ?, mobile = ?, services = ?, city = ?, status = ?, avatar = ?, working_hours = ?
       WHERE id = ?`,
      [status, status, name, email.trim().toLowerCase(), mobile, JSON.stringify(skillTags), city, status, avatar, working_hours ? JSON.stringify(working_hours) : null, id]
    );

    return res.status(200).json({ success: true });
  } catch (error) {
    console.error('[PUT /api/service-providers]', error);
    return res.status(500).json({ error: 'Failed to update service provider' });
  }
});

// DELETE service provider
router.delete('/', async (req, res) => {
  try {
    const id = req.query.id;

    if (!id) {
      return res.status(400).json({ error: 'Provider ID is required' });
    }

    await pool.query('DELETE FROM service_providers WHERE id = ?', [id]);

    return res.status(200).json({ success: true });
  } catch (error) {
    console.error('[DELETE /api/service-providers]', error);
    return res.status(500).json({ error: 'Failed to delete service provider' });
  }
});

export default router;
