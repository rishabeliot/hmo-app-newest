/** GET /sets — the home page's "Past events" list (visible sets, in admin order). Public. */
import { Router } from 'express';
import { asc, eq } from 'drizzle-orm';
import { db } from '../../../lib/db';
import { pastSets } from '../../../lib/db/schema';
import { ah } from '../lib/http';
import { youtubeThumbnail } from '../services/youtube';

const router = Router();

router.get(
  '/',
  ah(async (_req, res) => {
    const rows = await db
      .select()
      .from(pastSets)
      .where(eq(pastSets.isVisible, true))
      .orderBy(asc(pastSets.sortOrder), asc(pastSets.createdAt));
    res.json({
      sets: rows.map((s) => ({
        id: s.id,
        title: s.title,
        subtitle: s.subtitle,
        youtubeUrl: s.youtubeUrl,
        videoId: s.youtubeVideoId,
        thumbnailUrl: s.thumbnailUrl || youtubeThumbnail(s.youtubeVideoId),
      })),
    });
  })
);

export default router;
