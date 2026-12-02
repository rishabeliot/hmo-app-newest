import { Router, Request, Response } from 'express';
import Razorpay from 'razorpay';
import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import QRCode from 'qrcode';
import { db } from '../../../lib/db';
import { eventAllowlist, tickets, events, users, ticketPackages, ticketTypes, ticketStages } from '../../../lib/db/schema';
import { and, eq, sql } from 'drizzle-orm';
import { requireAuth } from '../middleware/auth';
import { sendTicketConfirmation } from '../services/mailer';
import { sendWhatsAppTicketConfirmation } from '../services/whatsapp';
import { resolvePrice } from '../services/pricing';

const router = Router();

function getRazorpay() {
  return new Razorpay({
    key_id: process.env.RAZORPAY_KEY_ID!,
    key_secret: process.env.RAZORPAY_KEY_SECRET!,
  });
}

// POST /tickets/create-order
// Accepts either legacy { event_id, package_id, type_id, attendees }
// or multi-item { event_id, items: [{ package_id?, type_id?, quantity }], attendees? }
router.post('/create-order', requireAuth, async (req: Request, res: Response): Promise<void> => {
  try {
  const { event_id, package_id, type_id, attendees } = req.body;
  let { items } = req.body as { items?: Array<{ package_id?: string; type_id?: string; quantity: number; attendees?: Array<{ name?: string; email?: string; phone_number?: string }> }> };

  if (!event_id || typeof event_id !== 'string') {
    res.status(400).json({ error: 'event_id is required' });
    return;
  }

  // Backward compat: wrap legacy single-item into items array
  if (!items || !Array.isArray(items)) {
    items = [{ package_id: package_id ?? undefined, type_id: type_id ?? undefined, quantity: 1 }];
  }

  if (items.length === 0) {
    res.status(400).json({ error: 'At least one item is required' });
    return;
  }

  const userId = req.user!.user_id;

  const [allowlistRow] = await db
    .select()
    .from(eventAllowlist)
    .where(and(eq(eventAllowlist.eventId, event_id), eq(eventAllowlist.userId, userId)));

  if (!allowlistRow) {
    res.status(403).json({ error: 'You are not on the allowlist for this event' });
    return;
  }

  if (allowlistRow.bookingStatus === 'Booked') {
    const [existingTicket] = await db
      .select()
      .from(tickets)
      .where(and(eq(tickets.eventId, event_id), eq(tickets.userId, userId), eq(tickets.isPackagePurchaser, true)));
    res.status(409).json({ error: 'Ticket already confirmed for this event', ticket_id: existingTicket?.id });
    return;
  }

  // Resolve prices for all items (server-side — never trust client amount)
  const resolvedItems: Array<{
    resolved: Awaited<ReturnType<typeof resolvePrice>>;
    quantity: number;
    attendees?: Array<{ name?: string; email?: string; phone_number?: string }>;
  }> = [];
  let totalAmount = 0;

  for (const item of items) {
    const resolved = await resolvePrice({ eventId: event_id, packageId: item.package_id, typeId: item.type_id });
    const qty = Math.max(1, Math.floor(item.quantity ?? 1));
    totalAmount += resolved.price * qty;
    resolvedItems.push({ resolved, quantity: qty, attendees: item.attendees });
  }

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

    let isFirstItem = true;

    for (const { resolved, quantity, attendees: itemAttendees } of resolvedItems) {
      for (let q = 0; q < quantity; q++) {
        const isPackage = resolved.attendeeCount > 1;
        const packagePurchaseId = isPackage ? crypto.randomUUID() : null;

        // Ticket 0: the purchaser
        await tx.insert(tickets).values({
          eventId: event_id,
          userId,
          bookingStatus: 'pending',
          razorpayOrderId,
          packageId: resolved.packageId,
          typeId: resolved.typeId,
          stageId: resolved.stageId,
          unitPrice: resolved.unitPrice,
          packagePurchaseId,
          isPackagePurchaser: isFirstItem, // only the first ticket overall is the primary purchaser
        });

        // Tickets 1..N-1: package attendees
        if (isPackage) {
          const attendeeList = itemAttendees ?? attendees ?? [];
          for (let i = 1; i < resolved.attendeeCount; i++) {
            const attendee = attendeeList[(q * (resolved.attendeeCount - 1)) + (i - 1)];
            let attendeeUserId = userId;
            let attendeeName = `${purchaserName} +${totalTickets + i}`;
            let attendeePhone: string | null = null;

            if (attendee?.email) {
              let [existingUser] = await tx.select().from(users).where(eq(users.email, attendee.email));
              if (!existingUser) {
                [existingUser] = await tx.insert(users).values({
                  email: attendee.email,
                  name: attendee.name ?? attendeeName,
                  phoneNumber: attendee.phone_number ?? null,
                }).returning();
              }
              attendeeUserId = existingUser.id;
              attendeeName = attendee.name ?? existingUser.name ?? attendeeName;
              attendeePhone = attendee.phone_number ?? existingUser.phoneNumber ?? null;
            }

            await tx.insert(tickets).values({
              eventId: event_id,
              userId: attendeeUserId,
              bookingStatus: 'pending',
              razorpayOrderId,
              packageId: resolved.packageId,
              typeId: resolved.typeId,
              stageId: resolved.stageId,
              unitPrice: resolved.unitPrice,
              packagePurchaseId,
              isPackagePurchaser: false,
              attendeeName,
              attendeePhone,
            });
          }
        }

        responseItems.push({
          package_purchase_id: packagePurchaseId,
          ticket_count: resolved.attendeeCount,
        });
        totalTickets += resolved.attendeeCount;
        isFirstItem = false;
      }
    }
  });

  res.status(200).json({
    order_id: razorpayOrderId,
    amount: totalAmount,
    currency: 'INR',
    key_id: process.env.RAZORPAY_KEY_ID,
    items: responseItems,
    total_tickets: totalTickets,
    // Backward compat: single-item fields
    package_purchase_id: responseItems[0]?.package_purchase_id ?? null,
    ticket_count: responseItems[0]?.ticket_count ?? 1,
  });
  } catch (err) {
    console.error('[create-order]', err);
    res.status(500).json({ error: String(err instanceof Error ? err.message : err) });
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

  const body = razorpay_order_id + '|' + razorpay_payment_id;
  const expected = crypto
    .createHmac('sha256', process.env.RAZORPAY_KEY_SECRET!)
    .update(body)
    .digest('hex');

  if (expected !== razorpay_signature) {
    res.status(400).json({ error: 'Invalid payment signature' });
    return;
  }

  // Find ALL tickets with this order ID (may be multiple for packages)
  const orderTickets = await db
    .select()
    .from(tickets)
    .where(eq(tickets.razorpayOrderId, razorpay_order_id));

  if (orderTickets.length === 0) {
    res.status(404).json({ error: 'Ticket not found' });
    return;
  }

  const primaryTicket = orderTickets.find(t => t.isPackagePurchaser) ?? orderTickets[0];

  // Idempotent — already confirmed
  if (primaryTicket.bookingStatus === 'confirmed') {
    res.status(200).json({ ticket_id: primaryTicket.id, package_purchase_id: primaryTicket.packagePurchaseId });
    return;
  }

  // Generate ONE QR token (shared across package)
  const qrPayload: Record<string, unknown> = {
    ticket_id: primaryTicket.id,
    event_id: primaryTicket.eventId,
    user_id: primaryTicket.userId,
    issued_at: Date.now(),
  };
  if (primaryTicket.packagePurchaseId) {
    qrPayload.package_purchase_id = primaryTicket.packagePurchaseId;
    qrPayload.attendee_count = orderTickets.length;
  }

  const qrCodeToken = jwt.sign(qrPayload, process.env.QR_HMAC_SECRET!, { expiresIn: '30d' });

  // Update ALL tickets in the order to confirmed with the same QR token
  await db
    .update(tickets)
    .set({ bookingStatus: 'confirmed', razorpayPaymentId: razorpay_payment_id, qrCodeToken })
    .where(eq(tickets.razorpayOrderId, razorpay_order_id));

  // Update allowlist for purchaser
  await db
    .update(eventAllowlist)
    .set({ bookingStatus: 'Booked' })
    .where(and(eq(eventAllowlist.eventId, primaryTicket.eventId), eq(eventAllowlist.userId, primaryTicket.userId)));

  const [[user], [event], qrBuffer] = await Promise.all([
    db.select().from(users).where(eq(users.id, primaryTicket.userId)),
    db.select().from(events).where(eq(events.id, primaryTicket.eventId)),
    QRCode.toBuffer(qrCodeToken, { width: 300, margin: 2 }),
  ]);

  if (user && event) {
    sendTicketConfirmation(user.email, user.name, qrBuffer, event.title, event.eventDate, event.mapsUrl).catch(console.error);
    if (user.phoneNumber) {
      sendWhatsAppTicketConfirmation(user.phoneNumber).catch(console.error);
    }
  }

  res.status(200).json({ ticket_id: primaryTicket.id, package_purchase_id: primaryTicket.packagePurchaseId });
  } catch (err) {
    console.error('[confirm]', err);
    res.status(500).json({ error: String(err instanceof Error ? err.message : err) });
  }
});

