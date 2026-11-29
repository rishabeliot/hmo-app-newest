/**
 * Ticketing configuration: phases and ticket options.
 *
 *   GET    /admin/events/:id/ticketing        events.read_assigned  (live sold/remaining/state + prices)
 *   POST   /admin/events/:id/phases           tickets.manage
 *   PATCH  /admin/phases/:phaseId             tickets.manage
 *   DELETE /admin/phases/:phaseId             tickets.manage  (only if nothing was ever sold in it)
 *   POST   /admin/phases/:phaseId/options     tickets.manage
 *   PATCH  /admin/options/:optionId           tickets.manage
 *   DELETE /admin/options/:optionId           tickets.manage  (only if never sold)
 *
 * Rules: a phase/option with sales can't be deleted (close or hide it instead); option
 * quantity and phase cap can't go below what's sold. Every change is audited.
 */
import { Router, type Request } from 'express';
import { and, eq, sql } from 'drizzle-orm';
import { db } from '../../../lib/db';
import { events, orderItems, ticketOptions, ticketPhases } from '../../../lib/db/schema';
import { requirePermission } from '../middleware/auth';
import { ah, badRequest, HttpError, isUuid, notFound } from '../lib/http';
import { audit } from '../services/audit';
import { optBool, optDate, optEnum, optInt, optString } from '../services/eventInput';
import { advancePhases, feeConfig, loadTicketing, soldByOption } from '../services/ticketing';

const router = Router();
const byEventParam = { param: 'id' } as const;

async function phaseEvent(req: Request): Promise<string | null> {
  if (!isUuid(req.params.phaseId)) return null;
  const [p] = await db.select({ eventId: ticketPhases.eventId }).from(ticketPhases).where(eq(ticketPhases.id, req.params.phaseId));
  return p?.eventId ?? null;
}

async function optionEvent(req: Request): Promise<string | null> {
  if (!isUuid(req.params.optionId)) return null;
  const [o] = await db.select({ eventId: ticketOptions.eventId }).from(ticketOptions).where(eq(ticketOptions.id, req.params.optionId));
  return o?.eventId ?? null;
}

function diff(before: Record<string, unknown>, after: Record<string, unknown>, keys: string[]) {
  const out: Record<string, { from: unknown; to: unknown }> = {};
  for (const k of keys) if (JSON.stringify(before[k]) !== JSON.stringify(after[k])) out[k] = { from: before[k], to: after[k] };
  return out;
}

// GET /admin/events/:id/ticketing
router.get(
  '/events/:id/ticketing',
  requirePermission('events.read_assigned', byEventParam),
  ah(async (req, res) => {
    await advancePhases(req.eventId!);
    const view = await loadTicketing(db, req.eventId!);
    if (!view) notFound('Event not found');
    const e = view.event;
    res.json({
      state: view.state,
      peopleSold: view.peopleSold,
      capacity: e.capacity,
      capacityRemaining: view.capacityRemaining,
      fewLeft: view.fewLeft,
      startingPrice: view.startingPrice,
      sales: {
        salesOpenAt: e.salesOpenAt,
        salesCloseAt: e.salesCloseAt,
        isTicketingClosed: e.isTicketingClosed,
        capacity: e.capacity,
        fewLeftThreshold: e.fewLeftThreshold,
      },
      fees: feeConfig(e),
      phases: view.phases,
    });
  })
);

// ─── Phases ──────────────────────────────────────────────────────────────────

function parsePhase(body: Record<string, unknown>, creating: boolean) {
  const out: Partial<typeof ticketPhases.$inferInsert> = {};
  if (body.name !== undefined || creating) {
    const n = optString(body.name, 'name', 100);
    if (!n) badRequest('Phase name is required');
    out.name = n;
  }
  const sort = optInt(body.sortOrder, 'sortOrder', -1000, 1000);
  if (sort !== undefined) out.sortOrder = sort ?? 0;
  const starts = optDate(body.startsAt, 'startsAt');
  if (starts !== undefined) out.startsAt = starts;
  const ends = optDate(body.endsAt, 'endsAt');
  if (ends !== undefined) out.endsAt = ends;
  const status = optEnum(body.status, 'status', ['open', 'closed'] as const);
  if (status) out.status = status;
  const cap = optInt(body.passCap, 'passCap', 0, 1_000_000);
  if (cap !== undefined) out.passCap = cap;
  const auto = optBool(body.autoOpenNext, 'autoOpenNext');
  if (auto !== undefined) out.autoOpenNext = auto;
  return out;
}

