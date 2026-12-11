import { Router } from 'express';
import pool from '../core/db';
import { getSession } from '../core/session';
import { hasAdminAccess } from '../core/session';
import { sgtDateTime } from '../core/values';

const router = Router();

// The browser apps share an API cookie. Require each app to state its expected
// role so a provider cookie cannot accidentally populate the customer inbox.
router.use(async (req, res, next) => {
  const expectedRole = req.get('X-Helpr-Expected-Role');
  if (expectedRole !== 'user' && expectedRole !== 'provider') {
    return res.status(400).json({ error: 'A customer or provider client role is required.' });
  }

  const session = await getSession(req);
  if (!session) return res.status(401).json({ error: 'Authentication required.' });
  if (session.role !== expectedRole) {
    return res.status(403).json({ error: 'Your sign-in is for a different account type. Please sign in again.' });
  }

  req.session = session;
  return next();
});

// GET /api/messages - Get all conversations for the current user
router.get('/', async (req, res) => {
  try {
    const session = req.session || await getSession(req);
    if (!session) {
      return res.status(401).json({ error: 'Authentication required.' });
    }

    let conversations;
    
    if (session.role === 'user') {
      // Upcoming/completed bookings the customer can message (even before first message)
      const [rows]: any = await pool.query(
        `SELECT
          b.id as booking_id,
          b.scheduled_at,
          b.status,
          b.items,
          COALESCE(sp.id, vsp.id) as provider_id,
          COALESCE(sp.name, vsp.name, v.name, 'Service partner') as provider_name,
          COALESCE(sp.avatar, vsp.avatar) as provider_image,
          (SELECT COUNT(*) FROM messages m
           WHERE m.booking_id = b.id
           AND m.sender_type = 'provider'
           AND m.read_at IS NULL) as unread_count,
          (SELECT m.content FROM messages m
           WHERE m.booking_id = b.id
           ORDER BY m.created_at DESC
           LIMIT 1) as last_message,
          (SELECT m.created_at FROM messages m
           WHERE m.booking_id = b.id
           ORDER BY m.created_at DESC
           LIMIT 1) as last_message_at
         FROM bookings b
         LEFT JOIN service_providers sp ON b.provider_id = sp.id
         LEFT JOIN jobs vj ON b.vendor_job_id = vj.id
         LEFT JOIN service_providers vsp ON vj.assignee_provider_id = vsp.id
         LEFT JOIN vendors v ON b.vendor_id = v.id
         WHERE b.user_id = ?
           AND (b.provider_id IS NOT NULL OR vj.assignee_provider_id IS NOT NULL)
           AND b.status IN ('upcoming', 'completed')
         ORDER BY COALESCE(
           (SELECT m.created_at FROM messages m WHERE m.booking_id = b.id ORDER BY m.created_at DESC LIMIT 1),
           b.scheduled_at,
           b.placed_at
         ) DESC`,
        [session.id]
      );
      conversations = rows;
    } else if (session.role === 'provider') {
      // Assigned bookings the provider can message (even before first message)
      const [rows]: any = await pool.query(
        `SELECT
          b.id as booking_id,
          b.scheduled_at,
          b.status,
          b.items,
          u.id as customer_id,
          COALESCE(u.name, 'Customer') as customer_name,
          (SELECT COUNT(*) FROM messages m
           WHERE m.booking_id = b.id
           AND m.sender_type = 'customer'
           AND m.read_at IS NULL) as unread_count,
          (SELECT m.content FROM messages m
           WHERE m.booking_id = b.id
           ORDER BY m.created_at DESC
           LIMIT 1) as last_message,
          (SELECT m.created_at FROM messages m
           WHERE m.booking_id = b.id
           ORDER BY m.created_at DESC
           LIMIT 1) as last_message_at
         FROM bookings b
         LEFT JOIN users u ON b.user_id = u.id
         LEFT JOIN jobs vj ON b.vendor_job_id = vj.id
         WHERE ((COALESCE(b.schedule, '') <> 'recurring' AND b.provider_id = ?)
             OR (b.schedule = 'recurring' AND EXISTS (
               SELECT 1 FROM booking_occurrences o
                WHERE o.booking_id = b.id AND o.provider_id = ? AND o.status = 'upcoming'
             ))
             OR vj.assignee_provider_id = ?)
           AND b.status IN ('upcoming', 'completed')
         ORDER BY COALESCE(
           (SELECT m.created_at FROM messages m WHERE m.booking_id = b.id ORDER BY m.created_at DESC LIMIT 1),
           b.scheduled_at,
           b.placed_at
         ) DESC`,
        [session.id, session.id, session.id]
      );
      conversations = rows;
    } else {
      return res.status(403).json({ error: 'Only customers and providers can access conversations.' });
    }

    return res.status(200).json({ data: conversations });
  } catch (error) {
    console.error('[GET /api/messages]', error);
    return res.status(500).json({ error: 'Failed to fetch conversations' });
  }
});

