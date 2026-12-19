import { Router, Request, Response } from 'express';
import Razorpay from 'razorpay';
import crypto from 'crypto';
import QRCode from 'qrcode';
import { db } from '../../../lib/db';
import { eventAllowlist, tickets, events, users } from '../../../lib/db/schema';
import { and, eq } from 'drizzle-orm';
import { requireAuth } from '../middleware/auth';
import { resolvePrice } from '../services/pricing';
import { signQrToken } from '../services/qrToken';
import { bookingQrToken, bookingRef, bookingTickets, confirmPaidOrder, insertBookingRows, newPrimaryTicketId, primaryOf, sendBookingConfirmation } from '../services/booking';
import { computeFees, type EventFeeSettings } from '../../../lib/fees';

const router = Router();

function getRazorpay() {
  return new Razorpay({
    key_id: process.env.RAZORPAY_KEY_ID!,
    key_secret: process.env.RAZORPAY_KEY_SECRET!,
  });
}

type AttendeeInput = { name?: string; email?: string; phone_number?: string };
type OrderItemInput = { package_id?: string; type_id?: string; quantity: number; attendees?: AttendeeInput[] };

/**
 * Shared checks + server-side pricing for a purchase (create-order, and dev-confirm in local
 * testing): profile complete, event on sale, allowlist, not already booked, every ticket on
 * sale. Sends the error response and returns null when the order can't go ahead.
 */
async function prepareOrder(req: Request, res: Response) {
  const { event_id, package_id, type_id, attendees } = req.body;
  let { items } = req.body as { items?: OrderItemInput[] };

  if (!event_id || typeof event_id !== 'string') {
    res.status(400).json({ error: 'event_id is required' });
    return null;
  }

  // Backward compat: wrap legacy single-item into items array
  if (!items || !Array.isArray(items)) {
    items = [{ package_id: package_id ?? undefined, type_id: type_id ?? undefined, quantity: 1 }];
  }

  if (items.length === 0) {
    res.status(400).json({ error: 'At least one item is required' });
    return null;
  }

  const userId = req.user!.user_id;

  // Every booking needs the buyer's name and WhatsApp number (the login sheet asks for them).
  const [buyer] = await db.select({ name: users.name, phone: users.phoneNumber }).from(users).where(eq(users.id, userId));
  if (!buyer?.name?.trim() || !buyer?.phone?.trim()) {
    res.status(409).json({ error: 'Add your name and WhatsApp number to continue', code: 'profile_incomplete' });
    return null;
  }

  // Sales must be open: the page hides the button, but the API is the real gate.
  const [saleEvent] = await db
    .select({ status: events.status, isTicketingClosed: events.isTicketingClosed })
    .from(events)
    .where(eq(events.id, event_id));
  if (!saleEvent || saleEvent.status === 'draft') {
    res.status(404).json({ error: 'Event not found' });
    return null;
  }
  if (saleEvent.isTicketingClosed) {
    res.status(409).json({ error: 'Ticket sales for this event are closed' });
    return null;
  }

  const [allowlistRow] = await db
    .select()
    .from(eventAllowlist)
    .where(and(eq(eventAllowlist.eventId, event_id), eq(eventAllowlist.userId, userId)));

  if (!allowlistRow) {
    res.status(403).json({ error: 'You are not on the allowlist for this event' });
    return null;
  }

  if (allowlistRow.bookingStatus === 'Booked') {
    const [existingTicket] = await db
      .select()
      .from(tickets)
      .where(and(eq(tickets.eventId, event_id), eq(tickets.userId, userId), eq(tickets.isPackagePurchaser, true)));
    res.status(409).json({ error: 'Ticket already confirmed for this event', ticket_id: existingTicket?.id });
    return null;
  }

  // Resolve prices for all items (server-side — never trust client amount)
  const resolvedItems: Array<{
    resolved: Awaited<ReturnType<typeof resolvePrice>>;
    quantity: number;
    attendees?: AttendeeInput[];
  }> = [];
  let totalAmount = 0;

  for (const item of items) {
    let resolved;
    try {
      resolved = await resolvePrice({ eventId: event_id, packageId: item.package_id, typeId: item.type_id });
    } catch (err) {
      // Unknown ticket, or not on sale in the current stage
      res.status(400).json({ error: err instanceof Error ? err.message : 'This ticket is not available' });
      return null;
    }
    // Same cap as the ticket sheet (10 of one ticket per order)
    const qty = Math.min(10, Math.max(1, Math.floor(Number(item.quantity) || 1)));
    totalAmount += resolved.price * qty;
    resolvedItems.push({ resolved, quantity: qty, attendees: item.attendees });
  }


  return { event_id: event_id as string, userId, attendees: attendees as AttendeeInput[] | undefined, resolvedItems, totalAmount };
}