const PHASE_KEYS = ['name', 'sortOrder', 'startsAt', 'endsAt', 'status', 'passCap', 'autoOpenNext'];

router.post(
  '/events/:id/phases',
  requirePermission('tickets.manage', byEventParam),
  ah(async (req, res) => {
    const input = parsePhase(req.body ?? {}, true);
    if (input.startsAt && input.endsAt && input.endsAt <= input.startsAt) badRequest('A phase must end after it starts');
    const phase = await db.transaction(async (tx) => {
      const [ev] = await tx.select({ id: events.id }).from(events).where(eq(events.id, req.eventId!));
      if (!ev) notFound('Event not found');
      if (input.sortOrder === undefined) {
        const [m] = await tx
          .select({ max: sql<number>`COALESCE(MAX(${ticketPhases.sortOrder}), -1)`.mapWith(Number) })
          .from(ticketPhases)
          .where(eq(ticketPhases.eventId, req.eventId!));
        input.sortOrder = m.max + 1;
      }
      const [created] = await tx.insert(ticketPhases).values({ ...input, eventId: req.eventId!, name: input.name! }).returning();
      await audit(tx, {
        actorUserId: req.staff!.userId,
        action: 'phase.create',
        eventId: req.eventId,
        targetType: 'ticket_phase',
        targetId: created.id,
        details: { name: created.name, status: created.status, pass_cap: created.passCap },
      });
      return created;
    });
    res.status(201).json({ phase });
  })
);

router.patch(
  '/phases/:phaseId',
  requirePermission('tickets.manage', phaseEvent),
  ah(async (req, res) => {
    const input = parsePhase(req.body ?? {}, false);
    if (Object.keys(input).length === 0) badRequest('No editable fields supplied');
    const phase = await db.transaction(async (tx) => {
      await tx.select({ id: events.id }).from(events).where(eq(events.id, req.eventId!)).for('update');
      const [before] = await tx.select().from(ticketPhases).where(eq(ticketPhases.id, req.params.phaseId as string));
      if (!before) notFound('Phase not found');
      const startsAt = input.startsAt !== undefined ? input.startsAt : before.startsAt;
      const endsAt = input.endsAt !== undefined ? input.endsAt : before.endsAt;
      if (startsAt && endsAt && endsAt <= startsAt) badRequest('A phase must end after it starts');
      if (input.passCap != null) {
        const view = (await loadTicketing(tx, req.eventId!))!;
        const sold = view.phases.find((p) => p.id === before.id)?.sold ?? 0;
        if (input.passCap < sold) throw new HttpError(409, 'below_sold', `This phase has already sold ${sold} passes`);
      }
      // Re-arm auto-open if the admin changes the trigger conditions.
      const rearm = input.autoOpenNext === true || input.endsAt !== undefined || input.passCap !== undefined;
      const [after] = await tx
        .update(ticketPhases)
        .set({ ...input, ...(rearm ? { autoAdvancedAt: null } : {}) })
        .where(eq(ticketPhases.id, before.id))
        .returning();
      const changes = diff(before, after, PHASE_KEYS);
      if (Object.keys(changes).length) {
        await audit(tx, {
          actorUserId: req.staff!.userId,
          action: 'phase.update',
          eventId: req.eventId,
          targetType: 'ticket_phase',
          targetId: before.id,
          details: { name: after.name, changes },
        });
      }
      return after;
    });
    res.json({ phase });
  })
);

async function hasSales(where: ReturnType<typeof eq>) {
  const [r] = await db.select({ n: sql<number>`COUNT(*)`.mapWith(Number) }).from(orderItems).where(where);
  return r.n > 0;
}