// POST /tickets/dev-confirm (dev only)
router.post('/dev-confirm', requireAuth, async (req: Request, res: Response): Promise<void> => {
  try {
  if (process.env.NODE_ENV === 'production') {
    res.status(404).json({ error: 'Not found' });
    return;
  }

  const { event_id } = req.body;
  if (!event_id || typeof event_id !== 'string') {
    res.status(400).json({ error: 'event_id is required' });
    return;
  }

  const userId = req.user!.user_id;

  const [allowlistRow] = await db
    .select()
    .from(eventAllowlist)
    .where(and(eq(eventAllowlist.eventId, event_id), eq(eventAllowlist.userId, userId)));

  if (!allowlistRow) {
    res.status(403).json({ error: 'You are not on the allowlist for this event' });
    return;
  }

  if (allowlistRow.bookingStatus === 'Booked') {
    const [existingTicket] = await db
      .select()
      .from(tickets)
      .where(and(eq(tickets.eventId, event_id), eq(tickets.userId, userId)));
    res.status(409).json({ error: 'Already booked', ticket_id: existingTicket?.id });
    return;
  }

  // Find or insert ticket in pending state
  const existingTickets = await db
    .select()
    .from(tickets)
    .where(and(eq(tickets.eventId, event_id), eq(tickets.userId, userId)));

  let ticketId: string;
  if (existingTickets.length > 0) {
    ticketId = existingTickets[0].id;
  } else {
    const [inserted] = await db
      .insert(tickets)
      .values({ eventId: event_id, userId, bookingStatus: 'pending' })
      .returning({ id: tickets.id });
    ticketId = inserted.id;
  }

  const qrCodeToken = jwt.sign(
    { ticket_id: ticketId, event_id, user_id: userId, issued_at: Date.now() },
    process.env.QR_HMAC_SECRET!,
    { expiresIn: '30d' }
  );

  await db
    .update(tickets)
    .set({ bookingStatus: 'confirmed', qrCodeToken })
    .where(eq(tickets.id, ticketId));

  await db
    .update(eventAllowlist)
    .set({ bookingStatus: 'Booked' })
    .where(and(eq(eventAllowlist.eventId, event_id), eq(eventAllowlist.userId, userId)));

  const [[user], [event], qrBuffer] = await Promise.all([
    db.select().from(users).where(eq(users.id, userId)),
    db.select().from(events).where(eq(events.id, event_id)),
    QRCode.toBuffer(qrCodeToken, { width: 300, margin: 2 }),
  ]);

  if (user && event) {
    sendTicketConfirmation(user.email, user.name, qrBuffer, event.title, event.eventDate, event.mapsUrl).catch(console.error);
    if (user.phoneNumber) {
      sendWhatsAppTicketConfirmation(user.phoneNumber).catch(console.error);
    }
  }

  res.status(200).json({ ticket_id: ticketId });
  } catch (err) {
    console.error('[dev-confirm]', err);
    res.status(500).json({ error: String(err instanceof Error ? err.message : err) });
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
    console.error('[GET /tickets]', err);
    res.status(500).json({ error: String(err instanceof Error ? err.message : err) });
  }
});

