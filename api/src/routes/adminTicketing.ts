/**
 * Ticketing configuration in the customer model (stages × packages × types → price_matrix).
 *
 *   GET /admin/events/:id/ticketing   the whole setup + what has been sold
 *   PUT /admin/events/:id/ticketing   replace the whole setup in one transaction
 *
 * Vocabulary in the admin UI: a stage is a sale phase with dates ("Early bird"), a package
 * is a ticket ("General admission", 1 person; "Group of 3", 3 people), a type is an optional
 * variant of every ticket ("À la carte" / "Unlimited"). Each priced combination is one
 * ticket the customer can buy. A combination without a price falls back to the event's
 * default_ticket_price × people (resolvePrice), so the editor always sends explicit prices.
 *
 * PUT payload: { stages, packages, types, prices }
 *   stages:   [{ id? | key, name, description?, starts_at, ends_at }]
 *   packages: [{ id? | key, name, description?, attendee_count }]
 *   types:    [{ id? | key, name, description? }]
 *   prices:   [{ stage, package, type, price }]   stage/package/type: an id or key, or null
 * Rows are kept/updated by id, created for new keys and deleted when left out — but a row
 * that tickets already reference cannot be deleted (409), so sold history stays intact.
 * Order in each list is the display order.
 */
import { Router } from 'express';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { db } from '../../../lib/db';
import { priceMatrix, ticketPackages, tickets, ticketStages, ticketTypes } from '../../../lib/db/schema';
import { requirePermission } from '../middleware/auth';
import { ah, badRequest, HttpError, isUuid } from '../lib/http';
import { audit } from '../services/audit';
import { optString } from '../services/eventInput';

const router = Router();
const byEventParam = { param: 'id' } as const;

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

const MAX_ROWS = 30;
const MAX_PRICE_PAISE = 100_000_000;
const MAX_PEOPLE_PER_PASS = 50;

async function loadSetup(exec: Pick<typeof db, 'select'>, eventId: string) {
  const [stages, packages, types, prices] = await Promise.all([
    exec.select().from(ticketStages).where(eq(ticketStages.eventId, eventId)).orderBy(ticketStages.sortOrder, ticketStages.createdAt),
    exec.select().from(ticketPackages).where(eq(ticketPackages.eventId, eventId)).orderBy(ticketPackages.sortOrder, ticketPackages.createdAt),
    exec.select().from(ticketTypes).where(eq(ticketTypes.eventId, eventId)).orderBy(ticketTypes.sortOrder, ticketTypes.createdAt),
    exec.select().from(priceMatrix).where(eq(priceMatrix.eventId, eventId)),
  ]);
  return { stages, packages, types, prices };
}

/** People with confirmed or pending tickets, per stage/package/type (pending holds a seat). */
async function soldBreakdown(eventId: string) {
  const rows = await db
    .select({
      stageId: tickets.stageId,
      packageId: tickets.packageId,
      typeId: tickets.typeId,
      confirmed: sql<number>`COUNT(*) FILTER (WHERE ${tickets.bookingStatus} = 'confirmed')`.mapWith(Number),
      pending: sql<number>`COUNT(*) FILTER (WHERE ${tickets.bookingStatus} = 'pending')`.mapWith(Number),
    })
    .from(tickets)
    .where(eq(tickets.eventId, eventId))
    .groupBy(tickets.stageId, tickets.packageId, tickets.typeId);
  return rows;
}

// GET /admin/events/:id/ticketing
router.get(
  '/events/:id/ticketing',
  requirePermission('events.read_assigned', byEventParam),
  ah(async (req, res) => {
    const [setup, sold] = await Promise.all([loadSetup(db, req.eventId!), soldBreakdown(req.eventId!)]);
    res.json({ ...setup, sold });
  })
);

// ─── Validation ──────────────────────────────────────────────────────────────

type Ref = { id?: string; key?: string };
const refOf = (o: Record<string, unknown>, what: string): Ref => {
  if (o.id !== undefined && o.id !== null) {
    if (!isUuid(o.id)) badRequest(`${what} id must be a UUID`);
    return { id: o.id };
  }
  if (typeof o.key !== 'string' || !o.key || o.key.length > 64) badRequest(`New ${what}s need a key`);
  return { key: o.key };
};
const asList = (v: unknown, what: string): Record<string, unknown>[] => {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v)) badRequest(`${what} must be a list`);
  if (v.length > MAX_ROWS) badRequest(`At most ${MAX_ROWS} ${what}`);
  return v.map((x) => {
    if (!x || typeof x !== 'object' || Array.isArray(x)) badRequest(`${what} entries must be objects`);
    return x as Record<string, unknown>;
  });
};
const requiredName = (v: unknown, what: string) => {
  const s = optString(v, `${what} name`, 100);
  if (!s) badRequest(`Every ${what} needs a name`);
  return s;
};
const date = (v: unknown, field: string) => {
  const d = new Date(v as string);
  if (typeof v !== 'string' || isNaN(d.getTime())) badRequest(`${field} must be an ISO date-time`);
  return d;
};