router.delete(
  '/phases/:phaseId',
  requirePermission('tickets.manage', phaseEvent),
  ah(async (req, res) => {
    const phaseId = req.params.phaseId as string;
    if (await hasSales(eq(orderItems.phaseId, phaseId))) {
      throw new HttpError(409, 'has_sales', 'This phase has bookings. Close it instead of deleting it.');
    }
    await db.transaction(async (tx) => {
      const [p] = await tx.select().from(ticketPhases).where(eq(ticketPhases.id, phaseId));
      if (!p) notFound('Phase not found');
      const opts = await tx.select({ id: ticketOptions.id }).from(ticketOptions).where(eq(ticketOptions.phaseId, phaseId));
      for (const o of opts) {
        const [r] = await tx.select({ n: sql<number>`COUNT(*)`.mapWith(Number) }).from(orderItems).where(eq(orderItems.ticketOptionId, o.id));
        if (r.n > 0) throw new HttpError(409, 'has_sales', 'An option in this phase has bookings. Close it instead of deleting it.');
      }
      await tx.delete(ticketOptions).where(eq(ticketOptions.phaseId, phaseId));
      await tx.delete(ticketPhases).where(eq(ticketPhases.id, phaseId));
      await audit(tx, {
        actorUserId: req.staff!.userId,
        action: 'phase.delete',
        eventId: req.eventId,
        targetType: 'ticket_phase',
        targetId: phaseId,
        details: { name: p.name, options_deleted: opts.length },
      });
    });
    res.json({ ok: true });
  })
);

// ─── Ticket options ──────────────────────────────────────────────────────────

function parseOption(body: Record<string, unknown>, creating: boolean) {
  const out: Partial<typeof ticketOptions.$inferInsert> = {};
  if (body.name !== undefined || creating) {
    const n = optString(body.name, 'name', 100);
    if (!n) badRequest('Ticket option name is required');
    out.name = n;
  }
  const desc = optString(body.description, 'description', 200);
  if (desc !== undefined) out.description = desc;
  const ppp = optInt(body.peoplePerPass, 'peoplePerPass', 1, 50);
  if (ppp === null) badRequest('People per pass is required');
  if (ppp !== undefined) out.peoplePerPass = ppp;
  else if (creating) out.peoplePerPass = 1;
  const price = optInt(body.pricePaise, 'price', 0, 100_000_000);
  if (price === null || (creating && price === undefined)) badRequest('Price is required');
  if (price !== undefined) out.pricePaise = price;
  const qty = optInt(body.quantity, 'quantity', 0, 1_000_000);
  if (qty !== undefined) out.quantity = qty;
  const from = optDate(body.entryFrom, 'entryFrom');
  if (from !== undefined) out.entryFrom = from;
  const until = optDate(body.entryUntil, 'entryUntil');
  if (until !== undefined) out.entryUntil = until;
  const min = optInt(body.minPerOrder, 'minPerOrder', 1, 100);
  if (min !== undefined) out.minPerOrder = min;
  const max = optInt(body.maxPerOrder, 'maxPerOrder', 1, 100);
  if (max !== undefined) out.maxPerOrder = max;
  const sort = optInt(body.sortOrder, 'sortOrder', -1000, 1000);
  if (sort !== undefined) out.sortOrder = sort ?? 0;
  const vis = optEnum(body.visibility, 'visibility', ['visible', 'hidden'] as const);
  if (vis) out.visibility = vis;
  const status = optEnum(body.status, 'status', ['open', 'closed'] as const);
  if (status) out.status = status;
  if (body.phaseId !== undefined) {
    if (!isUuid(body.phaseId)) badRequest('phaseId must be a UUID');
    out.phaseId = body.phaseId;
  }
  return out;
}

const OPTION_KEYS = [
  'name', 'description', 'peoplePerPass', 'pricePaise', 'quantity', 'entryFrom', 'entryUntil',
  'minPerOrder', 'maxPerOrder', 'sortOrder', 'visibility', 'status', 'phaseId',
];

function checkOptionMerged(o: { minPerOrder: number | null; maxPerOrder: number | null; entryFrom: Date | null; entryUntil: Date | null }) {
  if (o.minPerOrder != null && o.maxPerOrder != null && o.minPerOrder > o.maxPerOrder) {
    badRequest('Minimum passes per order cannot exceed the maximum');
  }
  if (o.entryFrom && o.entryUntil && o.entryUntil <= o.entryFrom) badRequest('Entry window must end after it starts');
}

