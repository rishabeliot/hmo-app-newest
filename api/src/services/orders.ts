/**
 * Orders: manual/complimentary bookings, and the bridge that keeps the new order tables
 * in step with the old (allowlist) checkout until the new customer flow ships.
 */
import crypto from 'crypto';
import QRCode from 'qrcode';
import { and, asc, eq } from 'drizzle-orm';
import { db } from '../../../lib/db';
import {
  eventAllowlist,
  events,
  orderItems,
  orders,
  ticketOptions,
  ticketPhases,
  tickets,
  users,
} from '../../../lib/db/schema';
import { orderTotals, NO_FEES } from '../../../lib/pricing';
import { HttpError } from '../lib/http';
import { feeConfig, loadTicketing } from './ticketing';
import { signQrToken } from './qrToken';
import { audit } from './audit';
import { sendTicketConfirmation } from './mailer';

export const MANUAL_PAYMENT_MODES = ['cash', 'upi', 'complimentary'] as const;
export type ManualPaymentMode = (typeof MANUAL_PAYMENT_MODES)[number];

export type ManualBookingInput = {
  eventId: string;
  actorUserId: string;
  email: string;
  name?: string | null;
  paymentMode: ManualPaymentMode;
  lines: { optionId: string; passes: number }[];
  note?: string | null;
  sendEmail: boolean;
};

/**
 * Creates a confirmed manual booking. Inventory is checked under a lock on the event row,
 * so concurrent bookings can never oversell capacity, phase caps or option quantities.
 * Manual bookings may use closed or hidden options (e.g. a hidden "Comp" option) but
 * never exceed what is available. Complimentary bookings are free (no fees).
 */
export async function createManualBooking(input: ManualBookingInput) {
  const result = await db.transaction(async (tx) => {
    const [event] = await tx.select().from(events).where(eq(events.id, input.eventId)).for('update');
    if (!event) throw new HttpError(404, 'not_found', 'Event not found');

    const view = (await loadTicketing(tx, input.eventId))!;
    const optionById = new Map(view.phases.flatMap((p) => p.options.map((o) => [o.id, { o, p }] as const)));

    // Merge duplicate lines and validate.
    const merged = new Map<string, number>();
    for (const l of input.lines) merged.set(l.optionId, (merged.get(l.optionId) ?? 0) + l.passes);
    let peopleNeeded = 0;
    const phaseNeeded = new Map<string, number>();
    for (const [optionId, passes] of merged) {
      const found = optionById.get(optionId);
      if (!found) throw new HttpError(400, 'bad_request', 'A ticket option does not belong to this event');
      const { o, p } = found;
      const optionLeft = o.quantity == null ? Infinity : o.quantity - o.sold;
      if (passes > optionLeft) {
        throw new HttpError(409, 'insufficient_inventory', `Only ${Math.max(0, optionLeft)} "${o.name}" passes left`);
      }
      phaseNeeded.set(p.id, (phaseNeeded.get(p.id) ?? 0) + passes);
      if (p.passCap != null && p.sold + phaseNeeded.get(p.id)! > p.passCap) {
        throw new HttpError(409, 'insufficient_inventory', `Phase "${p.name}" has only ${Math.max(0, p.passCap - p.sold)} passes left`);
      }
      peopleNeeded += passes * o.peoplePerPass;
    }
    if (view.capacityRemaining != null && peopleNeeded > view.capacityRemaining) {
      throw new HttpError(409, 'insufficient_inventory', `Only ${view.capacityRemaining} places left at this event`);
    }

    // Customer account (created if new; no customer side effects such as allowlisting).
    await tx.insert(users).values({ email: input.email, name: input.name || null }).onConflictDoNothing();
    const [user] = await tx.select().from(users).where(eq(users.email, input.email));

    const comp = input.paymentMode === 'complimentary';
    const cfg = comp ? NO_FEES : feeConfig(event);
    const lineList = [...merged].map(([optionId, passes]) => ({ ...optionById.get(optionId)!, passes }));
    const totals = orderTotals(
      lineList.map((l) => ({ unitPricePaise: comp ? 0 : l.o.pricePaise, passes: l.passes })),
      cfg
    );

    const now = new Date();
    const [order] = await tx
      .insert(orders)
      .values({
        eventId: event.id,
        userId: user.id,
        status: 'confirmed',
        source: 'manual',
        paymentMode: input.paymentMode,
        subtotalPaise: totals.subtotal,
        feePaise: totals.fee,
        gstPaise: totals.gst,
        totalPaise: totals.total,
        pricingSnapshot: { ...cfg, orderFee: totals.orderFee },
        createdBy: input.actorUserId,
        note: input.note || null,
        confirmedAt: now,
      })
      .returning();

    const issued: { ticketId: string; token: string; optionName: string; people: number }[] = [];
    for (let i = 0; i < lineList.length; i++) {
      const { o, p, passes } = lineList[i];
      const price = totals.lines[i];
      const [item] = await tx
        .insert(orderItems)
        .values({
          orderId: order.id,
          ticketOptionId: o.id,
          phaseId: p.id,
          optionName: o.name,
          passes,
          peoplePerPass: o.peoplePerPass,
          unitPricePaise: price.price,
          unitFeePaise: price.fee,
          unitGstPaise: price.gst,
          entryFrom: o.entryFrom,
          entryUntil: o.entryUntil,
        })
        .returning();
      const ticketId = crypto.randomUUID();
      const token = signQrToken({ id: ticketId, eventId: event.id, userId: user.id }, event);
      await tx.insert(tickets).values({
        id: ticketId,
        eventId: event.id,
        userId: user.id,
        bookingStatus: 'confirmed',
        qrCodeToken: token,
        quantity: passes * o.peoplePerPass,
        orderId: order.id,
        orderItemId: item.id,
        ticketOptionId: o.id,
        entryFrom: o.entryFrom,
        entryUntil: o.entryUntil,
      });
      issued.push({ ticketId, token, optionName: o.name, people: passes * o.peoplePerPass });
    }

    // Bridge for the old customer app (stage A): mark the person as booked there too.
    await tx
      .insert(eventAllowlist)
      .values({
        eventId: event.id,
        userId: user.id,
        ticketPrice: totals.total,
        paymentMode: input.paymentMode === 'cash' ? 'cash_div' : input.paymentMode,
        bookingStatus: 'Booked',
      })
      .onConflictDoUpdate({
        target: [eventAllowlist.eventId, eventAllowlist.userId],
        set: { bookingStatus: 'Booked' },
      });

    await audit(tx, {
      actorUserId: input.actorUserId,
      action: 'booking.manual_create',
      eventId: event.id,
      targetType: 'order',
      targetId: order.id,
      details: {
        user_id: user.id,
        payment_mode: input.paymentMode,
        total_paise: totals.total,
        lines: lineList.map((l) => ({ option_id: l.o.id, option: l.o.name, passes: l.passes, people_per_pass: l.o.peoplePerPass })),
      },
    });

    return { order, user, event, issued };
  });

  if (input.sendEmail) {
    for (const t of result.issued) {
      QRCode.toBuffer(t.token, { width: 300, margin: 2 })
        .then((qr) =>
          sendTicketConfirmation(result.user.email, result.user.name, qr, result.event.title, result.event.eventDate, result.event.mapsUrl)
        )
        .catch((e) => console.error('[manual booking] email failed', e instanceof Error ? e.message : e));
    }
  }
  return { orderId: result.order.id, tickets: result.issued.map(({ ticketId, optionName, people }) => ({ ticketId, optionName, people })) };
}

