/**
 * Validation for event fields edited from the admin console. Fields are grouped by the
 * permission needed to change them, so one PATCH can't smuggle a fee change past a
 * user who may only edit page content.
 */
import type { NewEvent } from '../../../lib/db/schema.types';
import type { FaqItem, LineupItem } from '../../../lib/db/schema';
import type { Permission } from '../auth/permissions';
import { badRequest } from '../lib/http';

type Out = Partial<NewEvent>;

export function optString(v: unknown, field: string, max: number): string | null | undefined {
  if (v === undefined) return undefined;
  if (v === null || v === '') return null;
  if (typeof v !== 'string') badRequest(`${field} must be a string`);
  const t = v.trim();
  if (t.length > max) badRequest(`${field} must be at most ${max} characters`);
  return t || null;
}

export function optUrl(v: unknown, field: string, httpsOnly = false): string | null | undefined {
  const s = optString(v, field, 2048);
  if (s == null) return s;
  let u: URL;
  try {
    u = new URL(s);
  } catch {
    badRequest(`${field} must be a valid URL`);
  }
  if (httpsOnly ? u.protocol !== 'https:' : !['http:', 'https:'].includes(u.protocol)) {
    badRequest(`${field} must be an ${httpsOnly ? 'https' : 'http(s)'} URL`);
  }
  return s;
}

export function optDate(v: unknown, field: string): Date | null | undefined {
  if (v === undefined) return undefined;
  if (v === null || v === '') return null;
  const d = new Date(v as string);
  if (typeof v !== 'string' || isNaN(d.getTime())) badRequest(`${field} must be an ISO date-time`);
  return d;
}

export function optInt(v: unknown, field: string, min: number, max = 2_000_000_000): number | null | undefined {
  if (v === undefined) return undefined;
  if (v === null || v === '') return null;
  const n = typeof v === 'string' ? Number(v) : v;
  if (typeof n !== 'number' || !Number.isInteger(n) || n < min || n > max) {
    badRequest(`${field} must be a whole number between ${min} and ${max}`);
  }
  return n;
}

export function optBool(v: unknown, field: string): boolean | undefined {
  if (v === undefined) return undefined;
  if (typeof v !== 'boolean') badRequest(`${field} must be true or false`);
  return v;
}

export function optEnum<T extends string>(v: unknown, field: string, values: readonly T[]): T | undefined {
  if (v === undefined) return undefined;
  if (typeof v !== 'string' || !values.includes(v as T)) badRequest(`${field} must be one of: ${values.join(', ')}`);
  return v as T;
}

function parseList<T>(v: unknown, field: string, max: number, item: (x: unknown, i: number) => T): T[] | undefined {
  if (v === undefined) return undefined;
  if (v === null) return [];
  if (!Array.isArray(v)) badRequest(`${field} must be a list`);
  if (v.length > max) badRequest(`${field} can have at most ${max} entries`);
  return v.map(item);
}

const obj = (x: unknown, field: string) => {
  if (!x || typeof x !== 'object' || Array.isArray(x)) badRequest(`${field} entries must be objects`);
  return x as Record<string, unknown>;
};

export const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export function slugify(title: string): string {
  const s = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 100)
    .replace(/-+$/g, '');
  return s || 'event';
}

export const ARTWORK_TREATMENTS = ['original', 'grain', 'halftone', 'heatmap', 'dithering'] as const;
export const EVENT_STATUSES = ['draft', 'published', 'ended'] as const;

