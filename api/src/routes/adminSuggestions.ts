/**
 * GET /admin/suggestions — values for the admin's "type or pick" fields: defaults plus
 * everything already used on events, de-duplicated (case-insensitive) and sorted A–Z.
 * HMO admin only (events.create), since it reads across all events.
 */
import { Router } from 'express';
import { sql } from 'drizzle-orm';
import { db } from '../../../lib/db';
import { requirePermission } from '../middleware/auth';
import { ah } from '../lib/http';

const router = Router();

/** Edit these to change the built-in suggestions. */
const DEFAULTS = {
  artists: ['Elli', 'G', 'Maharishi', 'Ted'],
  ageLimits: ['18+', '21+'],
  cities: ['Bangalore'],
  stageNames: ['Early bird', 'Phase 1', 'Phase 2', 'Final release'],
  ticketNames: ['General admission', 'Group of 3', 'Group of 5'],
  optionNames: ['À la carte', 'Unlimited'],
};

function merge(...lists: (string | null | undefined)[][]): string[] {
  const seen = new Map<string, string>();
  for (const list of lists) {
    for (const v of list) {
      const t = (v ?? '').trim();
      if (t && !seen.has(t.toLowerCase())) seen.set(t.toLowerCase(), t);
    }
  }
  return [...seen.values()].sort((a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' }));
}

const col = async (q: ReturnType<typeof sql>) => (await db.execute(q)).map((r) => (r as { v: string | null }).v);

router.get(
  '/suggestions',
  requirePermission('events.create'),
  ah(async (_req, res) => {
    const [artists, setTimes, venues, locations, cities, ageLimits, faqQuestions, stageNames, ticketNames, optionNames, ticketDescriptions, optionDescriptions, faqRows] = await Promise.all([
      col(sql`SELECT DISTINCT trim(l->>'name') AS v FROM events, jsonb_array_elements(lineup) l`),
      col(sql`SELECT DISTINCT trim(l->>'setTime') AS v FROM events, jsonb_array_elements(lineup) l`),
      col(sql`SELECT DISTINCT trim(venue) AS v FROM events`),
      col(sql`SELECT DISTINCT trim(location) AS v FROM events`),
      col(sql`SELECT DISTINCT trim(city) AS v FROM events`),
      col(sql`SELECT DISTINCT trim(age_limit) AS v FROM events`),
      col(sql`SELECT DISTINCT trim(f->>'question') AS v FROM events, jsonb_array_elements(faqs) f`),
      col(sql`SELECT DISTINCT trim(name) AS v FROM ticket_stages`),
      col(sql`SELECT DISTINCT trim(name) AS v FROM ticket_packages`),
      col(sql`SELECT DISTINCT trim(name) AS v FROM ticket_types`),
      col(sql`SELECT DISTINCT trim(description) AS v FROM ticket_packages`),
      col(sql`SELECT DISTINCT trim(description) AS v FROM ticket_types`),
      // Most recent answer for each question, so picking a past question can fill its answer.
      db.execute(sql`SELECT DISTINCT ON (lower(trim(f->>'question'))) trim(f->>'question') AS q, f->>'answer' AS a
                     FROM events, jsonb_array_elements(faqs) f ORDER BY lower(trim(f->>'question')), events.created_at DESC`),
    ]);
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      artists: merge(DEFAULTS.artists, artists),
      setTimes: merge(setTimes),
      venues: merge(venues),
      locations: merge(locations),
      cities: merge(DEFAULTS.cities, cities),
      ageLimits: merge(DEFAULTS.ageLimits, ageLimits),
      faqQuestions: merge(faqQuestions),
      stageNames: merge(DEFAULTS.stageNames, stageNames),
      ticketNames: merge(DEFAULTS.ticketNames, ticketNames),
      optionNames: merge(DEFAULTS.optionNames, optionNames),
      ticketDescriptions: merge(ticketDescriptions),
      optionDescriptions: merge(optionDescriptions),
      faqAnswers: Object.fromEntries(faqRows.map((r) => [(r as { q: string }).q, (r as { a: string }).a])),
    });
  })
);

export default router;