router.post(
  '/phases/:phaseId/options',
  requirePermission('tickets.manage', phaseEvent),
  ah(async (req, res) => {
    const input = parseOption(req.body ?? {}, true);
    delete input.phaseId;
    checkOptionMerged({
      minPerOrder: input.minPerOrder ?? null,
      maxPerOrder: input.maxPerOrder ?? null,
      entryFrom: input.entryFrom ?? null,
      entryUntil: input.entryUntil ?? null,
    });
    const option = await db.transaction(async (tx) => {
      if (input.sortOrder === undefined) {
        const [m] = await tx
          .select({ max: sql<number>`COALESCE(MAX(${ticketOptions.sortOrder}), -1)`.mapWith(Number) })
          .from(ticketOptions)
          .where(eq(ticketOptions.phaseId, req.params.phaseId as string));
        input.sortOrder = m.max + 1;
      }
      const [created] = await tx
        .insert(ticketOptions)
        .values({
          ...input,
          eventId: req.eventId!,
          phaseId: req.params.phaseId as string,
          name: input.name!,
          pricePaise: input.pricePaise!,
        })
        .returning();
      await audit(tx, {
        actorUserId: req.staff!.userId,
        action: 'option.create',
        eventId: req.eventId,
        targetType: 'ticket_option',
        targetId: created.id,
        details: {
          name: created.name,
          price_paise: created.pricePaise,
          people_per_pass: created.peoplePerPass,
          quantity: created.quantity,
          status: created.status,
          visibility: created.visibility,
        },
      });
      return created;
    });
    res.status(201).json({ option });
  })
);

router.patch(
  '/options/:optionId',
  requirePermission('tickets.manage', optionEvent),
  ah(async (req, res) => {
    const input = parseOption(req.body ?? {}, false);
    if (Object.keys(input).length === 0) badRequest('No editable fields supplied');
    const option = await db.transaction(async (tx) => {
      await tx.select({ id: events.id }).from(events).where(eq(events.id, req.eventId!)).for('update');
      const [before] = await tx.select().from(ticketOptions).where(eq(ticketOptions.id, req.params.optionId as string));
      if (!before) notFound('Ticket option not found');
      checkOptionMerged({ ...before, ...input });
      if (input.phaseId && input.phaseId !== before.phaseId) {
        const [p] = await tx
          .select({ id: ticketPhases.id })
          .from(ticketPhases)
          .where(and(eq(ticketPhases.id, input.phaseId), eq(ticketPhases.eventId, req.eventId!)));
        if (!p) badRequest('That phase belongs to another event');
      }
      if (input.quantity != null) {
        const sold = (await soldByOption(tx, req.eventId!)).byOption.get(before.id)?.passes ?? 0;
        if (input.quantity < sold) throw new HttpError(409, 'below_sold', `${sold} passes of this option are already sold`);
      }
      const [after] = await tx.update(ticketOptions).set(input).where(eq(ticketOptions.id, before.id)).returning();
      const changes = diff(before, after, OPTION_KEYS);
      if (Object.keys(changes).length) {
        await audit(tx, {
          actorUserId: req.staff!.userId,
          action: 'option.update',
          eventId: req.eventId,
          targetType: 'ticket_option',
          targetId: before.id,
          details: { name: after.name, changes },
        });
      }
      return after;
    });
    res.json({ option });
  })
);

router.delete(
  '/options/:optionId',
  requirePermission('tickets.manage', optionEvent),
  ah(async (req, res) => {
    const optionId = req.params.optionId as string;
    if (await hasSales(eq(orderItems.ticketOptionId, optionId))) {
      throw new HttpError(409, 'has_sales', 'This ticket option has bookings. Close or hide it instead of deleting it.');
    }
    await db.transaction(async (tx) => {
      const [o] = await tx.delete(ticketOptions).where(eq(ticketOptions.id, optionId)).returning();
      if (!o) notFound('Ticket option not found');
      await audit(tx, {
        actorUserId: req.staff!.userId,
        action: 'option.delete',
        eventId: req.eventId,
        targetType: 'ticket_option',
        targetId: optionId,
        details: { name: o.name, price_paise: o.pricePaise },
      });
    });
    res.json({ ok: true });
  })
);

export default router;
