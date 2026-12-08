/**
 * Zero-dependency transactional email delivery for Kynd.
 *
 * Configure any ONE of the supported providers in `.env.local` / `.env`:
 *   - Resend:   RESEND_API_KEY=...
 *   - Postmark: POSTMARK_SERVER_TOKEN=...
 *   - SendGrid: SENDGRID_API_KEY=...
 *
 * Optional:
 *   - EMAIL_FROM="Kynd <hello@kynd.sg>"
 *   - PUBLIC_ORIGIN="https://kyndpro.com"
 *
 * When no provider key is configured, sends are safely skipped with a concise
 * log line so local development and automated tests never fail.
 */

export type EmailMessage = {
  to: string;
  subject: string;
  html: string;
  text: string;
};

export type EmailResult = {
  sent: boolean;
  provider?: 'resend' | 'postmark' | 'sendgrid';
  skipped?: boolean;
  error?: string;
};

function emailFrom(): string {
  return (process.env.EMAIL_FROM || 'Kynd <hello@kynd.sg>').trim();
}

export function publicAppOrigin(): string {
  return (process.env.PUBLIC_ORIGIN || 'https://kyndpro.com').replace(/\/+$/, '');
}

export function isEmailConfigured(): boolean {
  return Boolean(
    process.env.RESEND_API_KEY?.trim()
    || process.env.POSTMARK_SERVER_TOKEN?.trim()
    || process.env.SENDGRID_API_KEY?.trim()
  );
}

function escapeHtml(value: string): string {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function wrapLayout(title: string, bodyHtml: string): string {
  return `<!doctype html>
<html>
<body style="margin:0;padding:0;background:#F5F1EA;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#2E221A;">
  <div style="max-width:560px;margin:24px auto;background:#FFFFFF;border-radius:16px;overflow:hidden;border:1px solid #E8E0D4;">
    <div style="background:#C26D4A;padding:20px 28px;">
      <div style="font-size:20px;font-weight:800;letter-spacing:-0.02em;color:#FFFFFF;">kynd</div>
    </div>
    <div style="padding:28px;">
      <h1 style="margin:0 0 12px;font-size:20px;line-height:1.3;color:#2E221A;">${escapeHtml(title)}</h1>
      ${bodyHtml}
    </div>
    <div style="padding:16px 28px;background:#FAF7F2;border-top:1px solid #EFE8DC;font-size:12px;color:#7A6E65;">
      Need help? Reply to hello@kynd.sg · <a href="${publicAppOrigin()}" style="color:#C26D4A;text-decoration:none;">kyndpro.com</a>
    </div>
  </div>
</body>
</html>`;
}

export async function sendEmail(msg: EmailMessage): Promise<EmailResult> {
  const to = String(msg.to || '').trim();
  if (!to) return { sent: false, skipped: true, error: 'Missing recipient' };

  const resendKey = process.env.RESEND_API_KEY?.trim();
  if (resendKey) {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${resendKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: emailFrom(),
        to: [to],
        subject: msg.subject,
        html: msg.html,
        text: msg.text,
      }),
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      return { sent: false, provider: 'resend', error: `Resend ${res.status}: ${errText}` };
    }
    return { sent: true, provider: 'resend' };
  }

  const postmarkToken = process.env.POSTMARK_SERVER_TOKEN?.trim();
  if (postmarkToken) {
    const res = await fetch('https://api.postmarkapp.com/email', {
      method: 'POST',
      headers: {
        'X-Postmark-Server-Token': postmarkToken,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        From: emailFrom(),
        To: to,
        Subject: msg.subject,
        HtmlBody: msg.html,
        TextBody: msg.text,
      }),
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      return { sent: false, provider: 'postmark', error: `Postmark ${res.status}: ${errText}` };
    }
    return { sent: true, provider: 'postmark' };
  }

  const sendgridKey = process.env.SENDGRID_API_KEY?.trim();
  if (sendgridKey) {
    const fromMatch = emailFrom().match(/^(.*)<([^>]+)>$/);
    const fromObj = fromMatch
      ? { name: fromMatch[1].trim().replace(/^"|"$/g, ''), email: fromMatch[2].trim() }
      : { email: emailFrom() };
    const res = await fetch('https://api.sendgrid.com/v3/mail/send', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${sendgridKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        personalizations: [{ to: [{ email: to }] }],
        from: fromObj,
        subject: msg.subject,
        content: [
          { type: 'text/plain', value: msg.text },
          { type: 'text/html', value: msg.html },
        ],
      }),
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      return { sent: false, provider: 'sendgrid', error: `SendGrid ${res.status}: ${errText}` };
    }
    return { sent: true, provider: 'sendgrid' };
  }

  console.info(`[email:skipped] No email provider configured. Would send "${msg.subject}" to ${to}`);
  return { sent: false, skipped: true };
}