/**
 * Stage-A bridge: the old checkout (create-order → confirm / webhook / dev-confirm,
 * force-confirm) still writes only `tickets`. After a ticket changes state, mirror it into
 * orders/order_items so Bookings, stats and inventory stay complete. Idempotent; reuses
 * the ticket id for the order and order line, like migration 0002.
 */
export async function syncLegacyOrder(ticketId: string): Promise<void> {
  const [t] = await db.select().from(tickets).where(eq(tickets.id, ticketId));
  if (!t) return;
  const status = t.bookingStatus === 'confirmed' ? 'confirmed' : t.bookingStatus === 'cancelled' ? 'cancelled' : 'expired';

  if (t.orderId) {
    await db
      .update(orders)
      .set({
        status,
        razorpayPaymentId: t.razorpayPaymentId,
        ...(status === 'confirmed' ? { confirmedAt: new Date() } : {}),
      })
      .where(and(eq(orders.id, t.orderId), eq(orders.source, 'online')));
    return;
  }

  const [event] = await db.select().from(events).where(eq(events.id, t.eventId));
  const [allow] = await db
    .select()
    .from(eventAllowlist)
    .where(and(eq(eventAllowlist.eventId, t.eventId), eq(eventAllowlist.userId, t.userId)));
  const [option] = await db
    .select({ id: ticketOptions.id, phaseId: ticketOptions.phaseId, name: ticketOptions.name })
    .from(ticketOptions)
    .innerJoin(ticketPhases, eq(ticketPhases.id, ticketOptions.phaseId))
    .where(eq(ticketOptions.eventId, t.eventId))
    .orderBy(asc(ticketPhases.sortOrder), asc(ticketOptions.sortOrder))
    .limit(1);
  const price = allow?.ticketPrice ?? event.defaultTicketPrice;
  const mode = allow?.paymentMode ?? 'razorpay';

  await db.transaction(async (tx) => {
    await tx
      .insert(orders)
      .values({
        id: t.id,
        eventId: t.eventId,
        userId: t.userId,
        status,
        source: mode === 'razorpay' ? 'online' : 'manual',
        paymentMode: mode.startsWith('cash') ? 'cash' : mode,
        razorpayOrderId: t.razorpayOrderId,
        razorpayPaymentId: t.razorpayPaymentId,
        subtotalPaise: price,
        totalPaise: price,
        pricingSnapshot: { legacy: true, legacy_payment_mode: mode },
        confirmedAt: status === 'confirmed' ? new Date() : null,
      })
      .onConflictDoNothing();
    await tx
      .insert(orderItems)
      .values({
        id: t.id,
        orderId: t.id,
        ticketOptionId: option?.id ?? null,
        phaseId: option?.phaseId ?? null,
        optionName: option?.name ?? 'Standard',
        passes: 1,
        peoplePerPass: t.quantity,
        unitPricePaise: price,
      })
      .onConflictDoNothing();
    await tx
      .update(tickets)
      .set({ orderId: t.id, orderItemId: t.id, ticketOptionId: option?.id ?? null })
      .where(eq(tickets.id, t.id));
  });
}

/** Never let the bridge break a customer's confirmation. */
export function syncLegacyOrderSafe(ticketId: string): void {
  syncLegacyOrder(ticketId).catch((e) => console.error('[legacy order sync]', e instanceof Error ? e.message : e));
}