// GET /api/messages/unread-count - Get total unread message count for notification
router.get('/unread-count', async (req, res) => {
  try {
    const session = req.session || await getSession(req);
    if (!session) {
      return res.status(401).json({ error: 'Authentication required.' });
    }

    let count;
    
    if (session.role === 'user') {
      const [rows]: any = await pool.query(
        `SELECT COUNT(*) as count
         FROM messages m
         INNER JOIN bookings b ON m.booking_id = b.id
         WHERE b.user_id = ?
         AND m.sender_type = 'provider'
         AND m.read_at IS NULL`,
        [session.id]
      );
      count = rows[0].count;
    } else if (session.role === 'provider') {
      const [rows]: any = await pool.query(
        `SELECT COUNT(*) as count
         FROM messages m
         INNER JOIN bookings b ON m.booking_id = b.id
         LEFT JOIN jobs vj ON b.vendor_job_id = vj.id
         WHERE (b.provider_id = ? OR vj.assignee_provider_id = ?)
         AND m.sender_type = 'customer'
         AND m.read_at IS NULL`,
        [session.id, session.id]
      );
      count = rows[0].count;
    } else {
      return res.status(403).json({ error: 'Only customers and providers can access unread count.' });
    }

    return res.status(200).json({ count });
  } catch (error) {
    console.error('[GET /api/messages/unread-count]', error);
    return res.status(500).json({ error: 'Failed to fetch unread count' });
  }
});

// GET /api/messages/:bookingId - List messages for a booking
router.get('/:bookingId', async (req, res) => {
  try {
    const session = req.session || await getSession(req);
    if (!session) {
      return res.status(401).json({ error: 'Authentication required.' });
    }

    const bookingId = req.params.bookingId;

    // Verify the user has access to this booking
    const [bookingRows]: any = await pool.query(
      `SELECT b.user_id, b.provider_id, j.assignee_provider_id
         FROM bookings b
         LEFT JOIN jobs j ON b.vendor_job_id = j.id
        WHERE b.id = ?`,
      [bookingId]
    );

    if (!bookingRows || bookingRows.length === 0) {
      return res.status(404).json({ error: 'Booking not found.' });
    }

    const booking = bookingRows[0];

    // Check access: customer can only see their own bookings, providers their
    // assigned ones — including vendor jobs claimed via offer accept, where
    // bookings.provider_id is NULL and the worker hangs off the jobs row.
    const isCustomer = session.role === 'user' && Number(booking.user_id) === Number(session.id);
    const isProvider = session.role === 'provider' &&
      (Number(booking.provider_id) === Number(session.id) ||
       Number(booking.assignee_provider_id) === Number(session.id));
    const isAdmin = hasAdminAccess(session.role);

    if (!isCustomer && !isProvider && !isAdmin) {
      return res.status(403).json({ error: 'You do not have access to this booking.' });
    }

    // Get messages for this booking
    const [messages]: any = await pool.query(
      `SELECT m.*, 
              u.name AS sender_name,
              sp.name AS provider_name
       FROM messages m
       LEFT JOIN users u ON m.sender_type = 'customer' AND m.sender_id = u.id
       LEFT JOIN service_providers sp ON m.sender_type = 'provider' AND m.sender_id = sp.id
       WHERE m.booking_id = ?
       ORDER BY m.created_at ASC`,
      [bookingId]
    );

    // Mark messages as read for the recipient
    if (isCustomer) {
      await pool.query(
        'UPDATE messages SET read_at = ? WHERE booking_id = ? AND sender_type = ? AND read_at IS NULL',
        [sgtDateTime(new Date()), bookingId, 'provider']
      );
    } else if (isProvider) {
      await pool.query(
        'UPDATE messages SET read_at = ? WHERE booking_id = ? AND sender_type = ? AND read_at IS NULL',
        [sgtDateTime(new Date()), bookingId, 'customer']
      );
    }

    return res.status(200).json({ data: messages });
  } catch (error) {
    console.error('[GET /api/messages/:bookingId]', error);
    return res.status(500).json({ error: 'Failed to fetch messages' });
  }
});

