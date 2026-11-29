/**
 * Door scanner API (HMO admin, partner, bouncer — by permission, per event).
 *
 *   POST /admin/events/:id/scan/lookup     { qr_token } | { ticket_id }
 *   POST /admin/events/:id/scan/admit      { ticket_id, quantity, method, device_id? }
 *   GET  /admin/events/:id/scan/attendees  names + quantities (bouncer utility)
 *   GET  /admin/events/:id/entry-stats     entry counter
 *
 * Group passes: a ticket covers `quantity` entries. Each admit call admits 1..remaining
 * entries in a single conditional UPDATE, so concurrent scans of the same QR on several
 * devices can never admit more than `quantity` in total (a DB CHECK is the backstop).
 */
import { Router } from 'express';
import { and, asc, eq, sql } from 'drizzle-orm';
import { db } from '../../../lib/db';
import { events, orderItems, ticketAdmissions, tickets, users } from '../../../lib/db/schema';
import { requirePermission } from '../middleware/auth';
import { ah, badRequest, HttpError, isUuid } from '../lib/http';
import { verifyQrToken } from '../services/qrToken';
import { audit } from '../services/audit';
import { entryStats } from './admin';

// requireStaff is mounted once for all /admin routers in app.ts.
const router = Router();
const byEventParam = { param: 'id' } as const;

const MESSAGES = {
  qr_invalid: 'Invalid QR code',
  qr_expired: 'This QR code has expired',
  qr_superseded: 'This QR code is no longer valid (a newer one was issued)',
  ticket_not_found: 'Ticket not found',
  wrong_event: 'This ticket is for a different event',
  not_confirmed: 'This ticket has not been paid for / confirmed',
  fully_admitted: 'Everyone on this ticket has already been admitted',
  exceeds_remaining: 'That is more people than remain on this ticket',
} as const;

function fail(status: number, code: keyof typeof MESSAGES, extra: Record<string, unknown> = {}): never {
  throw new HttpError(status, code, MESSAGES[code], extra);
}

async function loadTicketForScan(ticketId: string) {
  const [row] = await db
    .select({
      id: tickets.id,
      eventId: tickets.eventId,
      bookingStatus: tickets.bookingStatus,
      qrCodeToken: tickets.qrCodeToken,
      quantity: tickets.quantity,
      admittedCount: tickets.admittedCount,
      attendeeName: users.name,
      passName: orderItems.optionName,
    })
    .from(tickets)
    .innerJoin(users, eq(users.id, tickets.userId))
    .leftJoin(orderItems, eq(orderItems.id, tickets.orderItemId))
    .where(eq(tickets.id, ticketId));
  return row ?? null;
}

function counts(t: { quantity: number; admittedCount: number }) {
  return { quantity: t.quantity, admitted_count: t.admittedCount, remaining: t.quantity - t.admittedCount };
}

// POST /admin/events/:id/scan/lookup — validate a scan before choosing how many to admit
router.post(
  '/events/:id/scan/lookup',
  requirePermission('scanner.access', byEventParam),
  ah(async (req, res) => {
    const eventId = req.eventId!;
    const { qr_token, ticket_id } = req.body ?? {};

    let ticketId: string;
    let method: 'qr' | 'manual';
    if (typeof qr_token === 'string' && qr_token.length > 0 && qr_token.length < 4096) {
      const v = verifyQrToken(qr_token.trim());
      if (!v.ok) fail(v.code === 'qr_expired' ? 410 : 400, v.code);
      ticketId = v.ticketId;
      method = 'qr';
    } else if (typeof ticket_id === 'string') {
      ticketId = ticket_id.trim();
      method = 'manual';
    } else {
      badRequest('qr_token or ticket_id is required');
    }
    if (!isUuid(ticketId)) fail(404, 'ticket_not_found');

    const ticket = await loadTicketForScan(ticketId);
    if (!ticket) fail(404, 'ticket_not_found');
    if (method === 'qr' && ticket.qrCodeToken !== String(qr_token).trim()) fail(400, 'qr_superseded');
    if (ticket.eventId !== eventId) fail(409, 'wrong_event');
    if (ticket.bookingStatus !== 'confirmed') fail(409, 'not_confirmed');
    if (ticket.admittedCount >= ticket.quantity) {
      fail(409, 'fully_admitted', { ticket_id: ticket.id, attendee_name: ticket.attendeeName, ...counts(ticket) });
    }

    res.json({ ticket_id: ticket.id, attendee_name: ticket.attendeeName, pass_name: ticket.passName, method, ...counts(ticket) });
  })
);

