/**
 * POST /notify { email, event_id? } — public "Notify me" signup (email only).
 *   No event_id: the general list ("tell me when the next event is announced").
 *   event_id:    that event (e.g. "tell me when tickets drop"); must be a visible event.
 * Signing up again is not an error. Rate-limited per IP (10 per hour) since it's public
 * and writes to the database.
 */
import { Router, type Request } from 'express';
import { and, eq, ne } from 'drizzle-orm';
import { db } from '../../../lib/db';
import { events, notifySignups } from '../../../lib/db/schema';
import { optionalAuth } from '../middleware/auth';
import { ah, badRequest, HttpError, isUuid } from '../lib/http';
import { normaliseEmail } from '../lib/constants';
import redis from '../services/redis';

const router = Router();

const RATE_LIMIT = 10;
const RATE_WINDOW_SECONDS = 3600;

function clientIp(req: Request): string {
  const fwd = req.headers['x-forwarded-for'];
  const first = (Array.isArray(fwd) ? fwd[0] : fwd)?.split(',')[0]?.trim();
  return first || req.socket.remoteAddress || 'unknown';
}

router.post(
  '/',
  optionalAuth,
  ah(async (req, res) => {
    const email = normaliseEmail(req.body?.email);
    if (!email) badRequest('Enter a valid email address');
    const eventId = req.body?.event_id ?? null;
    if (eventId !== null && !isUuid(eventId)) badRequest('event_id must be a UUID');

    const key = `notify_rl:${clientIp(req)}`;
    const count = await redis.incr(key);
    if (count === 1) await redis.expire(key, RATE_WINDOW_SECONDS);
    if (count > RATE_LIMIT) throw new HttpError(429, 'rate_limited', 'Too many signups from here. Try again later.');

    if (eventId) {
      const [event] = await db.select({ id: events.id }).from(events).where(and(eq(events.id, eventId), ne(events.status, 'draft')));
      if (!event) throw new HttpError(404, 'not_found', 'Event not found');
    }

    await db
      .insert(notifySignups)
      .values({ eventId, email, userId: req.user?.user_id ?? null })
      .onConflictDoNothing();
    res.status(201).json({ ok: true });
  })
);

export default router;
