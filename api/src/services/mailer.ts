import { Resend } from 'resend';
export const resend = new Resend(process.env.RESEND_API_KEY!);

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
}

export async function sendTicketConfirmation(
  email: string,
  name: string | null,
  qrBuffer: Buffer,
  eventTitle: string,
  eventDate: Date | string,
  mapsUrl?: string | null
): Promise<void> {
  const formatted = new Date(eventDate).toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });

  const html = `<!DOCTYPE html>
<html>
<head><meta charset="utf-8" /><meta name="viewport" content="width=device-width,initial-scale=1" /></head>
<body style="margin:0;padding:0;background:#fff;font-family:sans-serif;color:#000;">
  <table width="100%" cellpadding="0" cellspacing="0" style="max-width:480px;margin:0 auto;padding:40px 24px;">
    <tr><td>
      <p style="font-size:28px;font-weight:700;margin:0 0 4px;">${name ? `Hey ${escapeHtml(name)},` : 'Hey,'}</p>
      <p style="font-size:16px;font-weight:400;margin:0 0 32px;color:black;">You're in. Here's your ticket.</p>

      <p style="font-size:14px;margin:0 0 4px;color:black;text-transform:uppercase;letter-spacing:0.08em;">Event</p>
      <p style="font-size:18px;font-weight:600;margin:0 0 4px;">${escapeHtml(eventTitle)}</p>
      <p style="font-size:14px;color:black;margin:0 0 32px;">${formatted}</p>
      ${mapsUrl ? `<a href="${escapeHtml(mapsUrl)}" target="_blank" style="font-size:14px;color:#000;margin:0 0 32px;display:inline-block;text-decoration:underline;">📍 Venue location</a>` : ''}

      <p style="font-size:13px;color:black;margin:0 0 3px;">Your entry QR code — present this at the venue:</p>
      <img src="cid:qr-code" width="220" height="220" alt="Entry QR" style="display:block;border-radius:8px;" />

      <p style="font-size:13px;color:black;margin:24px 0 0;line-height:1.6;">HMO tickets are priced by entry time:<br /><br />Before 6 PM: ₹1,800<br />6–8 PM: ₹1,900<br />8–10 PM: ₹2,000<br /><br />Your payment of ₹1,800 is complete. Any balance will be collected at the venue based on your arrival time.</p>

      <p style="font-size:12px;color:black;margin:40px 0 0;">See you on the floor. — HMO</p>
    </td></tr>
  </table>
</body>
</html>`;

  await resend.emails.send({
    from: process.env.EMAIL_FROM!,
    to: email,
    subject: `You're in! ${escapeHtml(eventTitle)} - Hear Me Out`,
    html,
    attachments: [
      {
        filename: 'qr.png',
        content: qrBuffer,
        contentId: 'qr-code',
      },
    ],
  });
}

export async function sendWaitlistInvite(
  email: string,
  name: string | null,
  eventTitle: string,
  eventDate: Date | string,
  appUrl: string
): Promise<void> {
  const formatted = new Date(eventDate).toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });

  const html = `<!DOCTYPE html>
<html>
<head><meta charset="utf-8" /><meta name="viewport" content="width=device-width,initial-scale=1" /></head>
<body style="margin:0;padding:0;background:#000;font-family:sans-serif;color:#fff;">
  <table width="100%" cellpadding="0" cellspacing="0" style="max-width:480px;margin:0 auto;padding:40px 24px;">
    <tr><td>
      <p style="font-size:28px;font-weight:700;margin:0 0 4px;">${name ? `Hey ${escapeHtml(name)},` : 'Hey,'}</p>
      <p style="font-size:16px;font-weight:400;margin:0 0 32px;color:rgba(255,255,255,0.7);">You've been invited to buy a ticket.</p>

      <p style="font-size:14px;margin:0 0 4px;color:rgba(255,255,255,0.5);text-transform:uppercase;letter-spacing:0.08em;">Event</p>
      <p style="font-size:18px;font-weight:600;margin:0 0 4px;">${escapeHtml(eventTitle)}</p>
      <p style="font-size:14px;color:rgba(255,255,255,0.7);margin:0 0 32px;">${formatted}</p>

      <p style="font-size:14px;color:rgba(255,255,255,0.7);margin:0 0 24px;">Log in to secure your spot before it's gone.</p>

      <a href="${escapeHtml(appUrl)}/login" style="display:inline-block;padding:14px 28px;background:rgba(255,255,255,0.12);border:1px solid rgba(255,255,255,0.25);border-radius:40px;color:#fff;text-decoration:none;font-size:15px;font-weight:600;">
        Get my ticket
      </a>

      <p style="font-size:12px;color:rgba(255,255,255,0.4);margin:40px 0 0;">See you on the floor. — HMO</p>
    </td></tr>
  </table>
</body>
</html>`;

  await resend.emails.send({
    from: process.env.EMAIL_FROM!,
    to: email,
    subject: `Now available to you — grab your ticket for ${escapeHtml(eventTitle)}`,
    html,
  });
}

export async function sendStaffOtpEmail(email: string, otp: string): Promise<void> {
  const { error } = await resend.emails.send({
    from: process.env.EMAIL_FROM!,
    to: email,
    subject: 'Your HMO team login code',
    text: `Your HMO team login code is ${otp}. Valid for 5 minutes.\n\nIf you did not try to log in, ignore this email.`,
  });
  if (error) throw new Error(`Resend: ${error.message}`);
}

export async function sendStaffInvitation(
  email: string,
  opts: { eventTitle: string; role: 'partner' | 'bouncer'; loginUrl: string; inviteExpiresAt: Date }
): Promise<void> {
  const roleLabel = opts.role === 'partner' ? 'Partner' : 'Bouncer (door scanner)';
  const until = opts.inviteExpiresAt.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
  const html = `<!DOCTYPE html>
<html>
<head><meta charset="utf-8" /><meta name="viewport" content="width=device-width,initial-scale=1" /></head>
<body style="margin:0;padding:0;background:#fff;font-family:sans-serif;color:#000;">
  <table width="100%" cellpadding="0" cellspacing="0" style="max-width:480px;margin:0 auto;padding:40px 24px;">
    <tr><td>
      <p style="font-size:22px;font-weight:700;margin:0 0 16px;">You've been invited to the HMO team</p>
      <p style="font-size:15px;margin:0 0 4px;">Event: <strong>${escapeHtml(opts.eventTitle)}</strong></p>
      <p style="font-size:15px;margin:0 0 24px;">Role: <strong>${roleLabel}</strong></p>
      <p style="font-size:14px;margin:0 0 24px;">Log in with this email address. We'll send you a one-time code to confirm it's you. This invitation expires on ${until}.</p>
      <a href="${escapeHtml(opts.loginUrl)}" style="display:inline-block;padding:12px 24px;background:#000;border-radius:40px;color:#fff;text-decoration:none;font-size:15px;font-weight:600;">Open HMO team login</a>
      <p style="font-size:12px;color:#555;margin:32px 0 0;">If you weren't expecting this, you can ignore this email.</p>
    </td></tr>
  </table>
</body>
</html>`;
  const { error } = await resend.emails.send({
    from: process.env.EMAIL_FROM!,
    to: email,
    subject: `HMO team invitation — ${opts.eventTitle}`,
    html,
  });
  if (error) throw new Error(`Resend: ${error.message}`);
}