/** Which permission each editable field needs. Anything not listed is ignored. */
export const FIELD_PERMISSION: Record<string, Permission> = {
  // Details
  title: 'events.update',
  slug: 'events.update',
  status: 'events.update',
  isFeatured: 'events.update',
  shortDescription: 'events.update',
  description: 'events.update',
  eventDate: 'events.update',
  doorsOpenAt: 'events.update',
  startsAt: 'events.update',
  endsAt: 'events.update',
  // Venue
  venue: 'events.update',
  location: 'events.update',
  address: 'events.update',
  city: 'events.update',
  mapsUrl: 'events.update',
  // Page content
  lineup: 'events.update',
  thingsToKnow: 'events.update',
  faqs: 'events.update',
  ageLimit: 'events.update',
  dressCode: 'events.update',
  terms: 'events.update',
  // Media
  backgroundImageUrl: 'events.update',
  heroMobileImageUrl: 'events.update',
  artworkTreatment: 'events.update',
  ticketVisualUrl: 'events.update',
  // Sales settings
  salesOpenAt: 'tickets.manage',
  salesCloseAt: 'tickets.manage',
  isTicketingClosed: 'tickets.manage',
  capacity: 'tickets.manage',
  fewLeftThreshold: 'tickets.manage',
  // Fees and GST
  feeType: 'payments.manage',
  feeValue: 'payments.manage',
  feeApplies: 'payments.manage',
  gstRateBp: 'payments.manage',
  gstAppliesTo: 'payments.manage',
  priceDisplay: 'payments.manage',
};

export const SALES_FIELDS = new Set(['salesOpenAt', 'salesCloseAt', 'isTicketingClosed', 'capacity', 'fewLeftThreshold']);
export const FEE_FIELDS = new Set(['feeType', 'feeValue', 'feeApplies', 'gstRateBp', 'gstAppliesTo', 'priceDisplay']);

/** Validates every known field present in `body`. Unknown fields are ignored. */
export function parseEventInput(body: Record<string, unknown>): Out {
  const out: Out = {};
  const set = <K extends keyof NewEvent>(k: K, v: NewEvent[K] | undefined) => {
    if (v !== undefined) out[k] = v;
  };

  if (body.title !== undefined) {
    const t = optString(body.title, 'title', 200);
    if (!t) badRequest('Title cannot be empty');
    out.title = t;
  }
  if (body.slug !== undefined) {
    const s = optString(body.slug, 'slug', 120);
    if (!s || !SLUG_RE.test(s)) badRequest('URL slug may use lower-case letters, numbers and single hyphens only');
    out.slug = s;
  }
  set('status', optEnum(body.status, 'status', EVENT_STATUSES));
  set('isFeatured', optBool(body.isFeatured, 'isFeatured'));
  set('shortDescription', optString(body.shortDescription, 'shortDescription', 160));
  set('description', optString(body.description, 'about', 20000));
  const eventDate = optDate(body.eventDate, 'eventDate');
  if (eventDate === null) badRequest('Event date cannot be empty');
  set('eventDate', eventDate);
  set('doorsOpenAt', optDate(body.doorsOpenAt, 'doorsOpenAt'));
  set('startsAt', optDate(body.startsAt, 'startsAt'));
  set('endsAt', optDate(body.endsAt, 'endsAt'));

  set('venue', optString(body.venue, 'venue', 200));
  set('location', optString(body.location, 'area', 200));
  set('address', optString(body.address, 'address', 500));
  set('city', optString(body.city, 'city', 100));
  set('mapsUrl', optUrl(body.mapsUrl, 'mapsUrl'));

  set(
    'lineup',
    parseList<LineupItem>(body.lineup, 'lineup', 50, (x) => {
      const o = obj(x, 'lineup');
      const name = optString(o.name, 'lineup name', 100);
      if (!name) badRequest('Every lineup entry needs a name');
      return {
        name,
        role: optString(o.role, 'lineup role', 100) ?? null,
        setTime: optString(o.setTime, 'lineup set time', 50) ?? null,
        link: optUrl(o.link, 'lineup link') ?? null,
      };
    })
  );
  set(
    'thingsToKnow',
    parseList<string>(body.thingsToKnow, 'thingsToKnow', 30, (x) => {
      const t = optString(x, 'things to know', 300);
      if (!t) badRequest('"Things to know" entries cannot be empty');
      return t;
    })
  );
  set(
    'faqs',
    parseList<FaqItem>(body.faqs, 'faqs', 50, (x) => {
      const o = obj(x, 'faqs');
      const question = optString(o.question, 'FAQ question', 300);
      const answer = optString(o.answer, 'FAQ answer', 3000);
      if (!question || !answer) badRequest('Every FAQ needs a question and an answer');
      return { question, answer };
    })
  );
  set('ageLimit', optString(body.ageLimit, 'ageLimit', 20));
  set('dressCode', optString(body.dressCode, 'dressCode', 200));
  set('terms', optString(body.terms, 'terms', 20000));

  set('backgroundImageUrl', optUrl(body.backgroundImageUrl, 'hero artwork', true));
  set('heroMobileImageUrl', optUrl(body.heroMobileImageUrl, 'mobile hero artwork', true));
  set('artworkTreatment', optEnum(body.artworkTreatment, 'artworkTreatment', ARTWORK_TREATMENTS));
  set('ticketVisualUrl', optUrl(body.ticketVisualUrl, 'ticket visual', true));

  set('salesOpenAt', optDate(body.salesOpenAt, 'salesOpenAt'));
  set('salesCloseAt', optDate(body.salesCloseAt, 'salesCloseAt'));
  set('isTicketingClosed', optBool(body.isTicketingClosed, 'isTicketingClosed'));
  set('capacity', optInt(body.capacity, 'capacity', 0, 1_000_000));
  set('fewLeftThreshold', optInt(body.fewLeftThreshold, 'fewLeftThreshold', 0, 1_000_000));

  set('feeType', optEnum(body.feeType, 'feeType', ['none', 'flat', 'percent'] as const));
  const feeValue = optInt(body.feeValue, 'feeValue', 0, 100_000_000);
  if (feeValue === null) out.feeValue = 0;
  else set('feeValue', feeValue);
  set('feeApplies', optEnum(body.feeApplies, 'feeApplies', ['per_pass', 'per_order'] as const));
  const gst = optInt(body.gstRateBp, 'gstRateBp', 0, 10000);
  if (gst === null) out.gstRateBp = 0;
  else set('gstRateBp', gst);
  set('gstAppliesTo', optEnum(body.gstAppliesTo, 'gstAppliesTo', ['fee', 'ticket_and_fee'] as const));
  set('priceDisplay', optEnum(body.priceDisplay, 'priceDisplay', ['separate', 'included'] as const));
  return out;
}