// POST /admin/events/:id/scan/admit — admit `quantity` entries atomically
router.post(
  '/events/:id/scan/admit',
  requirePermission('scanner.admit', byEventParam),
  ah(async (req, res) => {
    const eventId = req.eventId!;
    const { ticket_id, quantity, method, device_id } = req.body ?? {};
    if (!isUuid(ticket_id)) fail(404, 'ticket_not_found');
    if (typeof quantity !== 'number' || !Number.isInteger(quantity) || quantity < 1) {
      badRequest('quantity must be a positive integer');
    }
    if (method !== 'qr' && method !== 'manual') badRequest("method must be 'qr' or 'manual'");
    if (device_id !== undefined && (typeof device_id !== 'string' || device_id.length > 64)) {
      badRequest('device_id must be a string of at most 64 characters');
    }

    const result = await db.transaction(async (tx) => {
      // The WHERE clause is the concurrency guard: Postgres re-checks it against the
      // latest row version after waiting on any concurrent update of the same ticket.
      const [updated] = await tx
        .update(tickets)
        .set({
          admittedCount: sql`${tickets.admittedCount} + ${quantity}`,
          entryStatus: sql`CASE WHEN ${tickets.admittedCount} + ${quantity} >= ${tickets.quantity} THEN 'admitted'::entry_status ELSE ${tickets.entryStatus} END`,
        })
        .where(
          and(
            eq(tickets.id, ticket_id),
            eq(tickets.eventId, eventId),
            eq(tickets.bookingStatus, 'confirmed'),
            sql`${tickets.admittedCount} + ${quantity} <= ${tickets.quantity}`
          )
        )
        .returning({ id: tickets.id, quantity: tickets.quantity, admittedCount: tickets.admittedCount });
      if (!updated) return null;

      await tx.insert(ticketAdmissions).values({
        ticketId: updated.id,
        eventId,
        quantity,
        admittedBy: req.staff!.userId,
        method,
        deviceId: device_id ?? null,
      });
      await audit(tx, {
        actorUserId: req.staff!.userId,
        action: 'ticket.admit',
        eventId,
        targetType: 'ticket',
        targetId: updated.id,
        details: { quantity, admitted_count: updated.admittedCount, ticket_quantity: updated.quantity, method, device_id: device_id ?? null },
      });
      return updated;
    });

    if (!result) {
      // Explain precisely why nothing was admitted.
      const t = await loadTicketForScan(ticket_id);
      if (!t) fail(404, 'ticket_not_found');
      if (t.eventId !== eventId) fail(409, 'wrong_event');
      if (t.bookingStatus !== 'confirmed') fail(409, 'not_confirmed');
      if (t.admittedCount >= t.quantity) fail(409, 'fully_admitted', { ticket_id: t.id, ...counts(t) });
      fail(409, 'exceeds_remaining', { ticket_id: t.id, ...counts(t) });
    }

    res.json({ ok: true, ticket_id: result.id, admitted_now: quantity, ...counts(result) });
  })
);

// GET /admin/events/:id/scan/attendees — names and quantities only (no contact data)
router.get(
  '/events/:id/scan/attendees',
  requirePermission('scanner.attendee_list', byEventParam),
  ah(async (req, res) => {
    const rows = await db
      .select({
        name: users.name,
        quantity: tickets.quantity,
        admitted_count: tickets.admittedCount,
      })
      .from(tickets)
      .innerJoin(users, eq(users.id, tickets.userId))
      .where(and(eq(tickets.eventId, req.eventId!), eq(tickets.bookingStatus, 'confirmed'), eq(users.platformRole, 'user')))
      .orderBy(asc(sql`lower(coalesce(${users.name}, ''))`));
    res.json({ attendees: rows.map((r) => ({ ...r, name: r.name ?? 'Guest' })) });
  })
);

// GET /admin/events/:id/entry-stats
router.get(
  '/events/:id/entry-stats',
  requirePermission('scanner.entry_stats', byEventParam),
  ah(async (req, res) => {
    const [event] = await db.select({ title: events.title }).from(events).where(eq(events.id, req.eventId!));
    if (!event) throw new HttpError(404, 'not_found', 'Event not found');
    res.json({ event: { id: req.eventId, title: event.title }, stats: await entryStats(req.eventId!) });
  })
);

export default router;
