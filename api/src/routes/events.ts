import { Router, Request, Response } from 'express';
import { db, events as eventsTable, eventAllowlist } from '../../../lib/db';
import { and, eq, ne, or } from 'drizzle-orm';
import { optionalAuth } from '../middleware/auth';
import { getEventPricing, resolveCurrentPrices } from '../services/pricing';
import { isUuid } from '../lib/http';

const router = Router();

/** Customers never see drafts. */
const visible = ne(eventsTable.status, 'draft');

/** Finds a visible event by slug ("hmo-365") or, for old links, by id. */
async function findVisibleEvent(idOrSlug: string) {
  const slug = idOrSlug.trim().toLowerCase();
  const match = isUuid(idOrSlug)
    ? or(eq(eventsTable.id, idOrSlug), eq(eventsTable.slug, slug))
    : eq(eventsTable.slug, slug);
  const [event] = await db.select().from(eventsTable).where(and(match, visible));
  return event ?? null;
}

router.get('/', optionalAuth, async (req: Request, res: Response): Promise<void> => {
  try {
  const userId = req.user?.user_id ?? null;

  // Fetch events and allowlist in parallel (single DB round-trip each)
  const [allEvents, allowlistRows] = await Promise.all([
    db.select().from(eventsTable).where(visible),
    userId
      ? db.select().from(eventAllowlist).where(eq(eventAllowlist.userId, userId))
      : Promise.resolve([]),
  ]);

  // Auto-insert allowlist rows for non-waitlisted open events (authenticated users only)
  if (userId) {
    const allowlistSet = new Set(allowlistRows.map((r) => r.eventId));
    const toAutoAdd = allEvents.filter(
      (e) => !e.waitlistingEnabled && !e.isTicketingClosed && !allowlistSet.has(e.id)
    );

    if (toAutoAdd.length > 0) {
      // One multi-row insert (one round trip) instead of one per event.
      await db
        .insert(eventAllowlist)
        .values(
          toAutoAdd.map((e) => ({
            eventId: e.id,
            userId,
            ticketPrice: e.defaultTicketPrice,
            paymentMode: 'razorpay',
            bookingStatus: 'invited',
          }))
        )
        .onConflictDoNothing();
      const refreshed = await db.select().from(eventAllowlist).where(eq(eventAllowlist.userId, userId));
      allowlistRows.splice(0, allowlistRows.length, ...refreshed);
    }
  }

  const allowlistByEvent = new Map(allowlistRows.map((r) => [r.eventId, r]));

  const eventsWithFlags = allEvents.map((event) => {
    const { razorpayItemId: _, ...publicEvent } = event;
    const row = allowlistByEvent.get(event.id);
    return {
      ...publicEvent,
      isAllowed: !!row,
      isBooked: row?.bookingStatus === 'Booked',
      ticketPrice: row?.ticketPrice ?? null,
    };
  });

  // An event is over once ends_at has passed (else event_date + 36 h, as for door staff).
  const now = Date.now();
  const isOver = (e: { eventDate: Date; endsAt: Date | null; status: string }) =>
    e.status === 'ended' || (e.endsAt ? +e.endsAt : +e.eventDate + 36 * 3600 * 1000) < now;

  // Home hero: the featured event if it isn't over, else the next event that isn't over,
  // else none (the page shows the "Notify me" empty state). A finished event is never the
  // hero, whatever its old is_upcoming flag says.
  const live = eventsWithFlags.filter((e) => !isOver(e));
  const upcoming =
    live.find((e) => e.isFeatured) ??
    [...live].sort((a, b) => +new Date(a.eventDate) - +new Date(b.eventDate))[0] ??
    null;
  // Past Events: everything that is over, newest first.
  const past = eventsWithFlags
    .filter((e) => isOver(e))
    .sort((a, b) => new Date(b.eventDate).getTime() - new Date(a.eventDate).getTime());

  res.json({ upcoming, past });
  } catch (err) {
    console.error('[GET /events]', err instanceof Error ? err.message : err);
    res.status(500).json({ error: 'Something went wrong' });
  }
});

// GET /events/:id — single event detail (fast, 1 DB query)
router.get('/:id', optionalAuth, async (req: Request, res: Response): Promise<void> => {
  try {
    const event = await findVisibleEvent(req.params.id as string);
    if (!event) {
      res.status(404).json({ error: 'Event not found' });
      return;
    }
    const eventId = event.id;

    let isAllowed = false;
    let isBooked = false;
    if (req.user) {
      const [userRow] = await db
        .select()
        .from(eventAllowlist)
        .where(and(eq(eventAllowlist.eventId, eventId), eq(eventAllowlist.userId, req.user.user_id)));
      isAllowed = !!userRow;
      isBooked = userRow?.bookingStatus === 'Booked';
    }

    const { razorpayItemId: _, ...publicEvent } = event;
    res.json({ ...publicEvent, isAllowed, isBooked });
  } catch (err) {
    console.error('[GET /events/:id]', err instanceof Error ? err.message : err);
    res.status(500).json({ error: 'Something went wrong' });
  }
});

// GET /events/:id/pricing — public pricing info for an event
router.get('/:id/pricing', optionalAuth, async (req: Request, res: Response): Promise<void> => {
  try {
    const event = await findVisibleEvent(req.params.id as string);
    if (!event) {
      res.status(404).json({ error: 'Event not found' });
      return;
    }
    const pricing = await getEventPricing(event.id);

    // Resolved prices for the current stage (all package × type combos), computed in memory
    const currentPrices = resolveCurrentPrices(pricing);

    res.json({
      defaultPrice: pricing.defaultPrice,
      stages: pricing.stages,
      packages: pricing.packages,
      types: pricing.types,
      currentStage: pricing.currentStage,
      currentPrices,
    });
  } catch (err) {
    console.error('[GET /events/:id/pricing]', err instanceof Error ? err.message : err);
    res.status(500).json({ error: 'Something went wrong' });
  }
});

export default router;