export async function sendWelcomeEmail(params: {
  to: string;
  name: string;
  referralCode?: string | null;
}): Promise<EmailResult> {
  const firstName = params.name.trim().split(/\s+/)[0] || 'there';
  const refBlock = params.referralCode
    ? `<p style="margin:14px 0;padding:12px 14px;background:#FAF7F2;border:1px solid #EFE8DC;border-radius:10px;font-size:13px;">Your personal referral code: <strong>${escapeHtml(params.referralCode)}</strong> — share it with friends so they get S$15 off their first booking.</p>`
    : '';
  const html = wrapLayout(
    `Welcome to Kynd, ${firstName}!`,
    `<p style="margin:0 0 12px;font-size:14px;line-height:1.6;">Your Kynd account is ready. You can now book verified Field Agents for home cleaning, office cleaning, wellness at home, beauty, and custom packages.</p>
     ${refBlock}
     <p style="margin:18px 0 0;"><a href="${publicAppOrigin()}/services" style="display:inline-block;background:#C26D4A;color:#FFFFFF;text-decoration:none;font-weight:600;font-size:14px;padding:10px 20px;border-radius:999px;">Browse services</a></p>`
  );
  const text = `Welcome to Kynd, ${firstName}!\n\nYour account is ready.${params.referralCode ? `\nYour referral code: ${params.referralCode}` : ''}\n\nBrowse services: ${publicAppOrigin()}/services`;
  return sendEmail({
    to: params.to,
    subject: 'Welcome to Kynd — Your account is ready',
    html,
    text,
  });
}

export async function sendBookingConfirmationEmail(params: {
  to: string;
  name: string;
  bookingId: string;
  items: Array<{ name: string; qty?: number }>;
  total: number;
  schedule: string;
  scheduledAt?: string | null;
  cadence?: string | null;
  payment: string;
}): Promise<EmailResult> {
  const itemLines = params.items.map((it) => `${it.name}${it.qty && it.qty > 1 ? ` × ${it.qty}` : ''}`);
  const scheduleLine = params.schedule === 'recurring'
    ? `Recurring (${params.cadence || 'plan'})${params.scheduledAt ? ` · starts ${params.scheduledAt} SGT` : ''}`
    : params.schedule === 'instant'
      ? 'ASAP'
      : params.scheduledAt
        ? `${params.scheduledAt} SGT`
        : 'Scheduled';
  const html = wrapLayout(
    `Booking confirmed (#${params.bookingId})`,
    `<p style="margin:0 0 12px;font-size:14px;line-height:1.6;">Hi ${escapeHtml(params.name)}, your Kynd booking is confirmed.</p>
     <div style="margin:14px 0;padding:14px;background:#FAF7F2;border:1px solid #EFE8DC;border-radius:12px;font-size:13px;line-height:1.6;">
       <div><strong>Booking ID:</strong> ${escapeHtml(params.bookingId)}</div>
       <div><strong>Services:</strong> ${escapeHtml(itemLines.join(', '))}</div>
       <div><strong>When:</strong> ${escapeHtml(scheduleLine)}</div>
       <div><strong>Total:</strong> S$${Number(params.total || 0).toFixed(2)} (${params.payment === 'cod' ? 'Cash after service' : 'Card'})</div>
     </div>
     <p style="margin:18px 0 0;"><a href="${publicAppOrigin()}/bookings" style="display:inline-block;background:#C26D4A;color:#FFFFFF;text-decoration:none;font-weight:600;font-size:14px;padding:10px 20px;border-radius:999px;">View my bookings</a></p>`
  );
  const text = `Booking confirmed (#${params.bookingId})\n\nServices: ${itemLines.join(', ')}\nWhen: ${scheduleLine}\nTotal: S$${Number(params.total || 0).toFixed(2)}\n\nManage your booking: ${publicAppOrigin()}/bookings`;
  return sendEmail({
    to: params.to,
    subject: `Booking confirmed — ${params.bookingId}`,
    html,
    text,
  });
}