/** Cross-field checks against the merged (before + changes) event. */
export function validateMergedEvent(e: {
  eventDate: Date;
  doorsOpenAt: Date | null;
  startsAt: Date | null;
  endsAt: Date | null;
  salesOpenAt: Date | null;
  salesCloseAt: Date | null;
  feeType: string;
  feeValue: number;
}) {
  if (e.endsAt && e.startsAt && e.endsAt <= e.startsAt) badRequest('"Ends at" must be after the start time');
  if (e.endsAt && e.endsAt <= e.eventDate && !e.startsAt) badRequest('"Ends at" must be after the event date');
  if (e.doorsOpenAt && e.startsAt && e.doorsOpenAt > e.startsAt) badRequest('Doors must open before the start time');
  if (e.salesOpenAt && e.salesCloseAt && e.salesCloseAt <= e.salesOpenAt) badRequest('Sales must close after they open');
  if (e.feeType === 'percent' && e.feeValue > 10000) badRequest('A percentage fee cannot exceed 100%');
}

/** e.g. "Doors 4 PM · Starts 6 PM" in IST — keeps the old customer pages' time line in step. */
export function timeDisplayFor(doors: Date | null, starts: Date | null): string | null {
  const fmt = (d: Date) =>
    d.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'Asia/Kolkata' })
      .replace(':00', '')
      .toUpperCase();
  const parts = [doors ? `Doors ${fmt(doors)}` : null, starts ? `Starts ${fmt(starts)}` : null].filter(Boolean);
  return parts.length ? parts.join(' · ').slice(0, 50) : null;
}
