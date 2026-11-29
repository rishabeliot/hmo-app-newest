/**
 * Bookings (orders) and the notify-me list.
 *
 *   GET  /admin/events/:id/bookings?search=&status=   attendees.read_limited (full detail with attendees.read_full)
 *   GET  /admin/events/:id/bookings/export            attendees.export (columns by permission)
 *   POST /admin/events/:id/bookings                   payments.manage — manual / complimentary booking
 *   GET  /admin/tickets/:ticketId/qr                  tickets.manage — the ticket's QR (PNG), for testing / resending
 *   GET  /admin/events/:id/notify                     notify.read (HMO admin only)
 *   GET  /admin/events/:id/notify/export              notify.read
 *
 * Partners see names and pass quantities only: no contact details, amounts or payment mode.
 * HMO admin accounts are excluded from lists, as everywhere else.
 */
import { Router, type Request } from 'express';
import QRCode from 'qrcode';
import { and, desc, eq, ilike, inArray, or, sql } from 'drizzle-orm';
import { db } from '../../../lib/db';
import { notifySignups, orderItems, orders, tickets, users } from '../../../lib/db/schema';
import { requirePermission } from '../middleware/auth';
import { can } from '../auth/permissions';
import { ah, badRequest, HttpError, isUuid } from '../lib/http';
import { normaliseEmail } from '../lib/constants';
import { audit } from '../services/audit';
import { createManualBooking, MANUAL_PAYMENT_MODES, type ManualPaymentMode } from '../services/orders';
import { advancePhases } from '../services/ticketing';

const router = Router();
const byEventParam = { param: 'id' } as const;

function fullAccess(req: Request) {
  return can(req.staff!, 'attendees.read_full', req.eventId);
}

const escapeLike = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

async function loadBookings(eventId: string, full: boolean, search?: string, status?: string) {
  const statuses = !full ? ['confirmed'] : status === 'all' ? ['confirmed', 'pending', 'cancelled', 'expired'] : ['confirmed', 'pending'];
  const conds = [eq(orders.eventId, eventId), eq(users.platformRole, 'user'), inArray(orders.status, statuses as ('confirmed' | 'pending' | 'cancelled' | 'expired')[])];
  if (search) {
    const p = `%${escapeLike(search)}%`;
    conds.push(full ? or(ilike(sql`COALESCE(${users.name}, '')`, p), ilike(users.email, p))! : ilike(sql`COALESCE(${users.name}, '')`, p));
  }
  const rows = await db
    .select({
      id: orders.id,
      status: orders.status,
      source: orders.source,
      paymentMode: orders.paymentMode,
      subtotalPaise: orders.subtotalPaise,
      feePaise: orders.feePaise,
      gstPaise: orders.gstPaise,
      totalPaise: orders.totalPaise,
      note: orders.note,
      createdAt: orders.createdAt,
      name: users.name,
      email: users.email,
      phone: users.phoneNumber,
    })
    .from(orders)
    .innerJoin(users, eq(users.id, orders.userId))
    .where(and(...conds))
    .orderBy(desc(orders.createdAt));

  const ids = rows.map((r) => r.id);
  const items = ids.length
    ? await db
        .select({
          orderId: orderItems.orderId,
          optionName: orderItems.optionName,
          passes: orderItems.passes,
          peoplePerPass: orderItems.peoplePerPass,
          unitPricePaise: orderItems.unitPricePaise,
          ticketId: tickets.id,
          ticketStatus: tickets.bookingStatus,
          admitted: tickets.admittedCount,
        })
        .from(orderItems)
        .leftJoin(tickets, eq(tickets.orderItemId, orderItems.id))
        .where(inArray(orderItems.orderId, ids))
    : [];
  const byOrder = new Map<string, typeof items>();
  for (const it of items) byOrder.set(it.orderId, [...(byOrder.get(it.orderId) ?? []), it]);

  return rows.map((r) => {
    const lines = (byOrder.get(r.id) ?? []).map((it) => ({
      optionName: it.optionName,
      passes: it.passes,
      people: it.passes * it.peoplePerPass,
      admitted: it.admitted ?? 0,
      ...(full ? { unitPricePaise: it.unitPricePaise, ticketId: it.ticketId, ticketStatus: it.ticketStatus } : {}),
    }));
    const base = {
      id: r.id,
      name: r.name ?? 'Guest',
      lines,
      people: lines.reduce((s, l) => s + l.people, 0),
      admitted: lines.reduce((s, l) => s + l.admitted, 0),
    };
    if (!full) return base;
    return {
      ...base,
      email: r.email,
      phone: r.phone,
      status: r.status,
      source: r.source,
      paymentMode: r.paymentMode,
      subtotalPaise: r.subtotalPaise,
      feePaise: r.feePaise,
      gstPaise: r.gstPaise,
      totalPaise: r.totalPaise,
      note: r.note,
      createdAt: r.createdAt,
    };
  });
}

router.get(
  '/events/:id/bookings',
  requirePermission('attendees.read_limited', byEventParam),
  ah(async (req, res) => {
    const full = fullAccess(req);
    const search = typeof req.query.search === 'string' ? req.query.search.trim().slice(0, 100) : '';
    const status = typeof req.query.status === 'string' ? req.query.status : undefined;
    res.json({ level: full ? 'full' : 'limited', bookings: await loadBookings(req.eventId!, full, search || undefined, status) });
  })
);

function csvCell(v: unknown): string {
  let s = v == null ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
}
const toCsv = (header: string[], rows: unknown[][]) =>
  [header.map(csvCell).join(','), ...rows.map((r) => r.map(csvCell).join(','))].join('\n');

