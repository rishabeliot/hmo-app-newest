/**
 * Bookings and the notify-me list.
 *
 *   GET  /admin/events/:id/bookings?search=&status=   attendees.read_limited (full detail with attendees.read_full)
 *   GET  /admin/events/:id/bookings/export            attendees.export (columns by permission)
 *   POST /admin/events/:id/bookings                   payments.manage — manual / complimentary booking
 *   GET  /admin/tickets/:ticketId/qr                  tickets.manage — the booking's QR (PNG)
 *   GET  /admin/notify                                notify.read (HMO admin only) — all signups
 *   GET  /admin/notify/export                         notify.read
 *
 * A booking is everything bought in one order: the ticket rows sharing razorpay_order_id
 * (`manual_<uuid>` for admin bookings), one row per person. Its lines group those rows by
 * ticket (package × type). Partners see names and pass quantities only: no contact
 * details, amounts or payment mode. HMO admin accounts are excluded from lists.
 */
import crypto from 'crypto';
import { Router, type Request } from 'express';
import QRCode from 'qrcode';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { db } from '../../../lib/db';
import { eventAllowlist, events, notifySignups, ticketPackages, tickets, ticketTypes, users } from '../../../lib/db/schema';
import { requirePermission } from '../middleware/auth';
import { can } from '../auth/permissions';
import { ah, badRequest, HttpError, isUuid } from '../lib/http';
import { normaliseEmail } from '../lib/constants';
import { audit } from '../services/audit';
import { resolvePrice } from '../services/pricing';
import { bookingQrToken, confirmPaidOrder, insertBookingRows } from '../services/booking';

const router = Router();
const byEventParam = { param: 'id' } as const;

export const MANUAL_PAYMENT_MODES = ['cash', 'upi', 'complimentary'] as const;
type ManualPaymentMode = (typeof MANUAL_PAYMENT_MODES)[number];

function fullAccess(req: Request) {
  return can(req.staff!, 'attendees.read_full', req.eventId);
}

const bookingKey = sql<string>`COALESCE(${tickets.razorpayOrderId}, ${tickets.id}::text)`;

type BookingLine = { optionName: string; passes: number; people: number; admitted: number; amountPaise?: number };
/** Limited view (partners) has only the first five fields; the rest are HMO-admin only. */
type Booking = {
  id: string;
  name: string;
  lines: BookingLine[];
  people: number;
  admitted: number;
  ticketId?: string;
  email?: string;
  phone?: string | null;
  status?: string;
  source?: 'manual' | 'online';
  paymentMode?: string;
  subtotalPaise?: number;
  feePaise?: number;
  gstPaise?: number;
  totalPaise?: number;
  createdAt?: Date;
};

