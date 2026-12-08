/**
 * QR tokens: HS256 JWTs signed with QR_HMAC_SECRET, stored on the ticket row.
 * Verified server-side at admission; the stored token must match (so a re-issued
 * token invalidates the old one).
 */
import jwt from 'jsonwebtoken';
import { BOUNCER_DEFAULT_WINDOW_MS } from '../auth/permissions';

const DAY_MS = 24 * 60 * 60 * 1000;

function secret(): string {
  const s = process.env.QR_HMAC_SECRET;
  if (!s) throw new Error('QR_HMAC_SECRET is not configured');
  return s;
}

/**
 * Previously tokens expired 30 days after issue, which would reject anyone who booked
 * more than 30 days before the event. Now they expire one day after the event ends
 * (ends_at, or event_date + 36h), and never sooner than one day from issue.
 */
export function qrExpiry(event: { eventDate: Date; endsAt: Date | null }, now = Date.now()): number {
  const end = event.endsAt ? event.endsAt.getTime() : event.eventDate.getTime() + BOUNCER_DEFAULT_WINDOW_MS;
  return Math.floor(Math.max(end + DAY_MS, now + DAY_MS) / 1000);
}

export function signQrToken(
  ticket: { id: string; eventId: string; userId: string },
  event: { eventDate: Date; endsAt: Date | null }
): string {
  return jwt.sign(
    {
      ticket_id: ticket.id,
      event_id: ticket.eventId,
      user_id: ticket.userId,
      issued_at: Date.now(),
      exp: qrExpiry(event),
    },
    secret(),
    { algorithm: 'HS256' }
  );
}

export type QrVerifyResult =
  | { ok: true; ticketId: string; eventId: string }
  | { ok: false; code: 'qr_expired' | 'qr_invalid' };

export function verifyQrToken(token: string): QrVerifyResult {
  try {
    const p = jwt.verify(token, secret(), { algorithms: ['HS256'] }) as { ticket_id?: unknown; event_id?: unknown };
    if (typeof p.ticket_id !== 'string' || typeof p.event_id !== 'string') return { ok: false, code: 'qr_invalid' };
    return { ok: true, ticketId: p.ticket_id, eventId: p.event_id };
  } catch (err) {
    if (err instanceof jwt.TokenExpiredError) return { ok: false, code: 'qr_expired' };
    return { ok: false, code: 'qr_invalid' };
  }
}
