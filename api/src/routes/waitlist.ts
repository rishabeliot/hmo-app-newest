import { Router, Request, Response } from 'express';
import { db } from '../../../lib/db';
import { waitlist } from '../../../lib/db/schema';
import { and, eq, isNull, sql } from 'drizzle-orm';
import redis from '../services/redis';

const router = Router();

const WAITLIST_RL_MAX = 5;
const WAITLIST_RL_WINDOW = 3600; // 1 hour

router.post('/', async (req: Request, res: Response): Promise<void> => {
  try {
    // IP-based rate limit: 5 submissions per IP per hour
    const ip = req.ip ?? req.socket.remoteAddress ?? 'unknown';
    const rlKey = `waitlist_rl:${ip}`;
    const count = await redis.incr(rlKey);
    if (count === 1) await redis.expire(rlKey, WAITLIST_RL_WINDOW);
    if (count > WAITLIST_RL_MAX) {
      res.status(429).json({ error: 'Too many submissions. Please try again later.' });
      return;
    }

    const { name, ig_handle, email, event_id } = req.body;

    if (!name || typeof name !== 'string' || name.trim().length === 0) {
      res.status(400).json({ error: 'Name is required' });
      return;
    }
    if (name.length > 200) {
      res.status(400).json({ error: 'Name is too long' });
      return;
    }

    if (!email || typeof email !== 'string' || email.trim().length === 0) {
      res.status(400).json({ error: 'Email is required' });
      return;
    }
    if (email.length > 320) {
      res.status(400).json({ error: 'Email is too long' });
      return;
    }

    if (ig_handle && typeof ig_handle === 'string' && ig_handle.length > 100) {
      res.status(400).json({ error: 'Instagram handle is too long' });
      return;
    }

    // Idempotency check via ig_handle (if provided)
    if (ig_handle) {
      const normalizedIg = ig_handle.toLowerCase().replace(/^@/, '');
      const existing = await db
        .select()
        .from(waitlist)
        .where(
          event_id
            ? and(eq(waitlist.igHandle, ig_handle), eq(waitlist.eventId, event_id))
            : and(eq(waitlist.igHandle, ig_handle), isNull(waitlist.eventId))
        )
        .limit(1);

      // Also check normalised form
      if (existing.length === 0) {
        const existingNorm = await db
          .select()
          .from(waitlist)
          .where(
            event_id
              ? and(sql`LOWER(LTRIM(${waitlist.igHandle}, '@')) = ${normalizedIg}`, eq(waitlist.eventId, event_id))
              : and(sql`LOWER(LTRIM(${waitlist.igHandle}, '@')) = ${normalizedIg}`, isNull(waitlist.eventId))
          )
          .limit(1);
        if (existingNorm.length > 0) {
          res.status(409).json({ error: "You're already on the waitlist!" });
          return;
        }
      } else {
        res.status(409).json({ error: "You're already on the waitlist!" });
        return;
      }
    }

    await db.insert(waitlist).values({
      name,
      phoneNumber: null,
      igHandle: ig_handle ?? null,
      email: email ?? null,
      eventId: event_id ?? null,
    });

    res.status(200).json({ ok: true });
  } catch (err: unknown) {
    console.error('[POST /waitlist]', err instanceof Error ? err.message : err);
    res.status(500).json({ error: 'Something went wrong' });
  }
});

export default router;