export async function sendRescheduleConfirmationEmail(params: {
  to: string;
  name: string;
  bookingId: string;
  newScheduledAt: string;
  reassigned?: boolean;
  reassignNeeded?: boolean;
}): Promise<EmailResult> {
  const agentNote = params.reassigned
    ? 'A qualified replacement Field Agent has been assigned for your new slot.'
    : params.reassignNeeded
      ? 'We are confirming a replacement Field Agent for your new slot and will update you shortly.'
      : 'Your assigned Field Agent is confirmed for the updated time.';
  const html = wrapLayout(
    `Schedule updated (#${params.bookingId})`,
    `<p style="margin:0 0 12px;font-size:14px;line-height:1.6;">Hi ${escapeHtml(params.name)}, your booking schedule has been updated.</p>
     <div style="margin:14px 0;padding:14px;background:#FAF7F2;border:1px solid #EFE8DC;border-radius:12px;font-size:13px;line-height:1.6;">
       <div><strong>Booking ID:</strong> ${escapeHtml(params.bookingId)}</div>
       <div><strong>Updated time:</strong> ${escapeHtml(params.newScheduledAt)} SGT</div>
       <div style="margin-top:6px;">${escapeHtml(agentNote)}</div>
     </div>
     <p style="margin:18px 0 0;"><a href="${publicAppOrigin()}/bookings" style="display:inline-block;background:#C26D4A;color:#FFFFFF;text-decoration:none;font-weight:600;font-size:14px;padding:10px 20px;border-radius:999px;">View booking</a></p>`
  );
  const text = `Schedule updated (#${params.bookingId})\n\nNew time: ${params.newScheduledAt} SGT\n${agentNote}\n\nView booking: ${publicAppOrigin()}/bookings`;
  return sendEmail({
    to: params.to,
    subject: `Updated schedule — ${params.bookingId}`,
    html,
    text,
  });
}

export async function sendPasswordResetEmail(params: {
  to: string;
  name: string;
  resetUrl: string;
}): Promise<EmailResult> {
  const html = wrapLayout(
    'Reset your Kynd password',
    `<p style="margin:0 0 12px;font-size:14px;line-height:1.6;">Hi ${escapeHtml(params.name)}, click the button below to choose a new password. This link expires in 1 hour.</p>
     <p style="margin:18px 0;"><a href="${escapeHtml(params.resetUrl)}" style="display:inline-block;background:#C26D4A;color:#FFFFFF;text-decoration:none;font-weight:600;font-size:14px;padding:10px 20px;border-radius:999px;">Reset password</a></p>
     <p style="margin:0;font-size:12px;color:#7A6E65;">If you didn't request this, you can safely ignore this email.</p>`
  );
  const text = `Reset your Kynd password:\n${params.resetUrl}\n\nThis link expires in 1 hour. If you didn't request this, ignore this email.`;
  return sendEmail({
    to: params.to,
    subject: 'Reset your Kynd password',
    html,
    text,
  });
}