// GET /tickets/:id
router.get('/:id', requireAuth, async (req: Request, res: Response): Promise<void> => {
  const id = req.params.id as string;
  const userId = req.user!.user_id;
  const isAdmin = req.user!.is_admin;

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

  const [event] = await db
    .select()
    .from(events)
    .where(eq(events.id, ticket.eventId));

  res.status(200).json({ ...ticket, event });
});

// POST /tickets/scan — decode QR and return ticket + package info (admin only)
router.post('/scan', requireAuth, async (req: Request, res: Response): Promise<void> => {
  if (!req.user!.is_admin) {
    res.status(403).json({ error: 'Admin only' });
    return;
  }

  try {
    const { qr_token } = req.body;
    if (!qr_token || typeof qr_token !== 'string') {
      res.status(400).json({ error: 'qr_token is required' });
      return;
    }

    let payload: any;
    try {
      payload = jwt.verify(qr_token, process.env.QR_HMAC_SECRET!);
    } catch {
      res.status(400).json({ error: 'Invalid or expired QR token' });
      return;
    }

    const [ticket] = await db.select().from(tickets).where(eq(tickets.id, payload.ticket_id));
    if (!ticket) {
      res.status(404).json({ error: 'Ticket not found' });
      return;
    }

    const [event] = await db.select({ title: events.title }).from(events).where(eq(events.id, ticket.eventId));
    const [purchaserUser] = await db.select({ name: users.name }).from(users).where(eq(users.id, ticket.userId));

    // Check if this is a package purchase
    if (ticket.packagePurchaseId) {
      const packageTickets = await db
        .select()
        .from(tickets)
        .where(eq(tickets.packagePurchaseId, ticket.packagePurchaseId));

      const [pkg] = ticket.packageId
        ? await db.select({ name: ticketPackages.name }).from(ticketPackages).where(eq(ticketPackages.id, ticket.packageId))
        : [null];

      const [typ] = ticket.typeId
        ? await db.select({ name: ticketTypes.name }).from(ticketTypes).where(eq(ticketTypes.id, ticket.typeId))
        : [null];

      const admittedCount = packageTickets.filter(t => t.entryStatus === 'admitted').length;

      const attendeesList = await Promise.all(packageTickets.map(async (t) => {
        const [u] = await db.select({ name: users.name }).from(users).where(eq(users.id, t.userId));
        return {
          ticket_id: t.id,
          name: t.attendeeName ?? u?.name ?? 'Unknown',
          entry_status: t.entryStatus,
          is_purchaser: t.isPackagePurchaser,
        };
      }));

      res.json({
        ticket_id: ticket.id,
        event_title: event?.title ?? 'Unknown',
        purchaser_name: purchaserUser?.name ?? 'Unknown',
        is_package: true,
        package_name: pkg?.name ?? null,
        type_name: typ?.name ?? null,
        attendee_count: packageTickets.length,
        admitted_count: admittedCount,
        remaining: packageTickets.length - admittedCount,
        attendees: attendeesList,
      });
    } else {
      // Single ticket
      res.json({
        ticket_id: ticket.id,
        event_title: event?.title ?? 'Unknown',
        purchaser_name: purchaserUser?.name ?? 'Unknown',
        is_package: false,
        package_name: null,
        type_name: null,
        attendee_count: 1,
        admitted_count: ticket.entryStatus === 'admitted' ? 1 : 0,
        remaining: ticket.entryStatus === 'admitted' ? 0 : 1,
        attendees: [{
          ticket_id: ticket.id,
          name: purchaserUser?.name ?? 'Unknown',
          entry_status: ticket.entryStatus,
          is_purchaser: true,
        }],
      });
    }
  } catch (err) {
    console.error('[scan]', err);
    res.status(500).json({ error: String(err instanceof Error ? err.message : err) });
  }
});

