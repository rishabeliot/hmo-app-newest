/**
 * Bookings in the customer ticketing model: one `tickets` row per person. Everything
 * bought in one Razorpay order is one booking (all rows share razorpay_order_id); a group
 * pass's rows also share package_purchase_id. The booking has ONE QR code, stored on the
 * purchaser's row (tickets.qr_code_token is UNIQUE); each scan admits one person.
 */
import crypto from 'crypto';
import QRCode from 'qrcode';
import { and, asc, desc, eq, sql } from 'drizzle-orm';
import { db } from '../../../lib/db';
import { eventAllowlist, events, tickets, users } from '../../../lib/db/schema';
import { signQrToken } from './qrToken';
import { sendTicketConfirmation } from './mailer';
import { sendWhatsAppTicketConfirmation } from './whatsapp';

type TicketRow = typeof tickets.$inferSelect;

/** All rows of the booking a ticket belongs to (itself only when it has no order id). */
export async function bookingTickets(ticket: Pick<TicketRow, 'id' | 'razorpayOrderId'>): Promise<TicketRow[]> {
  if (!ticket.razorpayOrderId) {
    return db.select().from(tickets).where(eq(tickets.id, ticket.id));
  }
  return db
    .select()
    .from(tickets)
    .where(eq(tickets.razorpayOrderId, ticket.razorpayOrderId))
    .orderBy(desc(tickets.isPackagePurchaser), asc(tickets.createdAt), asc(tickets.id));
}

/** The row that carries the booking's QR code: the purchaser's, else the first row. */
export function primaryOf(rows: TicketRow[]): TicketRow | undefined {
  return rows.find((t) => t.isPackagePurchaser) ?? rows[0];
}

/**
 * Confirms every pending ticket of a paid Razorpay order. Safe to call from both
 * /tickets/confirm and the webhook, in any order or at the same time: the UPDATE only
 * matches pending rows, so exactly one caller confirms and sends the emails.
 * Returns the primary ticket, or null if the order has no tickets.
 */
export async function confirmPaidOrder(
  razorpayOrderId: string,
  /** null when an admin force-confirms without a payment id. */
  razorpayPaymentId: string | null,
  opts: { notify?: boolean } = {}
): Promise<{ primary: TicketRow; confirmedNow: boolean } | null> {
  const result = await db.transaction(async (tx) => {
    const confirmed = await tx
      .update(tickets)
      .set({ bookingStatus: 'confirmed', ...(razorpayPaymentId ? { razorpayPaymentId } : {}) })
      .where(and(eq(tickets.razorpayOrderId, razorpayOrderId), eq(tickets.bookingStatus, 'pending')))
      .returning();

    if (confirmed.length === 0) {
      const existing = await tx
        .select()
        .from(tickets)
        .where(eq(tickets.razorpayOrderId, razorpayOrderId))
        .orderBy(desc(tickets.isPackagePurchaser), asc(tickets.createdAt), asc(tickets.id));
      const primary = primaryOf(existing);
      return primary ? { primary, confirmedNow: false } : null;
    }

    const primary = primaryOf(
      [...confirmed].sort((a, b) => Number(b.isPackagePurchaser) - Number(a.isPackagePurchaser) || +a.createdAt - +b.createdAt)
    )!;
    const [event] = await tx.select().from(events).where(eq(events.id, primary.eventId));
    const qrCodeToken = signQrToken(primary, event);
    const [withQr] = await tx.update(tickets).set({ qrCodeToken }).where(eq(tickets.id, primary.id)).returning();

    await tx
      .update(eventAllowlist)
      .set({ bookingStatus: 'Booked' })
      .where(and(eq(eventAllowlist.eventId, primary.eventId), eq(eventAllowlist.userId, primary.userId)));

    return { primary: withQr, confirmedNow: true };
  });

  if (result?.confirmedNow && opts.notify !== false) await sendBookingConfirmation(result.primary);
  return result;
}