// POST /tickets/create-order
// Accepts either legacy { event_id, package_id, type_id, attendees }
// or multi-item { event_id, items: [{ package_id?, type_id?, quantity }], attendees? }
router.post('/create-order', requireAuth, async (req: Request, res: Response): Promise<void> => {
  try {
  const prepared = await prepareOrder(req, res);
  if (!prepared) return;
  const { event_id, userId, attendees, resolvedItems } = prepared;
  let { totalAmount } = prepared;

  if (!process.env.RAZORPAY_KEY_ID || !process.env.RAZORPAY_KEY_SECRET) {
    console.error('[create-order] RAZORPAY_KEY_ID / RAZORPAY_KEY_SECRET are not set');
    res.status(503).json({ error: "Payments aren't set up on this server yet. Please try again later." });
    return;
  }

  // Booking fee + GST from the event's settings: the same calculation checkout displays.
  const [eventRow] = await db.select().from(events).where(eq(events.id, event_id));
  if (!eventRow) {
    res.status(404).json({ error: 'Event not found' });
    return;
  }
  const passes = resolvedItems.reduce((n, r) => n + r.quantity, 0);
  const feeSettings: EventFeeSettings = {
    feeType: eventRow.feeType,
    feeValue: eventRow.feeValue,
    feeApplies: eventRow.feeApplies,
    gstRateBp: eventRow.gstRateBp,
    gstAppliesTo: eventRow.gstAppliesTo,
  };
  const breakdown = computeFees(totalAmount, passes, feeSettings);
  totalAmount = breakdown.total;

  const receipt = `rcpt_${Date.now()}`;
  const order = await getRazorpay().orders.create({
    amount: totalAmount,
    currency: 'INR',
    receipt,
  });

  const razorpayOrderId = order.id;

  // Get purchaser info for naming fallback
  const [purchaser] = await db.select({ name: users.name }).from(users).where(eq(users.id, userId));
  const purchaserName = purchaser?.name ?? 'Guest';

  const responseItems: Array<{ package_purchase_id: string | null; ticket_count: number }> = [];
  let totalTickets = 0;

  await db.transaction(async (tx) => {
    // Delete any existing pending tickets for this user+event (clean slate)
    await tx.delete(tickets).where(
      and(eq(tickets.eventId, event_id), eq(tickets.userId, userId), eq(tickets.bookingStatus, 'pending'))
    );

    const created = await insertBookingRows(tx, {
      eventId: event_id,
      userId,
      purchaserName,
      razorpayOrderId,
      items: resolvedItems,
      fallbackAttendees: attendees,
    });
    responseItems.push(...created.items);
    totalTickets = created.totalTickets;
  });

  res.status(200).json({
    order_id: razorpayOrderId,
    amount: totalAmount,
    subtotal: breakdown.subtotal,
    fee: breakdown.fee,
    gst: breakdown.gst,
    currency: 'INR',
    key_id: process.env.RAZORPAY_KEY_ID,
    items: responseItems,
    total_tickets: totalTickets,
    // Backward compat: single-item fields
    package_purchase_id: responseItems[0]?.package_purchase_id ?? null,
    ticket_count: responseItems[0]?.ticket_count ?? 1,
  });
  } catch (err) {
    console.error('[create-order]', err instanceof Error ? err.message : err);
    res.status(500).json({ error: 'Something went wrong' });
  }
});