router.get(
  '/events/:id/bookings/export',
  requirePermission('attendees.export', byEventParam),
  ah(async (req, res) => {
    const full = fullAccess(req);
    const bookings = await loadBookings(req.eventId!, full);
    const rows: unknown[][] = [];
    const header = full
      ? ['Name', 'Email', 'Phone', 'Ticket option', 'Passes', 'People', 'Admitted', 'Order total (INR)', 'Payment mode', 'Status', 'Booked at']
      : ['Name', 'Ticket option', 'Passes', 'People', 'Admitted'];
    for (const b of bookings) {
      for (const l of b.lines) {
        if (full && 'email' in b) {
          rows.push([
            b.name, b.email, b.phone, l.optionName, l.passes, l.people, l.admitted,
            (b.totalPaise / 100).toFixed(2), b.paymentMode, b.status, new Date(b.createdAt).toISOString(),
          ]);
        } else {
          rows.push([b.name, l.optionName, l.passes, l.people, l.admitted]);
        }
      }
    }
    await audit(db, {
      actorUserId: req.staff!.userId,
      action: 'attendees.export',
      eventId: req.eventId,
      targetType: 'event',
      targetId: req.eventId,
      details: { level: full ? 'full' : 'limited', rows: rows.length, source: 'bookings' },
    });
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="bookings-${req.eventId}.csv"`);
    res.setHeader('Cache-Control', 'no-store');
    res.send(toCsv(header, rows));
  })
);

router.post(
  '/events/:id/bookings',
  requirePermission('payments.manage', byEventParam),
  ah(async (req, res) => {
    const b = req.body ?? {};
    const email = normaliseEmail(b.email);
    if (!email) badRequest('A valid email address is required');
    if (!MANUAL_PAYMENT_MODES.includes(b.payment_mode)) badRequest(`payment_mode must be one of: ${MANUAL_PAYMENT_MODES.join(', ')}`);
    if (!Array.isArray(b.items) || b.items.length === 0 || b.items.length > 20) badRequest('Add at least one ticket option');
    const lines = (b.items as unknown[]).map((x) => {
      const it = (x ?? {}) as Record<string, unknown>;
      if (!isUuid(it.option_id)) badRequest('Each line needs a ticket option');
      if (typeof it.passes !== 'number' || !Number.isInteger(it.passes) || it.passes < 1 || it.passes > 100) {
        badRequest('Passes must be a whole number between 1 and 100');
      }
      return { optionId: it.option_id as string, passes: it.passes as number };
    });
    const name = typeof b.name === 'string' ? b.name.trim().slice(0, 100) : null;
    const note = typeof b.note === 'string' ? b.note.trim().slice(0, 500) : null;
    await advancePhases(req.eventId!);
    const result = await createManualBooking({
      eventId: req.eventId!,
      actorUserId: req.staff!.userId,
      email,
      name,
      paymentMode: b.payment_mode as ManualPaymentMode,
      lines,
      note,
      sendEmail: b.send_email !== false,
    });
    res.status(201).json({ ok: true, ...result });
  })
);

async function ticketEventOf(req: Request): Promise<string | null> {
  if (!isUuid(req.params.ticketId)) return null;
  const [t] = await db.select({ eventId: tickets.eventId }).from(tickets).where(eq(tickets.id, req.params.ticketId));
  return t?.eventId ?? null;
}

// GET /admin/tickets/:ticketId/qr — the same QR the attendee received (confirmed tickets only)
router.get(
  '/tickets/:ticketId/qr',
  requirePermission('tickets.manage', ticketEventOf),
  ah(async (req, res) => {
    const [t] = await db
      .select({ token: tickets.qrCodeToken, status: tickets.bookingStatus })
      .from(tickets)
      .where(eq(tickets.id, req.params.ticketId as string));
    if (!t?.token || t.status !== 'confirmed') throw new HttpError(409, 'not_confirmed', 'This ticket has no QR yet (not confirmed)');
    const png = await QRCode.toBuffer(t.token, { width: 400, margin: 2 });
    res.setHeader('Content-Type', 'image/png');
    res.setHeader('Cache-Control', 'no-store');
    res.send(png);
  })
);

// ─── Notify list (HMO admin only) ────────────────────────────────────────────

async function loadNotify(eventId: string) {
  return db
    .select({
      id: notifySignups.id,
      name: notifySignups.name,
      email: notifySignups.email,
      phone: notifySignups.phoneNumber,
      createdAt: notifySignups.createdAt,
    })
    .from(notifySignups)
    .where(eq(notifySignups.eventId, eventId))
    .orderBy(desc(notifySignups.createdAt));
}

router.get(
  '/events/:id/notify',
  requirePermission('notify.read', byEventParam),
  ah(async (req, res) => {
    res.json({ signups: await loadNotify(req.eventId!) });
  })
);

router.get(
  '/events/:id/notify/export',
  requirePermission('notify.read', byEventParam),
  ah(async (req, res) => {
    const rows = await loadNotify(req.eventId!);
    await audit(db, {
      actorUserId: req.staff!.userId,
      action: 'attendees.export',
      eventId: req.eventId,
      targetType: 'event',
      targetId: req.eventId,
      details: { rows: rows.length, source: 'notify' },
    });
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="notify-${req.eventId}.csv"`);
    res.setHeader('Cache-Control', 'no-store');
    res.send(toCsv(['Name', 'Email', 'Phone', 'Signed up'], rows.map((r) => [r.name, r.email, r.phone, new Date(r.createdAt).toISOString()])));
  })
);

export default router;
