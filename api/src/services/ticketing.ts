/**
 * Ticket availability against the database: sold counts and the lazy "auto-open next
 * phase" step. The state computation itself is pure and lives in lib/ticketing.ts
 * (shared with the admin demo mode).
 *
 * Sold = confirmed orders + pending online orders whose payment hold has not expired.
 */
import { and, asc, eq, gt, isNull, or, sql } from 'drizzle-orm';
import { db } from '../../../lib/db';
import { events, orderItems, orders, ticketOptions, ticketPhases } from '../../../lib/db/schema';
import { computeTicketing, type SoldCounts, type TicketingView } from '../../../lib/ticketing';
import { audit } from './audit';

export {
  computeTicketing,
  feeConfig,
  isEventOver,
  PAYMENT_HOLD_MINUTES,
  type EventSaleState,
  type OptionState,
  type OptionView,
  type PhaseState,
  type PhaseView,
  type TicketingView,
} from '../../../lib/ticketing';

type Exec = Pick<typeof db, 'select' | 'update' | 'insert'>;

/** Order lines that count against inventory. */
export function soldFilter(now = new Date()) {
  return or(eq(orders.status, 'confirmed'), and(eq(orders.status, 'pending'), gt(orders.holdExpiresAt, now)));
}

export async function soldByOption(exec: Exec, eventId: string, now = new Date()): Promise<SoldCounts> {
  const rows = await exec
    .select({
      optionId: orderItems.ticketOptionId,
      passes: sql<number>`COALESCE(SUM(${orderItems.passes}), 0)`.mapWith(Number),
      people: sql<number>`COALESCE(SUM(${orderItems.passes} * ${orderItems.peoplePerPass}), 0)`.mapWith(Number),
    })
    .from(orderItems)
    .innerJoin(orders, eq(orders.id, orderItems.orderId))
    .where(and(eq(orders.eventId, eventId), soldFilter(now)))
    .groupBy(orderItems.ticketOptionId);
  const byOption = new Map<string, { passes: number; people: number }>();
  let people = 0;
  for (const r of rows) {
    people += r.people;
    if (r.optionId) byOption.set(r.optionId, { passes: r.passes, people: r.people });
  }
  return { byOption, people };
}

export async function loadTicketing(exec: Exec, eventId: string, now = new Date()): Promise<TicketingView | null> {
  const [event] = await exec.select().from(events).where(eq(events.id, eventId));
  if (!event) return null;
  const phases = await exec
    .select()
    .from(ticketPhases)
    .where(eq(ticketPhases.eventId, eventId))
    .orderBy(asc(ticketPhases.sortOrder), asc(ticketPhases.createdAt));
  const options = await exec
    .select()
    .from(ticketOptions)
    .where(eq(ticketOptions.eventId, eventId))
    .orderBy(asc(ticketOptions.sortOrder), asc(ticketOptions.createdAt));
  return computeTicketing(event, phases, options, await soldByOption(exec, eventId, now), now);
}

/**
 * "Auto-open next phase": when a phase with auto_open_next sells out or ends, open the
 * next phase (by sort order) once. auto_advanced_at makes it fire only once, so it never
 * re-opens a phase an admin later closes. Runs lazily on reads and bookings.
 */
export async function advancePhases(eventId: string, now = new Date()): Promise<boolean> {
  const view = await loadTicketing(db, eventId, now);
  if (!view) return false;
  let changed = false;
  for (let i = 0; i < view.phases.length; i++) {
    const p = view.phases[i];
    if (!p.autoOpenNext || p.autoAdvancedAt || !['sold_out', 'ended'].includes(p.state)) continue;
    const next = view.phases[i + 1];
    await db.transaction(async (tx) => {
      const fired = await tx
        .update(ticketPhases)
        .set({ autoAdvancedAt: now })
        .where(and(eq(ticketPhases.id, p.id), isNull(ticketPhases.autoAdvancedAt)))
        .returning({ id: ticketPhases.id });
      if (fired.length === 0) return; // another request got there first
      if (next && next.status === 'closed') {
        await tx.update(ticketPhases).set({ status: 'open' }).where(eq(ticketPhases.id, next.id));
      }
      await audit(tx, {
        actorUserId: null,
        action: 'phase.auto_opened',
        eventId,
        targetType: 'ticket_phase',
        targetId: next?.id ?? p.id,
        details: { trigger_phase_id: p.id, reason: p.state, opened: next && next.status === 'closed' ? next.id : null },
      });
      changed = true;
    });
  }
  return changed;
}