// POST /tickets/confirm
router.post('/confirm', requireAuth, async (req: Request, res: Response): Promise<void> => {
  try {
  const { razorpay_order_id, razorpay_payment_id, razorpay_signature } = req.body;

  if (!razorpay_order_id || !razorpay_payment_id || !razorpay_signature) {
    res.status(400).json({ error: 'Missing payment fields' });
    return;
  }

  const expected = crypto
    .createHmac('sha256', process.env.RAZORPAY_KEY_SECRET!)
    .update(razorpay_order_id + '|' + razorpay_payment_id)
    .digest('hex');
  const given = Buffer.from(String(razorpay_signature));
  if (given.length !== expected.length || !crypto.timingSafeEqual(given, Buffer.from(expected))) {
    res.status(400).json({ error: 'Invalid payment signature' });
    return;
  }

  // Shared with the webhook; idempotent and race-safe (see services/booking.ts).
  const result = await confirmPaidOrder(razorpay_order_id, razorpay_payment_id);
  if (!result) {
    res.status(404).json({ error: 'Ticket not found' });
    return;
  }
  res.status(200).json({ ticket_id: result.primary.id, package_purchase_id: result.primary.packagePurchaseId });
  } catch (err) {
    console.error('[confirm]', err instanceof Error ? err.message : err);
    res.status(500).json({ error: 'Something went wrong' });
  }
});

// POST /tickets/dev-confirm (local testing only) — { event_id, items } like create-order.
// Books exactly what's in the cart through the same checks, rows and confirmation as a real
// payment (one QR per booking, confirmation email), just without Razorpay. Fail-closed: only
// with ALLOW_DEV_CONFIRM=true and never with NODE_ENV=production.
router.post('/dev-confirm', requireAuth, async (req: Request, res: Response): Promise<void> => {
  try {
    if (process.env.ALLOW_DEV_CONFIRM !== 'true' || process.env.NODE_ENV === 'production') {
      res.status(404).json({ error: 'Not found' });
      return;
    }
    const prepared = await prepareOrder(req, res);
    if (!prepared) return;
    const { event_id, userId, attendees, resolvedItems } = prepared;

    const [purchaser] = await db.select({ name: users.name }).from(users).where(eq(users.id, userId));
    const orderId = `dev_${crypto.randomUUID()}`;
    await db.transaction(async (tx) => {
      await tx.delete(tickets).where(and(eq(tickets.eventId, event_id), eq(tickets.userId, userId), eq(tickets.bookingStatus, 'pending')));
      await insertBookingRows(tx, {
        eventId: event_id,
        userId,
        purchaserName: purchaser?.name ?? 'Guest',
        razorpayOrderId: orderId,
        items: resolvedItems,
        fallbackAttendees: attendees,
      });
    });
    const result = await confirmPaidOrder(orderId, null);
    if (!result) {
      res.status(500).json({ error: 'Could not confirm the test booking' });
      return;
    }
    res.status(200).json({ ticket_id: result.primary.id, package_purchase_id: result.primary.packagePurchaseId });
  } catch (err) {
    console.error('[dev-confirm]', err instanceof Error ? err.message : err);
    res.status(500).json({ error: 'Something went wrong' });
  }
});

// GET /tickets — list caller's confirmed tickets with event details
router.get('/', requireAuth, async (req: Request, res: Response): Promise<void> => {
  try {
    const userId = req.user!.user_id;
    const userTickets = await db
      .select({
        id: tickets.id,
        eventId: tickets.eventId,
        bookingStatus: tickets.bookingStatus,
        entryStatus: tickets.entryStatus,
        createdAt: tickets.createdAt,
        event: {
          slug: events.slug,
          title: events.title,
          eventDate: events.eventDate,
          venue: events.venue,
          backgroundImageUrl: events.backgroundImageUrl,
        },
      })
      .from(tickets)
      .innerJoin(events, eq(tickets.eventId, events.id))
      .where(and(eq(tickets.userId, userId), eq(tickets.bookingStatus, 'confirmed')));
    res.json(userTickets);
  } catch (err) {
    console.error('[GET /tickets]', err instanceof Error ? err.message : err);
    res.status(500).json({ error: 'Something went wrong' });
  }
});