// POST /api/messages/:bookingId - Send a message for a booking
router.post('/:bookingId', async (req, res) => {
  try {
    const session = req.session || await getSession(req);
    if (!session) {
      return res.status(401).json({ error: 'Authentication required.' });
    }

    const bookingId = req.params.bookingId;
    const { content } = req.body;

    if (!content || typeof content !== 'string' || content.trim().length === 0) {
      return res.status(400).json({ error: 'Message content is required.' });
    }

    if (content.trim().length > 2000) {
      return res.status(400).json({ error: 'Message content must be 2000 characters or less.' });
    }

    // Verify the user has access to this booking
    const [bookingRows]: any = await pool.query(
      `SELECT b.user_id, b.provider_id, b.status, b.schedule, j.assignee_provider_id,
              EXISTS (
                SELECT 1 FROM booking_occurrences o
                 WHERE o.booking_id = b.id AND o.provider_id = ? AND o.status = 'upcoming'
              ) AS has_assigned_upcoming_visit
         FROM bookings b
         LEFT JOIN jobs j ON b.vendor_job_id = j.id
        WHERE b.id = ?`,
      [session.id, bookingId]
    );

    if (!bookingRows || bookingRows.length === 0) {
      return res.status(404).json({ error: 'Booking not found.' });
    }

    const booking = bookingRows[0];

    // Only allow messaging for upcoming or in-progress bookings
    if (booking.status !== 'upcoming' && booking.status !== 'completed') {
      return res.status(400).json({ error: 'Messaging is only available for upcoming or completed bookings.' });
    }

    // Determine sender type and validate access
    let senderType: 'customer' | 'provider';
    let senderId: number;

    if (session.role === 'user' && Number(booking.user_id) === Number(session.id)) {
      senderType = 'customer';
      senderId = session.id;
    } else if (session.role === 'provider' && (
      (booking.schedule === 'recurring'
        ? Boolean(Number(booking.has_assigned_upcoming_visit))
        : Number(booking.provider_id) === Number(session.id)) ||
      Number(booking.assignee_provider_id) === Number(session.id)
    )) {
      senderType = 'provider';
      senderId = session.id;
    } else if (hasAdminAccess(session.role)) {
      // Admins can send messages on behalf of either party (optional feature)
      return res.status(403).json({ error: 'Admins cannot send messages directly.' });
    } else {
      return res.status(403).json({ error: 'You do not have access to this booking.' });
    }

    // Insert the message
    const [result] = await pool.query(
      `INSERT INTO messages (booking_id, sender_type, sender_id, content, created_at)
       VALUES (?, ?, ?, ?, ?)`,
      [bookingId, senderType, senderId, content.trim(), sgtDateTime(new Date())]
    );

    const messageId = (result as any).insertId;

    // Fetch the created message with sender info
    const [newMessage]: any = await pool.query(
      `SELECT m.*, 
              u.name AS sender_name,
              sp.name AS provider_name
       FROM messages m
       LEFT JOIN users u ON m.sender_type = 'customer' AND m.sender_id = u.id
       LEFT JOIN service_providers sp ON m.sender_type = 'provider' AND m.sender_id = sp.id
       WHERE m.id = ?`,
      [messageId]
    );

    return res.status(201).json({ data: newMessage[0] });
  } catch (error) {
    console.error('[POST /api/messages/:bookingId]', error);
    return res.status(500).json({ error: 'Failed to send message' });
  }
});

// PUT /api/messages/:bookingId/read - Mark messages as read (optional explicit endpoint)
router.put('/:bookingId/read', async (req, res) => {
  try {
    const session = req.session || await getSession(req);
    if (!session) {
      return res.status(401).json({ error: 'Authentication required.' });
    }

    const bookingId = req.params.bookingId;

    // Verify the user has access to this booking
    const [bookingRows]: any = await pool.query(
      `SELECT b.user_id, b.provider_id, j.assignee_provider_id
         FROM bookings b
         LEFT JOIN jobs j ON b.vendor_job_id = j.id
        WHERE b.id = ?`,
      [bookingId]
    );

    if (!bookingRows || bookingRows.length === 0) {
      return res.status(404).json({ error: 'Booking not found.' });
    }

    const booking = bookingRows[0];

    const isCustomer = session.role === 'user' && Number(booking.user_id) === Number(session.id);
    const isProvider = session.role === 'provider' &&
      (Number(booking.provider_id) === Number(session.id) ||
       Number(booking.assignee_provider_id) === Number(session.id));

    if (!isCustomer && !isProvider && !hasAdminAccess(session.role)) {
      return res.status(403).json({ error: 'You do not have access to this booking.' });
    }

    // Mark appropriate messages as read
    if (isCustomer) {
      await pool.query(
        'UPDATE messages SET read_at = ? WHERE booking_id = ? AND sender_type = ? AND read_at IS NULL',
        [sgtDateTime(new Date()), bookingId, 'provider']
      );
    } else if (isProvider) {
      await pool.query(
        'UPDATE messages SET read_at = ? WHERE booking_id = ? AND sender_type = ? AND read_at IS NULL',
        [sgtDateTime(new Date()), bookingId, 'customer']
      );
    }

    return res.status(200).json({ success: true });
  } catch (error) {
    console.error('[PUT /api/messages/:bookingId/read]', error);
    return res.status(500).json({ error: 'Failed to mark messages as read' });
  }
});

export default router;