async function loadBookings(eventId: string, full: boolean, search?: string, status?: string): Promise<Booking[]> {
  const statuses = !full ? ['confirmed'] : status === 'all' ? ['confirmed', 'pending', 'cancelled'] : ['confirmed', 'pending'];
  const conds = [
    eq(tickets.eventId, eventId),
    inArray(tickets.bookingStatus, statuses as ('confirmed' | 'pending' | 'cancelled')[]),
  ];

  // Every row of the matching bookings, with the purchaser's account.
  const rows = await db
    .select({
      key: bookingKey,
      ticketId: tickets.id,
      status: tickets.bookingStatus,
      entryStatus: tickets.entryStatus,
      unitPrice: tickets.unitPrice,
      isPurchaser: tickets.isPackagePurchaser,
      packagePurchaseId: tickets.packagePurchaseId,
      razorpayOrderId: tickets.razorpayOrderId,
      razorpayPaymentId: tickets.razorpayPaymentId,
      createdAt: tickets.createdAt,
      packageName: ticketPackages.name,
      typeName: ticketTypes.name,
      userId: users.id,
      name: users.name,
      email: users.email,
      phone: users.phoneNumber,
      platformRole: users.platformRole,
      allowlistPaymentMode: eventAllowlist.paymentMode,
    })
    .from(tickets)
    .innerJoin(users, eq(users.id, tickets.userId))
    .leftJoin(ticketPackages, eq(ticketPackages.id, tickets.packageId))
    .leftJoin(ticketTypes, eq(ticketTypes.id, tickets.typeId))
    .leftJoin(eventAllowlist, and(eq(eventAllowlist.eventId, tickets.eventId), eq(eventAllowlist.userId, tickets.userId)))
    .where(and(...conds))
    .orderBy(desc(tickets.createdAt));

  const byKey = new Map<string, typeof rows>();
  for (const r of rows) byKey.set(r.key, [...(byKey.get(r.key) ?? []), r]);

  const needle = search?.toLowerCase();
  const bookings: Booking[] = [];
  for (const [key, list] of byKey) {
    const purchaser = list.find((r) => r.isPurchaser) ?? list[list.length - 1];
    if (purchaser.platformRole !== 'user') continue; // HMO admin test bookings stay out of lists
    if (needle) {
      const hay = full ? `${purchaser.name ?? ''} ${purchaser.email}` : purchaser.name ?? '';
      if (!hay.toLowerCase().includes(needle)) continue;
    }

    // Lines: one per ticket (package × type); passes = group passes, people = rows.
    const lines = new Map<string, { optionName: string; people: number; passes: Set<string>; admitted: number; amount: number }>();
    for (const r of list) {
      const optionName = [r.packageName, r.typeName].filter(Boolean).join(' · ') || 'General admission';
      const line = lines.get(optionName) ?? { optionName, people: 0, passes: new Set<string>(), admitted: 0, amount: 0 };
      line.people += 1;
      line.passes.add(r.packagePurchaseId ?? r.ticketId);
      if (r.entryStatus === 'admitted') line.admitted += 1;
      line.amount += r.unitPrice ?? 0;
      lines.set(optionName, line);
    }
    const lineList = [...lines.values()].map((l) => ({
      optionName: l.optionName,
      passes: l.passes.size,
      people: l.people,
      admitted: l.admitted,
      ...(full ? { amountPaise: l.amount } : {}),
    }));

    const base = {
      id: key,
      name: purchaser.name ?? 'Guest',
      lines: lineList,
      people: list.length,
      admitted: list.filter((r) => r.entryStatus === 'admitted').length,
    };
    if (!full) {
      bookings.push(base);
      continue;
    }
    const totalPaise = list.reduce((s, r) => s + (r.unitPrice ?? 0), 0);
    const manual = purchaser.razorpayOrderId?.startsWith('manual_') ?? false;
    bookings.push({
      ...base,
      ticketId: purchaser.ticketId,
      email: purchaser.email,
      phone: purchaser.phone,
      status: purchaser.status,
      source: manual ? 'manual' : 'online',
      paymentMode: manual ? purchaser.allowlistPaymentMode ?? 'manual' : purchaser.razorpayPaymentId ? 'razorpay' : purchaser.allowlistPaymentMode ?? 'razorpay',
      // Fees are not stored per booking yet; amounts are ticket prices.
      subtotalPaise: totalPaise,
      feePaise: 0,
      gstPaise: 0,
      totalPaise,
      createdAt: purchaser.createdAt,
    });
  }
  return bookings;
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
    const header = full
      ? ['Name', 'Email', 'Phone', 'Ticket', 'Passes', 'People', 'Admitted', 'Booking total (INR)', 'Payment mode', 'Status', 'Booked at']
      : ['Name', 'Ticket', 'Passes', 'People', 'Admitted'];
    const rows: unknown[][] = [];
    for (const b of bookings) {
      for (const l of b.lines) {
        if (full) {
          rows.push([
            b.name, b.email, b.phone, l.optionName, l.passes, l.people, l.admitted,
            ((b.totalPaise ?? 0) / 100).toFixed(2), b.paymentMode, b.status, b.createdAt ? new Date(b.createdAt).toISOString() : '',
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

// POST /admin/events/:id/bookings — manual booking (cash / UPI / complimentary)
// { email, name?, payment_mode, items: [{ package_id?, type_id?, passes }], send_email? }
// Priced at the current stage's prices (complimentary = 0). Creates the same per-person
// rows as checkout under a `manual_<uuid>` order id, then confirms them (QR + email).
router.post(
  '/events/:id/bookings',
  requirePermission('payments.manage', byEventParam),
  ah(async (req, res) => {
    const eventId = req.eventId!;
    const b = req.body ?? {};
    const email = normaliseEmail(b.email);
    if (!email) badRequest('A valid email address is required');
    if (!MANUAL_PAYMENT_MODES.includes(b.payment_mode)) badRequest(`payment_mode must be one of: ${MANUAL_PAYMENT_MODES.join(', ')}`);
    const paymentMode = b.payment_mode as ManualPaymentMode;
    if (!Array.isArray(b.items) || b.items.length === 0 || b.items.length > 20) badRequest('Add at least one ticket');
    const items = (b.items as unknown[]).map((x) => {
      const it = (x ?? {}) as Record<string, unknown>;
      if (it.package_id != null && !isUuid(it.package_id)) badRequest('package_id must be a UUID');
      if (it.type_id != null && !isUuid(it.type_id)) badRequest('type_id must be a UUID');
      if (typeof it.passes !== 'number' || !Number.isInteger(it.passes) || it.passes < 1 || it.passes > 100) {
        badRequest('Passes must be a whole number between 1 and 100');
      }
      return { packageId: (it.package_id as string | undefined) ?? null, typeId: (it.type_id as string | undefined) ?? null, passes: it.passes as number };
    });
    const name = typeof b.name === 'string' ? b.name.trim().slice(0, 100) || null : null;

    const [event] = await db.select({ id: events.id }).from(events).where(eq(events.id, eventId));
    if (!event) throw new HttpError(404, 'not_found', 'Event not found');

    // resolvePrice validates that each package/type belongs to this event.
    const resolved: Array<{ resolved: Awaited<ReturnType<typeof resolvePrice>>; quantity: number; unitPriceOverride?: number }> = [];
    for (const it of items) {
      let r;
      try {
        r = await resolvePrice({ eventId, packageId: it.packageId, typeId: it.typeId });
      } catch (err) {
        badRequest(err instanceof Error ? err.message : 'Invalid ticket');
      }
      resolved.push({ resolved: r, quantity: it.passes, unitPriceOverride: paymentMode === 'complimentary' ? 0 : undefined });
    }
    const totalPaise = resolved.reduce((s, r) => s + (r.unitPriceOverride ?? r.resolved.unitPrice) * r.resolved.attendeeCount * r.quantity, 0);
    const orderId = `manual_${crypto.randomUUID()}`;

    const created = await db.transaction(async (tx) => {
      let [user] = await tx.select().from(users).where(eq(users.email, email));
      if (!user) [user] = await tx.insert(users).values({ email, name }).returning();
      // Allowlist row records how this person paid (shown in attendee lists and stats).
      await tx
        .insert(eventAllowlist)
        .values({ eventId, userId: user.id, ticketPrice: totalPaise, paymentMode, bookingStatus: 'invited' })
        .onConflictDoUpdate({
          target: [eventAllowlist.eventId, eventAllowlist.userId],
          set: { paymentMode, ticketPrice: totalPaise },
        });
      const rows = await insertBookingRows(tx, {
        eventId,
        userId: user.id,
        purchaserName: user.name ?? name ?? 'Guest',
        razorpayOrderId: orderId,
        items: resolved,
      });
      await audit(tx, {
        actorUserId: req.staff!.userId,
        action: 'booking.manual_create',
        eventId,
        targetType: 'booking',
        targetId: orderId,
        details: { user_id: user.id, payment_mode: paymentMode, people: rows.totalTickets, total_paise: totalPaise },
      });
      return rows;
    });

    const confirmed = await confirmPaidOrder(orderId, null, { notify: b.send_email !== false });
    res.status(201).json({ ok: true, booking_id: orderId, ticket_id: confirmed?.primary.id ?? null, people: created.totalTickets, total_paise: totalPaise });
  })
);

async function ticketEventOf(req: Request): Promise<string | null> {
  if (!isUuid(req.params.ticketId)) return null;
  const [t] = await db.select({ eventId: tickets.eventId }).from(tickets).where(eq(tickets.id, req.params.ticketId));
  return t?.eventId ?? null;
}

// GET /admin/tickets/:ticketId/qr — the booking's QR, as the attendee received it
router.get(
  '/tickets/:ticketId/qr',
  requirePermission('tickets.manage', ticketEventOf),
  ah(async (req, res) => {
    const [t] = await db.select().from(tickets).where(eq(tickets.id, req.params.ticketId as string));
    const token = t && t.bookingStatus === 'confirmed' ? await bookingQrToken(t) : null;
    if (!token) throw new HttpError(409, 'not_confirmed', 'This ticket has no QR yet (not confirmed)');
    const png = await QRCode.toBuffer(token, { width: 400, margin: 2 });
    res.setHeader('Content-Type', 'image/png');
    res.setHeader('Cache-Control', 'no-store');
    res.send(png);
  })
);

// ─── Notify list (HMO admin only) ────────────────────────────────────────────
// One list across the platform: general signups ("next event") plus any for a specific
// event. notify.read without an event is granted by the HMO admin role only.

async function loadNotify() {
  return db
    .select({ id: notifySignups.id, email: notifySignups.email, eventTitle: events.title, createdAt: notifySignups.createdAt })
    .from(notifySignups)
    .leftJoin(events, eq(events.id, notifySignups.eventId))
    .orderBy(desc(notifySignups.createdAt));
}

router.get(
  '/notify',
  requirePermission('notify.read'),
  ah(async (_req, res) => {
    res.json({ signups: await loadNotify() });
  })
);

router.get(
  '/notify/export',
  requirePermission('notify.read'),
  ah(async (req, res) => {
    const rows = await loadNotify();
    await audit(db, {
      actorUserId: req.staff!.userId,
      action: 'attendees.export',
      targetType: 'notify',
      details: { rows: rows.length, source: 'notify' },
    });
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="notify-list.csv"');
    res.setHeader('Cache-Control', 'no-store');
    res.send(toCsv(['Email', 'List', 'Signed up'], rows.map((r) => [r.email, r.eventTitle ?? 'Next event', new Date(r.createdAt).toISOString()])));
  })
);

export default router;