function parseSetup(body: Record<string, unknown>) {
  const stages = asList(body.stages, 'stages').map((o) => {
    const startsAt = date(o.starts_at, 'Stage start');
    const endsAt = date(o.ends_at, 'Stage end');
    if (endsAt <= startsAt) badRequest('Each stage must end after it starts');
    return { ref: refOf(o, 'stage'), name: requiredName(o.name, 'stage'), description: optString(o.description, 'stage description', 500) ?? null, startsAt, endsAt };
  });
  const sorted = [...stages].sort((a, b) => +a.startsAt - +b.startsAt);
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i].startsAt < sorted[i - 1].endsAt) badRequest(`Stages "${sorted[i - 1].name}" and "${sorted[i].name}" overlap`);
  }

  const packages = asList(body.packages, 'tickets').map((o) => {
    const n = o.attendee_count;
    if (typeof n !== 'number' || !Number.isInteger(n) || n < 1 || n > MAX_PEOPLE_PER_PASS) {
      badRequest(`People per ticket must be a whole number between 1 and ${MAX_PEOPLE_PER_PASS}`);
    }
    return { ref: refOf(o, 'ticket'), name: requiredName(o.name, 'ticket'), description: optString(o.description, 'ticket description', 300) ?? null, attendeeCount: n };
  });

  const types = asList(body.types, 'types').map((o) => ({
    ref: refOf(o, 'type'),
    name: requiredName(o.name, 'type'),
    description: optString(o.description, 'type description', 300) ?? null,
  }));

  const prices = asList(body.prices, 'prices').map((o) => {
    const p = o.price;
    if (typeof p !== 'number' || !Number.isInteger(p) || p < 0 || p > MAX_PRICE_PAISE) {
      badRequest('Prices must be whole numbers of paise between 0 and 1,000,000 rupees');
    }
    const ref = (v: unknown, what: string): string | null => {
      if (v === undefined || v === null) return null;
      if (typeof v !== 'string' || !v || v.length > 64) badRequest(`Price ${what} must be an id or key`);
      return v;
    };
    return { stage: ref(o.stage, 'stage'), package: ref(o.package, 'ticket'), type: ref(o.type, 'type'), price: p };
  });
  if (prices.length > MAX_ROWS * MAX_ROWS) badRequest('Too many prices');

  return { stages, packages, types, prices };
}

// ─── PUT ─────────────────────────────────────────────────────────────────────

/**
 * Upserts one list (stages / packages / types) and returns a map from every id and key to
 * the row id. Rows left out are deleted unless tickets reference them.
 */
async function syncList<Row extends { id: string; ref: Ref }>(
  tx: Tx,
  opts: {
    eventId: string;
    existingIds: string[];
    rows: Row[];
    what: string;
    referencedIds: Set<string>;
    insert: (row: Row, sortOrder: number) => Promise<string>;
    update: (id: string, row: Row, sortOrder: number) => Promise<void>;
    remove: (ids: string[]) => Promise<void>;
  }
): Promise<Map<string, string>> {
  const existing = new Set(opts.existingIds);
  const map = new Map<string, string>();
  const kept = new Set<string>();
  for (const [i, row] of opts.rows.entries()) {
    if (row.ref.id) {
      if (!existing.has(row.ref.id)) badRequest(`A ${opts.what} does not belong to this event`);
      await opts.update(row.ref.id, row, i);
      map.set(row.ref.id, row.ref.id);
      kept.add(row.ref.id);
    } else {
      if (map.has(row.ref.key!)) badRequest(`Duplicate ${opts.what} key`);
      const id = await opts.insert(row, i);
      map.set(row.ref.key!, id);
      kept.add(id);
    }
  }
  const removed = opts.existingIds.filter((id) => !kept.has(id));
  const blocked = removed.filter((id) => opts.referencedIds.has(id));
  if (blocked.length) {
    throw new HttpError(409, 'in_use', `A ${opts.what} that people have already bought tickets for can't be deleted`);
  }
  if (removed.length) await opts.remove(removed);
  return map;
}

