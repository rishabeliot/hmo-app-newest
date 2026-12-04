import type { EventFeeSettings } from "@/lib/fees";

/** One act on the event page; any number, in display order. */
export type LineupItem = { name: string; setTime?: string | null };
/** One FAQ on the event page; any number, in display order. */
export type FaqItem = { question: string; answer: string };

/** Event as returned by GET /admin/events/:id (JSON dates are strings). */
export type AdminEvent = EventFeeSettings & {
  id: string;
  title: string;
  slug: string;
  status: "draft" | "published" | "ended";
  isFeatured: boolean;
  description: string | null;
  eventDate: string;
  doorsOpenAt: string | null;
  lastEntryAt: string | null;
  startsAt: string | null;
  endsAt: string | null;
  venue: string | null;
  location: string | null;
  address: string | null;
  city: string | null;
  mapsUrl: string | null;
  lineup: LineupItem[];
  faqs: FaqItem[];
  ageLimit: string | null;
  /** Event-specific terms; empty = the standard terms. */
  terms: string | null;
  salesOpenAt: string | null;
  salesCloseAt: string | null;
  isTicketingClosed: boolean;
  capacity: number | null;
  fewLeftThreshold: number | null;
  /** Portrait poster (1080×1351): event page, home card, checkout. */
  backgroundImageUrl: string | null;
  /** Landscape poster (3120×1200): ticket page. */
  ticketVisualUrl: string | null;
  /** Past events: the full set on YouTube. */
  youtubeUrl: string | null;
};

export type TabProps = {
  event: AdminEvent;
  onSaved: (e: AdminEvent) => void;
  notify: (m: string) => void;
};