// GET /tickets/:id
router.get('/:id', requireAuth, async (req: Request, res: Response): Promise<void> => {
  const id = req.params.id as string;
  const userId = req.user!.user_id;
  const isAdmin = req.user!.platform_role === 'hmo_admin';

  const [ticket] = await db
    .select()
    .from(tickets)
    .where(eq(tickets.id, id));

  if (!ticket) {
    res.status(404).json({ error: 'Ticket not found' });
    return;
  }

  if (ticket.userId !== userId && !isAdmin) {
    res.status(403).json({ error: 'Forbidden' });
    return;
  }

  const [[event], rows] = await Promise.all([
    db.select().from(events).where(eq(events.id, ticket.eventId)),
    bookingTickets(ticket),
  ]);
  // Every ticket of a group shows the booking's reference (from its primary ticket).
  const primary = primaryOf(rows) ?? ticket;

  res.status(200).json({ ...ticket, bookingRef: bookingRef(primary.id), event });
});

// Scanning and admission moved to the staff scanner: /admin/events/:eventId/scan and
// /admin/events/:eventId/admit (routes/adminScanner.ts).

// GET /tickets/package/:packagePurchaseId — view all tickets in a package
router.get('/package/:packagePurchaseId', requireAuth, async (req: Request, res: Response): Promise<void> => {
  try {
    const packagePurchaseId = req.params.packagePurchaseId as string;
    const userId = req.user!.user_id;
    const isAdmin = req.user!.platform_role === 'hmo_admin';

    const packageTickets = await db
      .select()
      .from(tickets)
      .where(eq(tickets.packagePurchaseId, packagePurchaseId as string));

    if (packageTickets.length === 0) {
      res.status(404).json({ error: 'Package not found' });
      return;
    }

    // Check access: must be the purchaser or admin
    const purchaserTicket = packageTickets.find(t => t.isPackagePurchaser);
    if (!isAdmin && purchaserTicket?.userId !== userId) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }

    const enriched = await Promise.all(packageTickets.map(async (t) => {
      const [u] = await db.select({ name: users.name, email: users.email }).from(users).where(eq(users.id, t.userId));
      return {
        ...t,
        userName: u?.name ?? null,
        userEmail: u?.email ?? null,
      };
    }));

    res.json({ tickets: enriched });
  } catch (err) {
    console.error('[GET /tickets/package/:id]', err instanceof Error ? err.message : err);
    res.status(500).json({ error: 'Something went wrong' });
  }
});

// GET /tickets/:id/qr
router.get('/:id/qr', requireAuth, async (req: Request, res: Response): Promise<void> => {
  const id = req.params.id as string;
  const userId = req.user!.user_id;
  const isAdmin = req.user!.platform_role === 'hmo_admin';

  const [ticket] = await db
    .select()
    .from(tickets)
    .where(eq(tickets.id, id));

  if (!ticket) {
    res.status(404).json({ error: 'Ticket not found' });
    return;
  }

  if (ticket.userId !== userId && !isAdmin) {
    res.status(403).json({ error: 'Forbidden' });
    return;
  }

  // A group booking has one QR code (on the purchaser's row); every row in it shows that code.
  const token = ticket.bookingStatus === 'confirmed' ? await bookingQrToken(ticket) : null;
  if (!token) {
    res.status(400).json({ error: 'Ticket not yet confirmed' });
    return;
  }

  const buffer = await QRCode.toBuffer(token, { width: 300, margin: 2 });
  res.setHeader('Content-Type', 'image/png');
  res.status(200).send(buffer);
});

export default router;
