/**
 * Past sets admin (HMO admin only — sets.manage). Not tied to events.
 *
 *   GET    /admin/sets               all sets, in order (incl. hidden)
 *   POST   /admin/sets/lookup        { url } → title / venue / thumbnail from YouTube
 *   POST   /admin/sets               { youtube_url, title, subtitle?, thumbnail_url?, is_visible? } (added at the top)
 *   PATCH  /admin/sets/:id           any of the above
 *   PUT    /admin/sets/order         { ids: [...] } — the full new order
 *   DELETE /admin/sets/:id
 */
import { Router } from 'express';
import { asc, eq, sql } from 'drizzle-orm';
import { db } from '../../../lib/db';
import { pastSets } from '../../../lib/db/schema';
import { requirePermission } from '../middleware/auth';
import { ah, badRequest, HttpError, isUuid, notFound, requireUuid } from '../lib/http';
import { audit } from '../services/audit';
import { optBool, optString, optUrl } from '../services/eventInput';
import { lookupYoutube, youtubeVideoId } from '../services/youtube';

const router = Router();
const perm = requirePermission('sets.manage');

router.get(
  '/sets',
  perm,
  ah(async (_req, res) => {
    res.json({ sets: await db.select().from(pastSets).orderBy(asc(pastSets.sortOrder), asc(pastSets.createdAt)) });
  })
);

router.post(
  '/sets/lookup',
  perm,
  ah(async (req, res) => {
    const url = typeof req.body?.url === 'string' ? req.body.url : '';
    if (!url.trim()) badRequest('Paste a YouTube link');
    try {
      res.json(await lookupYoutube(url));
    } catch (err) {
      throw new HttpError(422, 'youtube_lookup_failed', err instanceof Error ? err.message : 'Couldn’t read that video');
    }
  })
);

function parseFields(body: Record<string, unknown>, creating: boolean) {
  const out: Partial<typeof pastSets.$inferInsert> = {};
  if (body.youtube_url !== undefined || creating) {
    const url = optUrl(body.youtube_url, 'YouTube link', true);
    const id = url ? youtubeVideoId(url) : null;
    if (!url || !id) badRequest("That doesn't look like a YouTube video link");
    out.youtubeUrl = url;
    out.youtubeVideoId = id;
  }
  if (body.title !== undefined || creating) {
    const t = optString(body.title, 'title', 200);
    if (!t) badRequest('Title is required');
    out.title = t;
  }
  if (body.subtitle !== undefined) out.subtitle = optString(body.subtitle, 'subtitle', 200) ?? null;
  if (body.thumbnail_url !== undefined) out.thumbnailUrl = optUrl(body.thumbnail_url, 'thumbnail', true) ?? null;
  const visible = optBool(body.is_visible, 'is_visible');
  if (visible !== undefined) out.isVisible = visible;
  return out;
}

router.post(
  '/sets',
  perm,
  ah(async (req, res) => {
    const fields = parseFields(req.body ?? {}, true);
    const created = await db.transaction(async (tx) => {
      // New sets go on top: shift the rest down.
      await tx.update(pastSets).set({ sortOrder: sql`${pastSets.sortOrder} + 1` });
      const [row] = await tx.insert(pastSets).values({ ...(fields as typeof pastSets.$inferInsert), sortOrder: 0 }).returning();
      await audit(tx, { actorUserId: req.staff!.userId, action: 'set.create', targetType: 'set', targetId: row.id, details: { title: row.title } });
      return row;
    });
    res.status(201).json({ set: created });
  })
);

router.put(
  '/sets/order',
  perm,
  ah(async (req, res) => {
    const ids = req.body?.ids;
    if (!Array.isArray(ids) || ids.length > 500 || !ids.every(isUuid)) badRequest('ids must be a list of set ids');
    await db.transaction(async (tx) => {
      const existing = (await tx.select({ id: pastSets.id }).from(pastSets)).map((r) => r.id);
      if (existing.length !== ids.length || !existing.every((id) => ids.includes(id))) {
        throw new HttpError(409, 'stale', 'The list changed — reload and try again');
      }
      for (const [i, id] of (ids as string[]).entries()) {
        await tx.update(pastSets).set({ sortOrder: i }).where(eq(pastSets.id, id));
      }
      await audit(tx, { actorUserId: req.staff!.userId, action: 'set.reorder', targetType: 'set', details: { count: ids.length } });
    });
    res.json({ ok: true });
  })
);

router.patch(
  '/sets/:id',
  perm,
  ah(async (req, res) => {
    const id = requireUuid(req.params.id, 'id');
    const fields = parseFields(req.body ?? {}, false);
    if (Object.keys(fields).length === 0) badRequest('Nothing to change');
    const [row] = await db.update(pastSets).set(fields).where(eq(pastSets.id, id)).returning();
    if (!row) notFound('Set not found');
    await audit(db, { actorUserId: req.staff!.userId, action: 'set.update', targetType: 'set', targetId: id, details: { fields: Object.keys(fields) } });
    res.json({ set: row });
  })
);

router.delete(
  '/sets/:id',
  perm,
  ah(async (req, res) => {
    const id = requireUuid(req.params.id, 'id');
    const [row] = await db.delete(pastSets).where(eq(pastSets.id, id)).returning();
    if (!row) notFound('Set not found');
    await audit(db, { actorUserId: req.staff!.userId, action: 'set.delete', targetType: 'set', targetId: id, details: { title: row.title } });
    res.json({ ok: true });
  })
);

export default router;