/** Email (with QR) and WhatsApp to the purchaser. Failures are logged, never thrown. */
export async function sendBookingConfirmation(primary: TicketRow): Promise<void> {
  if (!primary.qrCodeToken) return;
  try {
    const [[user], [event], qrBuffer] = await Promise.all([
      db.select().from(users).where(eq(users.id, primary.userId)),
      db.select().from(events).where(eq(events.id, primary.eventId)),
      QRCode.toBuffer(primary.qrCodeToken, { width: 300, margin: 2 }),
    ]);
    if (!user || !event) return;
    sendTicketConfirmation(user.email, user.name, qrBuffer, event.title, event.eventDate, event.mapsUrl).catch(console.error);
    if (user.phoneNumber) sendWhatsAppTicketConfirmation(user.phoneNumber).catch(console.error);
  } catch (err) {
    console.error('[booking] confirmation message failed', err);
  }
}

/** QR token of the booking a ticket belongs to (for a non-purchaser row in a group). */
export async function bookingQrToken(ticket: TicketRow): Promise<string | null> {
  if (ticket.qrCodeToken) return ticket.qrCodeToken;
  if (!ticket.razorpayOrderId) return null;
  const [row] = await db
    .select({ token: tickets.qrCodeToken })
    .from(tickets)
    .where(and(eq(tickets.razorpayOrderId, ticket.razorpayOrderId), sql`${tickets.qrCodeToken} IS NOT NULL`))
    .limit(1);
  return row?.token ?? null;
}

/**
 * Confirms a booking that has no Razorpay order (a single legacy/manual ticket): signs its
 * QR code and marks it confirmed. Returns null if it was already confirmed.
 */
export async function confirmStandaloneTicket(ticketId: string, razorpayPaymentId: string | null): Promise<TicketRow | null> {
  const row = await db.transaction(async (tx) => {
    const [ticket] = await tx.select().from(tickets).where(eq(tickets.id, ticketId)).for('update');
    if (!ticket || ticket.bookingStatus === 'confirmed') return null;
    const [event] = await tx.select().from(events).where(eq(events.id, ticket.eventId));
    const qrCodeToken = signQrToken(ticket, event);
    const [updated] = await tx
      .update(tickets)
      .set({ bookingStatus: 'confirmed', qrCodeToken, ...(razorpayPaymentId ? { razorpayPaymentId } : {}) })
      .where(eq(tickets.id, ticket.id))
      .returning();
    await tx
      .update(eventAllowlist)
      .set({ bookingStatus: 'Booked' })
      .where(and(eq(eventAllowlist.eventId, ticket.eventId), eq(eventAllowlist.userId, ticket.userId)));
    return updated;
  });
  if (row) await sendBookingConfirmation(row);
  return row;
}


// ─── Booking references ──────────────────────────────────────────────────────

/** "HMO-37BF3C29": the first 8 characters of the booking's primary ticket id, upper-cased. */
export const bookingRef = (primaryTicketId: string) => `HMO-${primaryTicketId.slice(0, 8).toUpperCase()}`;

/**
 * A new id for a booking's primary ticket whose reference no other booking uses.
 * The unique index tickets_booking_ref_uq guarantees it in the database; checking first
 * means a real purchase is never rejected by that index.
 */
export async function newPrimaryTicketId(exec: Pick<typeof db, 'select'>): Promise<string> {
  for (let i = 0; i < 20; i++) {
    const id = crypto.randomUUID();
    const [taken] = await exec
      .select({ id: tickets.id })
      .from(tickets)
      .where(and(eq(tickets.isPackagePurchaser, true), sql`upper(left(${tickets.id}::text, 8)) = ${id.slice(0, 8).toUpperCase()}`))
      .limit(1);
    if (!taken) return id;
  }
  throw new Error('Could not allocate a unique booking reference');
}

// ─── Creating bookings ───────────────────────────────────────────────────────

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type ResolvedPrice = Awaited<ReturnType<typeof import('./pricing').resolvePrice>>;
type AttendeeInput = { name?: string; email?: string; phone_number?: string };

