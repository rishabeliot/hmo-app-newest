import { Router, Request, Response } from 'express';
import { db, events as eventsTable, eventAllowlist } from '../../../lib/db';
import { eq } from 'drizzle-orm';
import { optionalAuth } from '../middleware/auth';
import { getEventPricing, resolvePrice } from '../services/pricing';

const router = Router();

router.get('/', optionalAuth, async (req: Request, res: Response): Promise<void> => {
  try {
  const userId = req.user?.user_id ?? null;

  // Fetch events and allowlist in parallel (single DB round-trip each)
  const [allEvents, allowlistRows] = await Promise.all([
    db.select().from(eventsTable),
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
      await Promise.all(
        toAutoAdd.map((e) =>
          db.insert(eventAllowlist).values({
            eventId: e.id,
            userId,
            ticketPrice: e.defaultTicketPrice,
            paymentMode: 'razorpay',
            bookingStatus: 'invited',
          }).onConflictDoNothing()
        )
      );
      const refreshed = await db.select().from(eventAllowlist).where(eq(eventAllowlist.userId, userId));
      allowlistRows.splice(0, allowlistRows.length, ...refreshed);
    }
  }

  const allowlistByEvent = new Map(allowlistRows.map((r) => [r.eventId, r]));

  const eventsWithFlags = allEvents.map((event) => {
    const row = allowlistByEvent.get(event.id);
    return {
      ...event,
      isAllowed: !!row,
      isBooked: row?.bookingStatus === 'Booked',
      ticketPrice: row?.ticketPrice ?? null,
    };
  });

  const upcoming = eventsWithFlags.find((e) => e.isUpcoming) ?? null;
  const past = eventsWithFlags
    .filter((e) => !e.isUpcoming)
    .sort((a, b) => new Date(b.eventDate).getTime() - new Date(a.eventDate).getTime());

  res.json({ upcoming, past });
  } catch (err) {
    console.error('[GET /events]', err);
    res.status(500).json({ error: String(err instanceof Error ? err.message : err) });
  }
});

// GET /events/:id — single event detail (fast, 1 DB query)
router.get('/:id', optionalAuth, async (req: Request, res: Response): Promise<void> => {
  try {
    const eventId = req.params.id as string;
    const [event] = await db.select().from(eventsTable).where(eq(eventsTable.id, eventId));
    if (!event) {
      res.status(404).json({ error: 'Event not found' });
      return;
    }

    let isAllowed = false;
    let isBooked = false;
    if (req.user) {
      const [row] = await db.select().from(eventAllowlist).where(
        eq(eventAllowlist.eventId, eventId)
      );
      // Filter to this user
      const userRow = row?.userId === req.user.user_id ? row : null;
      if (!userRow) {
        const rows = await db.select().from(eventAllowlist).where(eq(eventAllowlist.userId, req.user.user_id));
        const match = rows.find(r => r.eventId === eventId);
        isAllowed = !!match;
        isBooked = match?.bookingStatus === 'Booked';
      } else {
        isAllowed = true;
        isBooked = userRow.bookingStatus === 'Booked';
      }
    }

    res.json({ ...event, isAllowed, isBooked });
  } catch (err) {
    console.error('[GET /events/:id]', err);
    res.status(500).json({ error: String(err instanceof Error ? err.message : err) });
  }
});

// GET /events/:id/pricing — public pricing info for an event
router.get('/:id/pricing', optionalAuth, async (req: Request, res: Response): Promise<void> => {
  try {
    const eventId = req.params.id as string;
    const pricing = await getEventPricing(eventId);

    // Build resolved prices for the current stage (all package × type combos)
    const currentPrices: Array<{
      packageId: string | null;
      packageName: string | null;
      typeId: string | null;
      typeName: string | null;
      price: number;
      unitPrice: number;
      attendeeCount: number;
    }> = [];

    const pkgList = pricing.packages.length > 0 ? pricing.packages : [null];
    const typeList = pricing.types.length > 0 ? pricing.types : [null];

    for (const pkg of pkgList) {
      for (const typ of typeList) {
        try {
          const resolved = await resolvePrice({
            eventId,
            packageId: pkg?.id ?? null,
            typeId: typ?.id ?? null,
          });
          currentPrices.push({
            packageId: pkg?.id ?? null,
            packageName: pkg?.name ?? null,
            typeId: typ?.id ?? null,
            typeName: typ?.name ?? null,
            price: resolved.price,
            unitPrice: resolved.unitPrice,
            attendeeCount: resolved.attendeeCount,
          });
        } catch {
          // skip invalid combos
        }
      }
    }

    res.json({
      defaultPrice: pricing.defaultPrice,
      stages: pricing.stages,
      packages: pricing.packages,
      types: pricing.types,
      currentStage: pricing.currentStage,
      currentPrices,
    });
  } catch (err) {
    console.error('[GET /events/:id/pricing]', err);
    res.status(500).json({ error: String(err instanceof Error ? err.message : err) });
  }
});

export default router;