export async function sendEmailVerificationEmail(params: {
  to: string;
  name: string;
  verifyUrl: string;
}): Promise<EmailResult> {
  const firstName = params.name.trim().split(/\s+/)[0] || 'there';
  const html = wrapLayout(
    `Confirm your email, ${firstName}`,
    `<p style="margin:0 0 12px;font-size:14px;line-height:1.6;">Thanks for signing up with Kynd! Please confirm your email address so you can place bookings and receive schedule updates.</p>
     <p style="margin:18px 0;"><a href="${escapeHtml(params.verifyUrl)}" style="display:inline-block;background:#C26D4A;color:#FFFFFF;text-decoration:none;font-weight:600;font-size:14px;padding:10px 20px;border-radius:999px;">Confirm email address</a></p>
     <p style="margin:0;font-size:12px;color:#7A6E65;">This link expires in 24 hours. If you didn't create a Kynd account, you can safely ignore this email.</p>`
  );
  const text = `Confirm your Kynd email address:\n${params.verifyUrl}\n\nThis link expires in 24 hours.`;
  return sendEmail({
    to: params.to,
    subject: 'Confirm your Kynd email address',
    html,
    text,
  });
}

export async function sendPartnerRescheduleNoticeEmail(params: {
  to: string;
  partnerName: string;
  bookingId: string;
  oldScheduledAt?: string | null;
  newScheduledAt: string;
  serviceName?: string;
}): Promise<EmailResult> {
  const html = wrapLayout(
    `Booking rescheduled (#${params.bookingId})`,
    `<p style="margin:0 0 12px;font-size:14px;line-height:1.6;">Hi ${escapeHtml(params.partnerName)}, a customer booking has been rescheduled. Please review your crew schedule in Partner OS and assign the right Field Agent.</p>
     <div style="margin:14px 0;padding:14px;background:#FAF7F2;border:1px solid #EFE8DC;border-radius:12px;font-size:13px;line-height:1.6;">
       <div><strong>Booking ID:</strong> ${escapeHtml(params.bookingId)}</div>
       ${params.serviceName ? `<div><strong>Service:</strong> ${escapeHtml(params.serviceName)}</div>` : ''}
       ${params.oldScheduledAt ? `<div><strong>Previous slot:</strong> ${escapeHtml(params.oldScheduledAt)} SGT</div>` : ''}
       <div><strong>New slot:</strong> ${escapeHtml(params.newScheduledAt)} SGT</div>
     </div>
     <p style="margin:18px 0 0;"><a href="${publicAppOrigin()}/vendor/jobs" style="display:inline-block;background:#C26D4A;color:#FFFFFF;text-decoration:none;font-weight:600;font-size:14px;padding:10px 20px;border-radius:999px;">Open Partner OS</a></p>`
  );
  const text = `Booking rescheduled (#${params.bookingId})\nNew slot: ${params.newScheduledAt} SGT\nReview your crew schedule in Partner OS: ${publicAppOrigin()}/vendor/jobs`;
  return sendEmail({
    to: params.to,
    subject: `Booking rescheduled — ${params.bookingId}`,
    html,
    text,
  });
}

export async function sendCustomQuoteReadyEmail(params: {
  to: string;
  name: string;
  bookingId: string;
  total: number;
  checkoutUrl: string;
}): Promise<EmailResult> {
  const html = wrapLayout(
    `Your custom package quote is ready (#${params.bookingId})`,
    `<p style="margin:0 0 12px;font-size:14px;line-height:1.6;">Hi ${escapeHtml(params.name)}, we've finalized the details and pricing for your custom Kynd package.</p>
     <div style="margin:14px 0;padding:14px;background:#FAF7F2;border:1px solid #EFE8DC;border-radius:12px;font-size:13px;line-height:1.6;">
       <div><strong>Package ID:</strong> ${escapeHtml(params.bookingId)}</div>
       <div><strong>Final quote:</strong> S$${Number(params.total || 0).toFixed(2)}</div>
     </div>
     <p style="margin:18px 0 0;"><a href="${escapeHtml(params.checkoutUrl)}" style="display:inline-block;background:#C26D4A;color:#FFFFFF;text-decoration:none;font-weight:600;font-size:14px;padding:10px 20px;border-radius:999px;">Review &amp; pay</a></p>`
  );
  const text = `Your Kynd custom package quote (#${params.bookingId}) is ready: S$${Number(params.total || 0).toFixed(2)}.\nReview & pay: ${params.checkoutUrl}`;
  return sendEmail({
    to: params.to,
    subject: `Your Kynd package quote is ready — ${params.bookingId}`,
    html,
    text,
  });
}