/**
 * Inserts the pending ticket rows of one booking: for each item and each pass, one row for
 * the purchaser plus one per extra person on a group pass (sharing package_purchase_id).
 * Used by checkout (create-order) and by admin manual bookings, so both build bookings the
 * same way. Optional attendee details link group members to their own user accounts.
 */
export async function insertBookingRows(
  tx: Tx,
  opts: {
    eventId: string;
    userId: string;
    purchaserName: string;
    /** Groups the booking: a Razorpay order id, or `manual_<uuid>` for admin bookings. */
    razorpayOrderId: string;
    items: Array<{ resolved: ResolvedPrice; quantity: number; attendees?: AttendeeInput[]; unitPriceOverride?: number }>;
    fallbackAttendees?: AttendeeInput[];
  }
): Promise<{ items: Array<{ package_purchase_id: string | null; ticket_count: number }>; totalTickets: number }> {
  const { eventId, userId, purchaserName, razorpayOrderId } = opts;
  const responseItems: Array<{ package_purchase_id: string | null; ticket_count: number }> = [];
  let totalTickets = 0;
  let isFirstItem = true;

  for (const { resolved, quantity, attendees: itemAttendees, unitPriceOverride } of opts.items) {
    const unitPrice = unitPriceOverride ?? resolved.unitPrice;
    for (let q = 0; q < quantity; q++) {
      const isPackage = resolved.attendeeCount > 1;
      const packagePurchaseId = isPackage ? crypto.randomUUID() : null;

      // The purchaser's row (only the first row of the whole booking is the primary purchaser;
      // its id gives the booking reference, so it must not clash with another booking's)
      await tx.insert(tickets).values({
        ...(isFirstItem ? { id: await newPrimaryTicketId(tx) } : {}),
        eventId,
        userId,
        bookingStatus: 'pending',
        razorpayOrderId,
        packageId: resolved.packageId,
        typeId: resolved.typeId,
        stageId: resolved.stageId,
        unitPrice,
        packagePurchaseId,
        isPackagePurchaser: isFirstItem,
      });

      // The other people on a group pass
      if (isPackage) {
        const attendeeList = itemAttendees ?? opts.fallbackAttendees ?? [];
        for (let i = 1; i < resolved.attendeeCount; i++) {
          const attendee = attendeeList[q * (resolved.attendeeCount - 1) + (i - 1)];
          let attendeeUserId = userId;
          let attendeeName = `${purchaserName} +${totalTickets + i}`;
          let attendeePhone: string | null = null;

          if (attendee?.email) {
            const email = attendee.email.trim().toLowerCase();
            let [existingUser] = await tx.select().from(users).where(eq(users.email, email));
            if (!existingUser) {
              [existingUser] = await tx
                .insert(users)
                .values({ email, name: attendee.name ?? attendeeName, phoneNumber: attendee.phone_number ?? null })
                .returning();
            }
            attendeeUserId = existingUser.id;
            attendeeName = attendee.name ?? existingUser.name ?? attendeeName;
            attendeePhone = attendee.phone_number ?? existingUser.phoneNumber ?? null;
          } else if (attendee?.name) {
            attendeeName = attendee.name;
          }

          await tx.insert(tickets).values({
            eventId,
            userId: attendeeUserId,
            bookingStatus: 'pending',
            razorpayOrderId,
            packageId: resolved.packageId,
            typeId: resolved.typeId,
            stageId: resolved.stageId,
            unitPrice,
            packagePurchaseId,
            isPackagePurchaser: false,
            attendeeName,
            attendeePhone,
          });
        }
      }

      responseItems.push({ package_purchase_id: packagePurchaseId, ticket_count: resolved.attendeeCount });
      totalTickets += resolved.attendeeCount;
      isFirstItem = false;
    }
  }
  return { items: responseItems, totalTickets };
}
