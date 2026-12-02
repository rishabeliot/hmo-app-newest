import { Router, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import QRCode from 'qrcode';
import { db } from '../../../lib/db';
import { eventAllowlist, users, events, waitlist, tickets, ticketStages, ticketPackages, ticketTypes, priceMatrix } from '../../../lib/db/schema';
import { eq, and, ilike, or, desc, asc, sql } from 'drizzle-orm';
import { requireAuth } from '../middleware/auth';
import { sendTicketConfirmation } from '../services/mailer';
import { sendWhatsAppTicketConfirmation } from '../services/whatsapp';
import { getEventPricing } from '../services/pricing';

const router = Router();

function guardAdmin(req: Request, res: Response): boolean {
  if (!req.user?.is_admin) {
    res.status(403).json({ error: 'Admin access required' });
    return false;
  }
  return true;
}

// GET /admin/events
router.get('/events', requireAuth, async (req: Request, res: Response): Promise<void> => {
  if (!guardAdmin(req, res)) return;

  const allEvents = await db
    .select({
      id: events.id,
      title: events.title,
      eventDate: events.eventDate,
      venue: events.venue,
      isTicketingClosed: events.isTicketingClosed,
      isUpcoming: events.isUpcoming,
    })
    .from(events)
    .orderBy(desc(events.eventDate));

  res.json({ events: allEvents });
});

// POST /admin/events
router.post('/events', requireAuth, async (req: Request, res: Response): Promise<void> => {
  if (!guardAdmin(req, res)) return;

  try {
  const {
    title, description, eventDate, timeDisplay, venue, location, mapsUrl,
    defaultTicketPrice, capacity, waitlistingEnabled, isUpcoming,
    backgroundImageUrl, greetingImageUrl, checkoutImageUrl, confirmationImageUrl, ticketVisualUrl,
    stages, packages, types, price_matrix,
  } = req.body;

  if (!title || !eventDate || defaultTicketPrice === undefined) {
    res.status(400).json({ error: 'title, eventDate, and defaultTicketPrice are required' });
    return;
  }

  // Validate stage dates don't overlap
  if (stages && Array.isArray(stages) && stages.length > 1) {
    const sorted = [...stages].sort((a: any, b: any) => new Date(a.starts_at).getTime() - new Date(b.starts_at).getTime());
    for (let i = 1; i < sorted.length; i++) {
      if (new Date(sorted[i].starts_at) < new Date(sorted[i - 1].ends_at)) {
        res.status(400).json({ error: `Stage date ranges overlap: "${sorted[i - 1].name}" and "${sorted[i].name}"` });
        return;
      }
    }
  }

  // Validate attendee_count >= 1 for packages
  if (packages && Array.isArray(packages)) {
    for (const pkg of packages) {
      if (pkg.attendee_count !== undefined && pkg.attendee_count < 1) {
        res.status(400).json({ error: 'Package attendee_count must be >= 1' });
        return;
      }
    }
  }

  // Use a transaction to insert event + pricing config atomically
  const result = await db.transaction(async (tx) => {
    const [event] = await tx.insert(events).values({
      title,
      // Interim until the admin rewrite: the events_fill_slug trigger derives the slug from
      // the title, and admin-created events stay visible immediately as before.
      slug: sql`NULL`,
      status: 'published',
      description: description ?? null,
      eventDate: new Date(eventDate),
      timeDisplay: timeDisplay ?? null,
      venue: venue ?? null,
      location: location ?? null,
      mapsUrl: mapsUrl ?? null,
      defaultTicketPrice: Number(defaultTicketPrice),
      capacity: capacity != null ? Number(capacity) : null,
      waitlistingEnabled: waitlistingEnabled ?? true,
      isUpcoming: isUpcoming ?? true,
      isTicketingClosed: false,
      backgroundImageUrl: backgroundImageUrl ?? null,
      greetingImageUrl: greetingImageUrl ?? null,
      checkoutImageUrl: checkoutImageUrl ?? null,
      confirmationImageUrl: confirmationImageUrl ?? null,
      ticketVisualUrl: ticketVisualUrl ?? null,
    }).returning();

    const eventId = event.id;

    // Insert stages and collect IDs (index → UUID)
    const stageIds: string[] = [];
    if (stages && Array.isArray(stages) && stages.length > 0) {
      const inserted = await tx.insert(ticketStages).values(
        stages.map((s: any, i: number) => ({
          eventId,
          name: s.name,
          description: s.description ?? null,
          startsAt: new Date(s.starts_at),
          endsAt: new Date(s.ends_at),
          sortOrder: s.sort_order ?? i,
        }))
      ).returning({ id: ticketStages.id });
      stageIds.push(...inserted.map((r) => r.id));
    }

    // Insert packages and collect IDs
    const packageIds: string[] = [];
    if (packages && Array.isArray(packages) && packages.length > 0) {
      const inserted = await tx.insert(ticketPackages).values(
        packages.map((p: any, i: number) => ({
          eventId,
          name: p.name,
          attendeeCount: p.attendee_count ?? 1,
          sortOrder: p.sort_order ?? i,
        }))
      ).returning({ id: ticketPackages.id });
      packageIds.push(...inserted.map((r) => r.id));
    }

    // Insert types and collect IDs
    const typeIds: string[] = [];
    if (types && Array.isArray(types) && types.length > 0) {
      const inserted = await tx.insert(ticketTypes).values(
        types.map((t: any, i: number) => ({
          eventId,
          name: t.name,
          description: t.description ?? null,
          sortOrder: t.sort_order ?? i,
        }))
      ).returning({ id: ticketTypes.id });
      typeIds.push(...inserted.map((r) => r.id));
    }

    // Insert price matrix rows, mapping *_index to UUIDs
    if (price_matrix && Array.isArray(price_matrix) && price_matrix.length > 0) {
      const matrixRows = price_matrix.map((m: any) => {
        const stageId = m.stage_index != null ? stageIds[m.stage_index] : null;
        const packageId = m.package_index != null ? packageIds[m.package_index] : null;
        const typeId = m.type_index != null ? typeIds[m.type_index] : null;

        if (m.stage_index != null && !stageId) throw new Error(`Invalid stage_index: ${m.stage_index}`);
        if (m.package_index != null && !packageId) throw new Error(`Invalid package_index: ${m.package_index}`);
        if (m.type_index != null && !typeId) throw new Error(`Invalid type_index: ${m.type_index}`);

        return {
          eventId,
          stageId,
          packageId,
          typeId,
          price: Number(m.price),
        };
      });
      await tx.insert(priceMatrix).values(matrixRows);
    }

    return event;
  });

  res.status(201).json({ event: result });
  } catch (err) {
    console.error('[POST /admin/events]', err);
    res.status(500).json({ error: String(err instanceof Error ? err.message : err) });
  }
});

// GET /admin/events/:id
router.get('/events/:id', requireAuth, async (req: Request, res: Response): Promise<void> => {
  if (!guardAdmin(req, res)) return;

  try {
  const eventId = req.params.id as string;

  const [event] = await db
    .select()
    .from(events)
    .where(eq(events.id, eventId));

  if (!event) {
    res.status(404).json({ error: 'Event not found' });
    return;
  }

  const pricing = await getEventPricing(eventId);

  res.json({ event, pricing });
  } catch (err) {
    console.error('[GET /admin/events/:id]', err);
    res.status(500).json({ error: String(err instanceof Error ? err.message : err) });
  }
});

// PATCH /admin/events/:id/pricing — delete-and-replace pricing config
router.patch('/events/:id/pricing', requireAuth, async (req: Request, res: Response): Promise<void> => {
  if (!guardAdmin(req, res)) return;

  try {
  const eventId = req.params.id as string;
  const { stages, packages, types, price_matrix } = req.body;

  // Verify event exists
  const [event] = await db.select({ id: events.id }).from(events).where(eq(events.id, eventId));
  if (!event) {
    res.status(404).json({ error: 'Event not found' });
    return;
  }

  // Validate stage dates don't overlap
  if (stages && Array.isArray(stages) && stages.length > 1) {
    const sorted = [...stages].sort((a: any, b: any) => new Date(a.starts_at).getTime() - new Date(b.starts_at).getTime());
    for (let i = 1; i < sorted.length; i++) {
      if (new Date(sorted[i].starts_at) < new Date(sorted[i - 1].ends_at)) {
        res.status(400).json({ error: `Stage date ranges overlap: "${sorted[i - 1].name}" and "${sorted[i].name}"` });
        return;
      }
    }
  }

  await db.transaction(async (tx) => {
    // Delete existing pricing config (cascading to price_matrix via FK)
    await tx.delete(priceMatrix).where(eq(priceMatrix.eventId, eventId));
    await tx.delete(ticketStages).where(eq(ticketStages.eventId, eventId));
    await tx.delete(ticketPackages).where(eq(ticketPackages.eventId, eventId));
    await tx.delete(ticketTypes).where(eq(ticketTypes.eventId, eventId));

    // Re-insert stages
    const stageIds: string[] = [];
    if (stages && Array.isArray(stages) && stages.length > 0) {
      const inserted = await tx.insert(ticketStages).values(
        stages.map((s: any, i: number) => ({
          eventId,
          name: s.name,
          description: s.description ?? null,
          startsAt: new Date(s.starts_at),
          endsAt: new Date(s.ends_at),
          sortOrder: s.sort_order ?? i,
        }))
      ).returning({ id: ticketStages.id });
      stageIds.push(...inserted.map((r) => r.id));
    }

    // Re-insert packages
    const packageIds: string[] = [];
    if (packages && Array.isArray(packages) && packages.length > 0) {
      const inserted = await tx.insert(ticketPackages).values(
        packages.map((p: any, i: number) => ({
          eventId,
          name: p.name,
          attendeeCount: p.attendee_count ?? 1,
          sortOrder: p.sort_order ?? i,
        }))
      ).returning({ id: ticketPackages.id });
      packageIds.push(...inserted.map((r) => r.id));
    }

    // Re-insert types
    const typeIds: string[] = [];
    if (types && Array.isArray(types) && types.length > 0) {
      const inserted = await tx.insert(ticketTypes).values(
        types.map((t: any, i: number) => ({
          eventId,
          name: t.name,
          description: t.description ?? null,
          sortOrder: t.sort_order ?? i,
        }))
      ).returning({ id: ticketTypes.id });
      typeIds.push(...inserted.map((r) => r.id));
    }

    // Re-insert price matrix
    if (price_matrix && Array.isArray(price_matrix) && price_matrix.length > 0) {
      const matrixRows = price_matrix.map((m: any) => {
        const stageId = m.stage_index != null ? stageIds[m.stage_index] : null;
        const packageId = m.package_index != null ? packageIds[m.package_index] : null;
        const typeId = m.type_index != null ? typeIds[m.type_index] : null;

        if (m.stage_index != null && !stageId) throw new Error(`Invalid stage_index: ${m.stage_index}`);
        if (m.package_index != null && !packageId) throw new Error(`Invalid package_index: ${m.package_index}`);
        if (m.type_index != null && !typeId) throw new Error(`Invalid type_index: ${m.type_index}`);

        return { eventId, stageId, packageId, typeId, price: Number(m.price) };
      });
      await tx.insert(priceMatrix).values(matrixRows);
    }
  });

  const pricing = await getEventPricing(eventId);
  res.json({ ok: true, pricing });
  } catch (err) {
    console.error('[PATCH /admin/events/:id/pricing]', err);
    res.status(500).json({ error: String(err instanceof Error ? err.message : err) });
  }
});

// GET /admin/events/:id/stats
router.get('/events/:id/stats', requireAuth, async (req: Request, res: Response): Promise<void> => {
  if (!guardAdmin(req, res)) return;

  const eventId = req.params.id as string;

  // Allowlist-based stats (backward compatible)
  const [allowlistStats] = await db
    .select({
      total_booked: sql<number>`COUNT(*) FILTER (WHERE ${eventAllowlist.bookingStatus} = 'Booked')`,
      total_revenue: sql<number>`COALESCE(SUM(${eventAllowlist.ticketPrice}) FILTER (WHERE ${eventAllowlist.bookingStatus} = 'Booked'), 0)`,
      revenue_razorpay: sql<number>`COALESCE(SUM(${eventAllowlist.ticketPrice}) FILTER (WHERE ${eventAllowlist.bookingStatus} = 'Booked' AND ${eventAllowlist.paymentMode} = 'razorpay'), 0)`,
      revenue_cash: sql<number>`COALESCE(SUM(${eventAllowlist.ticketPrice}) FILTER (WHERE ${eventAllowlist.bookingStatus} = 'Booked' AND ${eventAllowlist.paymentMode} LIKE 'cash%'), 0)`,
      total_allowlist: sql<number>`COUNT(*)`,
    })
    .from(eventAllowlist)
    .innerJoin(users, eq(eventAllowlist.userId, users.id))
    .where(and(eq(eventAllowlist.eventId, eventId), eq(users.isAdmin, false)));

  // Ticket-based stats (accurate for packages where unit_price is set)
  const [ticketStats] = await db
    .select({
      total_tickets: sql<number>`COUNT(*)`,
      total_confirmed: sql<number>`COUNT(*) FILTER (WHERE ${tickets.bookingStatus} = 'confirmed')`,
      total_admitted: sql<number>`COUNT(*) FILTER (WHERE ${tickets.entryStatus} = 'admitted')`,
      ticket_revenue: sql<number>`COALESCE(SUM(${tickets.unitPrice}) FILTER (WHERE ${tickets.bookingStatus} = 'confirmed'), 0)`,
    })
    .from(tickets)
    .where(eq(tickets.eventId, eventId));

  res.json({ stats: { ...allowlistStats, ...ticketStats } });
});

// GET /admin/events/:id/attendees
router.get('/events/:id/attendees', requireAuth, async (req: Request, res: Response): Promise<void> => {
  if (!guardAdmin(req, res)) return;

  const eventId = req.params.id as string;
  const { search, sort, order } = req.query as { search?: string; sort?: string; order?: string };

  let attendees = await db
    .select({
      user_id: users.id,
      name: users.name,
      email: users.email,
      phone_number: users.phoneNumber,
      ticket_price: eventAllowlist.ticketPrice,
      payment_mode: eventAllowlist.paymentMode,
      booking_status: eventAllowlist.bookingStatus,
      entry_status: tickets.entryStatus,
      unit_price: tickets.unitPrice,
      package_purchase_id: tickets.packagePurchaseId,
      is_package_purchaser: tickets.isPackagePurchaser,
      attendee_name: tickets.attendeeName,
      ticket_type_id: tickets.typeId,
      ticket_package_id: tickets.packageId,
    })
    .from(eventAllowlist)
    .innerJoin(users, eq(eventAllowlist.userId, users.id))
    .leftJoin(
      tickets,
      and(eq(tickets.eventId, eventAllowlist.eventId), eq(tickets.userId, eventAllowlist.userId))
    )
    .where(
      search
        ? and(
            eq(eventAllowlist.eventId, eventId),
            or(
              ilike(sql`COALESCE(${users.name}, '')`, `%${search}%`),
              ilike(users.email, `%${search}%`)
            )
          )
        : eq(eventAllowlist.eventId, eventId)
    );

  if (sort) {
    attendees = attendees.sort((a, b) => {
      const aVal = String((a as Record<string, unknown>)[sort] ?? '');
      const bVal = String((b as Record<string, unknown>)[sort] ?? '');
      return order === 'desc' ? bVal.localeCompare(aVal) : aVal.localeCompare(bVal);
    });
  }

  res.json({ attendees });
});

// POST /admin/events/:id/attendees
router.post('/events/:id/attendees', requireAuth, async (req: Request, res: Response): Promise<void> => {
  if (!guardAdmin(req, res)) return;

  const eventId = req.params.id as string;
  const { email, ticket_price, payment_mode } = req.body;

  if (!email || ticket_price === undefined || !payment_mode) {
    res.status(400).json({ error: 'email, ticket_price, and payment_mode are required' });
    return;
  }

  const validModes = ['razorpay', 'cash_div', 'cash_ted'];
  if (!validModes.includes(payment_mode)) {
    res.status(400).json({ error: 'Invalid payment_mode' });
    return;
  }

  const [user] = await db.select().from(users).where(eq(users.email, email));
  if (!user) {
    res.status(404).json({ error: 'User not found' });
    return;
  }

  const [existing] = await db
    .select()
    .from(eventAllowlist)
    .where(and(eq(eventAllowlist.eventId, eventId), eq(eventAllowlist.userId, user.id)));

  if (existing) {
    res.status(409).json({ error: 'User already on allowlist for this event' });
    return;
  }

  await db.insert(eventAllowlist).values({
    eventId,
    userId: user.id,
    ticketPrice: Number(ticket_price),
    paymentMode: payment_mode,
    bookingStatus: 'invited',
  });

  res.status(201).json({ ok: true });
});

// GET /admin/events/:id/attendees/export
router.get('/events/:id/attendees/export', requireAuth, async (req: Request, res: Response): Promise<void> => {
  if (!guardAdmin(req, res)) return;

  const eventId = req.params.id as string;

  const rows = await db
    .select({
      name: users.name,
      email: users.email,
      phone_number: users.phoneNumber,
      payment_mode: eventAllowlist.paymentMode,
      booking_status: tickets.bookingStatus,
      entry_status: tickets.entryStatus,
      unit_price: tickets.unitPrice,
      package_purchase_id: tickets.packagePurchaseId,
      attendee_name: tickets.attendeeName,
      is_package_purchaser: tickets.isPackagePurchaser,
      package_id: tickets.packageId,
      type_id: tickets.typeId,
    })
    .from(eventAllowlist)
    .innerJoin(users, eq(eventAllowlist.userId, users.id))
    .innerJoin(
      tickets,
      and(eq(tickets.eventId, eventAllowlist.eventId), eq(tickets.userId, eventAllowlist.userId))
    )
    .where(and(eq(eventAllowlist.eventId, eventId), eq(tickets.bookingStatus, 'confirmed')));

  const header = 'Name,Email,Phone,Payment Mode,Booking Status,Entry Status,Unit Price,Package Purchase ID,Attendee Name,Is Purchaser';
  const lines = rows.map((r) =>
    [
      r.name ?? '', r.email, r.phone_number ?? '', r.payment_mode,
      r.booking_status, r.entry_status ?? 'not_entered',
      r.unit_price != null ? (r.unit_price / 100).toFixed(2) : '',
      r.package_purchase_id ?? '',
      r.attendee_name ?? '',
      r.is_package_purchaser ? 'Yes' : 'No',
    ]
      .map((v) => `"${String(v).replace(/"/g, '""')}"`)
      .join(',')
  );
  const csv = [header, ...lines].join('\n');

  res.setHeader('Content-Type', 'text/csv');
  res.setHeader('Content-Disposition', 'attachment; filename="attendees.csv"');
  res.send(csv);
});

// PATCH /admin/events/:id/attendees/:userId/payment-mode
router.patch('/events/:id/attendees/:userId/payment-mode', requireAuth, async (req: Request, res: Response): Promise<void> => {
  if (!guardAdmin(req, res)) return;

  const eventId = req.params.id as string;
  const userId = req.params.userId as string;
  const { payment_mode } = req.body;

  const validModes = ['razorpay', 'cash_div', 'cash_ted'];
  if (!payment_mode || !validModes.includes(payment_mode)) {
    res.status(400).json({ error: 'Invalid payment_mode' });
    return;
  }

  await db
    .update(eventAllowlist)
    .set({ paymentMode: payment_mode })
    .where(and(eq(eventAllowlist.eventId, eventId), eq(eventAllowlist.userId, userId)));

  res.json({ ok: true });
});

// PATCH /admin/events/:id/attendees/:userId/ticket-price
router.patch('/events/:id/attendees/:userId/ticket-price', requireAuth, async (req: Request, res: Response): Promise<void> => {
  if (!guardAdmin(req, res)) return;

  const eventId = req.params.id as string;
  const userId = req.params.userId as string;
  const { ticket_price } = req.body;

  if (ticket_price === undefined || typeof ticket_price !== 'number' || ticket_price < 0) {
    res.status(400).json({ error: 'ticket_price must be a non-negative number (in paise)' });
    return;
  }

  await db
    .update(eventAllowlist)
    .set({ ticketPrice: ticket_price })
    .where(and(eq(eventAllowlist.eventId, eventId), eq(eventAllowlist.userId, userId)));

  res.json({ ok: true });
});

// PATCH /admin/events/:id/close-ticketing
router.patch('/events/:id/close-ticketing', requireAuth, async (req: Request, res: Response): Promise<void> => {
  if (!guardAdmin(req, res)) return;

  const eventId = req.params.id as string;

  await db
    .update(events)
    .set({ isTicketingClosed: true })
    .where(eq(events.id, eventId));

  res.json({ ok: true });
});

// PATCH /admin/events/:id/toggle-waitlisting
router.patch('/events/:id/toggle-waitlisting', requireAuth, async (req: Request, res: Response): Promise<void> => {
  if (!guardAdmin(req, res)) return;

  const eventId = req.params.id as string;
  const { waitlisting_enabled } = req.body;

  if (typeof waitlisting_enabled !== 'boolean') {
    res.status(400).json({ error: 'waitlisting_enabled must be a boolean' });
    return;
  }

  await db.update(events).set({ waitlistingEnabled: waitlisting_enabled }).where(eq(events.id, eventId));
  res.json({ ok: true });
});

// GET /admin/events/:id/waitlist
router.get('/events/:id/waitlist', requireAuth, async (req: Request, res: Response): Promise<void> => {
  if (!guardAdmin(req, res)) return;

  const eventId = req.params.id as string;

  const entries = await db
    .select({
      id: waitlist.id,
      name: waitlist.name,
      email: waitlist.email,
      ig_handle: waitlist.igHandle,
      added_to_event: waitlist.addedToEvent,
      created_at: waitlist.createdAt,
    })
    .from(waitlist)
    .where(eq(waitlist.eventId, eventId));

  res.json({ waitlist: entries });
});

// POST /admin/waitlist/:id/promote
router.post('/waitlist/:id/promote', requireAuth, async (req: Request, res: Response): Promise<void> => {
  if (!guardAdmin(req, res)) return;

  const entryId = req.params.id as string;
  const { event_id, ticket_price, payment_mode } = req.body;

  if (!event_id || ticket_price === undefined || !payment_mode) {
    res.status(400).json({ error: 'event_id, ticket_price, and payment_mode are required' });
    return;
  }

  const [entry] = await db.select().from(waitlist).where(eq(waitlist.id, entryId));
  if (!entry) {
    res.status(404).json({ error: 'Waitlist entry not found' });
    return;
  }

  if (!entry.email) {
    res.status(422).json({ error: 'Waitlist entry has no email — cannot link to a user account' });
    return;
  }

  const [user] = await db.select().from(users).where(eq(users.email, entry.email));
  if (!user) {
    res.status(404).json({ error: 'No user found with this email' });
    return;
  }

  const [existing] = await db
    .select()
    .from(eventAllowlist)
    .where(and(eq(eventAllowlist.eventId, event_id), eq(eventAllowlist.userId, user.id)));

  if (existing) {
    res.status(409).json({ error: 'User already on allowlist for this event' });
    return;
  }

  await Promise.all([
    db.insert(eventAllowlist).values({
      eventId: event_id,
      userId: user.id,
      ticketPrice: Number(ticket_price),
      paymentMode: payment_mode,
      bookingStatus: 'invited',
    }),
    db.update(waitlist).set({ addedToEvent: true }).where(eq(waitlist.id, entryId)),
  ]);

  res.json({ ok: true });
});

// POST /admin/tickets/:id/force-confirm
// Manually runs the full confirm flow (QR + email) for a stuck pending ticket
router.post('/tickets/:id/force-confirm', requireAuth, async (req: Request, res: Response): Promise<void> => {
  if (!guardAdmin(req, res)) return;

  const ticketId = req.params.id as string;
  const { razorpay_payment_id } = req.body;

  const [ticket] = await db.select().from(tickets).where(eq(tickets.id, ticketId));
  if (!ticket) {
    res.status(404).json({ error: 'Ticket not found' });
    return;
  }

  if (ticket.bookingStatus === 'confirmed') {
    res.status(200).json({ ok: true, message: 'Already confirmed', ticket_id: ticket.id });
    return;
  }

  const qrCodeToken = jwt.sign(
    { ticket_id: ticket.id, event_id: ticket.eventId, user_id: ticket.userId, issued_at: Date.now() },
    process.env.QR_HMAC_SECRET!,
    { expiresIn: '30d' }
  );

  await db
    .update(tickets)
    .set({
      bookingStatus: 'confirmed',
      qrCodeToken,
      ...(razorpay_payment_id ? { razorpayPaymentId: razorpay_payment_id } : {}),
    })
    .where(eq(tickets.id, ticket.id));

  await db
    .update(eventAllowlist)
    .set({ bookingStatus: 'Booked' })
    .where(and(eq(eventAllowlist.eventId, ticket.eventId), eq(eventAllowlist.userId, ticket.userId)));

  const [[user], [event], qrBuffer] = await Promise.all([
    db.select().from(users).where(eq(users.id, ticket.userId)),
    db.select().from(events).where(eq(events.id, ticket.eventId)),
    QRCode.toBuffer(qrCodeToken, { width: 300, margin: 2 }),
  ]);

  if (user && event) {
    await sendTicketConfirmation(user.email, user.name, qrBuffer, event.title, event.eventDate);
    if (user.phoneNumber) {
      sendWhatsAppTicketConfirmation(user.phoneNumber).catch(console.error);
    }
  }

  res.status(200).json({ ok: true, ticket_id: ticket.id });
});

export default router;
