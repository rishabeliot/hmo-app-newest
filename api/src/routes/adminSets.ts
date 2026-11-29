/**
 * Past Events sets.
 *   GET    /admin/events/:id/sets   events.read_assigned
 *   POST   /admin/events/:id/sets   events.update
 *   PATCH  /admin/sets/:setId       events.update
 *   DELETE /admin/sets/:setId       events.update
 */
import { Router, type Request } from 'express';
import { asc, eq, sql } from 'drizzle-orm';
import { db } from '../../../lib/db';
import { eventSets } from '../../../lib/db/schema';
import { requirePermission } from '../middleware/auth';
import { ah, badRequest, isUuid, notFound } from '../lib/http';
import { audit } from '../services/audit';
import { ARTWORK_TREATMENTS, optBool, optEnum, optInt, optString, optUrl } from '../services/eventInput';

const router = Router();
const byEventParam = { param: 'id' } as const;

async function setEvent(req: Request): Promise<string | null> {
  if (!isUuid(req.params.setId)) return null;
  const [s] = await db.select({ eventId: eventSets.eventId }).from(eventSets).where(eq(eventSets.id, req.params.setId));
  return s?.eventId ?? null;
}

function parseSet(body: Record<string, unknown>, creating: boolean) {
  const out: Partial<typeof eventSets.$inferInsert> = {};
  if (body.title !== undefined || creating) {
    const t = optString(body.title, 'title', 200);
    if (!t) badRequest('Set title is required');
    out.title = t;
  }
  const artist = optString(body.artist, 'artist', 200);
  if (artist !== undefined) out.artist = artist;
  const yt = optUrl(body.youtubeUrl, 'YouTube URL');
  if (yt !== undefined) out.youtubeUrl = yt;
  const audio = optUrl(body.audioUrl, 'audio URL');
  if (audio !== undefined) out.audioUrl = audio;
  const dur = optInt(body.durationSeconds, 'duration', 0, 24 * 3600);
  if (dur !== undefined) out.durationSeconds = dur;
  const tr = optEnum(body.thumbnailTreatment, 'thumbnailTreatment', ARTWORK_TREATMENTS);
  if (tr) out.thumbnailTreatment = tr;
  const sort = optInt(body.sortOrder, 'sortOrder', -1000, 1000);
  if (sort !== undefined) out.sortOrder = sort ?? 0;
  const pub = optBool(body.isPublished, 'isPublished');
  if (pub !== undefined) out.isPublished = pub;
  return out;
}

router.get(
  '/events/:id/sets',
  requirePermission('events.read_assigned', byEventParam),
  ah(async (req, res) => {
    res.json({
      sets: await db.select().from(eventSets).where(eq(eventSets.eventId, req.eventId!)).orderBy(asc(eventSets.sortOrder), asc(eventSets.createdAt)),
    });
  })
);

router.post(
  '/events/:id/sets',
  requirePermission('events.update', byEventParam),
  ah(async (req, res) => {
    const input = parseSet(req.body ?? {}, true);
    const set = await db.transaction(async (tx) => {
      if (input.sortOrder === undefined) {
        const [m] = await tx
          .select({ max: sql<number>`COALESCE(MAX(${eventSets.sortOrder}), -1)`.mapWith(Number) })
          .from(eventSets)
          .where(eq(eventSets.eventId, req.eventId!));
        input.sortOrder = m.max + 1;
      }
      const [created] = await tx.insert(eventSets).values({ ...input, eventId: req.eventId!, title: input.title! }).returning();
      await audit(tx, { actorUserId: req.staff!.userId, action: 'set.create', eventId: req.eventId, targetType: 'event_set', targetId: created.id, details: { title: created.title } });
      return created;
    });
    res.status(201).json({ set });
  })
);

router.patch(
  '/sets/:setId',
  requirePermission('events.update', setEvent),
  ah(async (req, res) => {
    const input = parseSet(req.body ?? {}, false);
    if (Object.keys(input).length === 0) badRequest('No editable fields supplied');
    const set = await db.transaction(async (tx) => {
      const [after] = await tx.update(eventSets).set(input).where(eq(eventSets.id, req.params.setId as string)).returning();
      if (!after) notFound('Set not found');
      await audit(tx, { actorUserId: req.staff!.userId, action: 'set.update', eventId: req.eventId, targetType: 'event_set', targetId: after.id, details: { fields: Object.keys(input) } });
      return after;
    });
    res.json({ set });
  })
);

router.delete(
  '/sets/:setId',
  requirePermission('events.update', setEvent),
  ah(async (req, res) => {
    await db.transaction(async (tx) => {
      const [gone] = await tx.delete(eventSets).where(eq(eventSets.id, req.params.setId as string)).returning();
      if (!gone) notFound('Set not found');
      await audit(tx, { actorUserId: req.staff!.userId, action: 'set.delete', eventId: req.eventId, targetType: 'event_set', targetId: gone.id, details: { title: gone.title } });
    });
    res.json({ ok: true });
  })
);

export default router;