// POST /tickets/:id/admit  [Admin only]
router.post('/:id/admit', requireAuth, async (req: Request, res: Response): Promise<void> => {
  if (!req.user!.is_admin) {
    res.status(403).json({ error: 'Admin only' });
    return;
  }

  try {
  const ticketId = req.params.id as string;
  const { admit_count } = req.body;
  const count = admit_count ?? 1;

  const [ticket] = await db.select().from(tickets).where(eq(tickets.id, ticketId));
  if (!ticket) {
    res.status(404).json({ error: 'Ticket not found' });
    return;
  }

  // For package tickets, handle partial admission
  if (ticket.packagePurchaseId && count >= 1) {
    const packageTickets = await db
      .select()
      .from(tickets)
      .where(eq(tickets.packagePurchaseId, ticket.packagePurchaseId));

    const notEntered = packageTickets.filter(t => t.entryStatus === 'not_entered');
    if (count > notEntered.length) {
      res.status(409).json({
        error: `Only ${notEntered.length} attendee(s) remaining to admit`,
        admitted_count: packageTickets.length - notEntered.length,
        total: packageTickets.length,
      });
      return;
    }

    // Admit N tickets (purchaser first)
    const toAdmit = notEntered
      .sort((a, b) => (b.isPackagePurchaser ? 1 : 0) - (a.isPackagePurchaser ? 1 : 0))
      .slice(0, count);

    for (const t of toAdmit) {
      await db.update(tickets).set({ entryStatus: 'admitted' }).where(eq(tickets.id, t.id));
    }

    const newAdmitted = packageTickets.filter(t => t.entryStatus === 'admitted').length + count;
    res.json({
      ok: true,
      admitted_now: count,
      total_admitted: newAdmitted,
      total: packageTickets.length,
    });
  } else {
    // Single ticket
    if (ticket.entryStatus === 'admitted') {
      res.status(409).json({ error: 'Already admitted' });
      return;
    }
    await db.update(tickets).set({ entryStatus: 'admitted' }).where(eq(tickets.id, ticketId));
    res.json({ ok: true });
  }
  } catch (err) {
    console.error('[admit]', err);
    res.status(500).json({ error: String(err instanceof Error ? err.message : err) });
  }
});

// GET /tickets/package/:packagePurchaseId — view all tickets in a package
router.get('/package/:packagePurchaseId', requireAuth, async (req: Request, res: Response): Promise<void> => {
  try {
    const packagePurchaseId = req.params.packagePurchaseId as string;
    const userId = req.user!.user_id;
    const isAdmin = req.user!.is_admin;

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
    console.error('[GET /tickets/package/:id]', err);
    res.status(500).json({ error: String(err instanceof Error ? err.message : err) });
  }
});

// GET /tickets/:id/qr
router.get('/:id/qr', requireAuth, async (req: Request, res: Response): Promise<void> => {
  const id = req.params.id as string;
  const userId = req.user!.user_id;
  const isAdmin = req.user!.is_admin;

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

  if (!ticket.qrCodeToken) {
    res.status(400).json({ error: 'Ticket not yet confirmed' });
    return;
  }

  const buffer = await QRCode.toBuffer(ticket.qrCodeToken, { width: 300, margin: 2 });
  res.setHeader('Content-Type', 'image/png');
  res.status(200).send(buffer);
});

export default router;