router.put(
  '/events/:id/ticketing',
  requirePermission('tickets.manage', byEventParam),
  ah(async (req, res) => {
    const eventId = req.eventId!;
    const input = parseSetup((req.body ?? {}) as Record<string, unknown>);

    const result = await db.transaction(async (tx) => {
      const before = await loadSetup(tx, eventId);
      // Lock the event's ticket setup against concurrent edits.
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${'ticketing:' + eventId}))`);

      const used = await tx
        .select({ stageId: tickets.stageId, packageId: tickets.packageId, typeId: tickets.typeId })
        .from(tickets)
        .where(eq(tickets.eventId, eventId))
        .groupBy(tickets.stageId, tickets.packageId, tickets.typeId);
      const usedStages = new Set(used.map((u) => u.stageId).filter(Boolean) as string[]);
      const usedPackages = new Set(used.map((u) => u.packageId).filter(Boolean) as string[]);
      const usedTypes = new Set(used.map((u) => u.typeId).filter(Boolean) as string[]);

      // Prices reference rows that may be deleted: clear them first, rebuild at the end.
      await tx.delete(priceMatrix).where(eq(priceMatrix.eventId, eventId));

      const stageMap = await syncList(tx, {
        eventId,
        what: 'stage',
        existingIds: before.stages.map((s) => s.id),
        rows: input.stages.map((s) => ({ ...s, id: s.ref.id ?? '' })),
        referencedIds: usedStages,
        insert: async (s, i) =>
          (await tx.insert(ticketStages).values({ eventId, name: s.name, description: s.description, startsAt: s.startsAt, endsAt: s.endsAt, sortOrder: i }).returning({ id: ticketStages.id }))[0].id,
        update: async (id, s, i) => {
          await tx.update(ticketStages).set({ name: s.name, description: s.description, startsAt: s.startsAt, endsAt: s.endsAt, sortOrder: i }).where(eq(ticketStages.id, id));
        },
        remove: async (ids) => {
          await tx.delete(ticketStages).where(and(eq(ticketStages.eventId, eventId), inArray(ticketStages.id, ids)));
        },
      });

      const packageMap = await syncList(tx, {
        eventId,
        what: 'ticket',
        existingIds: before.packages.map((p) => p.id),
        rows: input.packages.map((p) => ({ ...p, id: p.ref.id ?? '' })),
        referencedIds: usedPackages,
        insert: async (p, i) =>
          (await tx.insert(ticketPackages).values({ eventId, name: p.name, description: p.description, attendeeCount: p.attendeeCount, sortOrder: i }).returning({ id: ticketPackages.id }))[0].id,
        update: async (id, p, i) => {
          const old = before.packages.find((x) => x.id === id)!;
          if (old.attendeeCount !== p.attendeeCount && usedPackages.has(id)) {
            throw new HttpError(409, 'in_use', `"${old.name}" has been sold already, so its number of people can't change`);
          }
          await tx.update(ticketPackages).set({ name: p.name, description: p.description, attendeeCount: p.attendeeCount, sortOrder: i }).where(eq(ticketPackages.id, id));
        },
        remove: async (ids) => {
          await tx.delete(ticketPackages).where(and(eq(ticketPackages.eventId, eventId), inArray(ticketPackages.id, ids)));
        },
      });

      const typeMap = await syncList(tx, {
        eventId,
        what: 'type',
        existingIds: before.types.map((t) => t.id),
        rows: input.types.map((t) => ({ ...t, id: t.ref.id ?? '' })),
        referencedIds: usedTypes,
        insert: async (t, i) =>
          (await tx.insert(ticketTypes).values({ eventId, name: t.name, description: t.description, sortOrder: i }).returning({ id: ticketTypes.id }))[0].id,
        update: async (id, t, i) => {
          await tx.update(ticketTypes).set({ name: t.name, description: t.description, sortOrder: i }).where(eq(ticketTypes.id, id));
        },
        remove: async (ids) => {
          await tx.delete(ticketTypes).where(and(eq(ticketTypes.eventId, eventId), inArray(ticketTypes.id, ids)));
        },
      });

      const resolve = (map: Map<string, string>, v: string | null, what: string) => {
        if (v === null) return null;
        const id = map.get(v);
        if (!id) badRequest(`A price refers to a ${what} that isn't in this setup`);
        return id;
      };
      const seen = new Set<string>();
      const priceRows = input.prices.map((p) => {
        const row = {
          eventId,
          stageId: resolve(stageMap, p.stage, 'stage'),
          packageId: resolve(packageMap, p.package, 'ticket'),
          typeId: resolve(typeMap, p.type, 'type'),
          price: p.price,
        };
        const k = `${row.stageId}|${row.packageId}|${row.typeId}`;
        if (seen.has(k)) badRequest('The same ticket has two prices in one stage');
        seen.add(k);
        return row;
      });
      if (priceRows.length) await tx.insert(priceMatrix).values(priceRows);

      const after = await loadSetup(tx, eventId);
      await audit(tx, {
        actorUserId: req.staff!.userId,
        action: 'ticketing.settings_changed',
        eventId,
        targetType: 'event',
        targetId: eventId,
        details: {
          stages: after.stages.length,
          tickets: after.packages.length,
          types: after.types.length,
          prices: after.prices.length,
          before: { stages: before.stages.length, tickets: before.packages.length, types: before.types.length, prices: before.prices.length },
        },
      });
      return after;
    });

    res.json({ ...result, sold: await soldBreakdown(eventId) });
  })
);

export default router;
