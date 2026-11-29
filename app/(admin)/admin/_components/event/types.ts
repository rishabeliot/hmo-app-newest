import type { FeeConfig } from "@/lib/pricing";

export type LineupItem = { name: string; role?: string | null; setTime?: string | null; link?: string | null };
export type FaqItem = { question: string; answer: string };

/** Event as returned by GET /admin/events/:id (JSON dates are strings). */
export type AdminEvent = FeeConfig & {
  id: string;
  title: string;
  slug: string;
  status: "draft" | "published" | "ended";
  isFeatured: boolean;
  shortDescription: string | null;
  description: string | null;
  eventDate: string;
  doorsOpenAt: string | null;
  startsAt: string | null;
  endsAt: string | null;
  venue: string | null;
  location: string | null;
  address: string | null;
  city: string | null;
  mapsUrl: string | null;
  lineup: LineupItem[];
  thingsToKnow: string[];
  faqs: FaqItem[];
  ageLimit: string | null;
  dressCode: string | null;
  terms: string | null;
  salesOpenAt: string | null;
  salesCloseAt: string | null;
  isTicketingClosed: boolean;
  capacity: number | null;
  fewLeftThreshold: number | null;
  backgroundImageUrl: string | null;
  heroMobileImageUrl: string | null;
  artworkTreatment: "original" | "grain" | "halftone" | "heatmap" | "dithering";
  ticketVisualUrl: string | null;
};

export type TabProps = {
  event: AdminEvent;
  onSaved: (e: AdminEvent) => void;
  notify: (m: string) => void;
};
