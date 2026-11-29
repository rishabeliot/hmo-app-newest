/* eslint-disable @typescript-eslint/no-explicit-any -- demo data store, loosely typed on purpose */
/**
 * Demo data: seeded sample events, tickets, bookings and team, saved per browser in
 * localStorage so every tester gets their own copy. No real customer data, ever.
 */
import type { AdminEvent } from "../_components/event/types";

export type DUser = { id: string; email: string; name: string | null; phone: string | null; platformRole: "user" | "hmo_admin" };
export type DEvent = AdminEvent & { createdAt: string; isUpcoming: boolean };
export type DPhase = {
  id: string; eventId: string; name: string; sortOrder: number; startsAt: string | null; endsAt: string | null;
  status: "open" | "closed"; passCap: number | null; autoOpenNext: boolean; autoAdvancedAt: string | null; createdAt: string;
};
export type DOption = {
  id: string; eventId: string; phaseId: string; name: string; description: string | null; peoplePerPass: number;
  pricePaise: number; quantity: number | null; entryFrom: string | null; entryUntil: string | null;
  minPerOrder: number | null; maxPerOrder: number | null; sortOrder: number; visibility: "visible" | "hidden";
  status: "open" | "closed"; createdAt: string;
};
export type DOrder = {
  id: string; eventId: string; userId: string; status: "pending" | "confirmed" | "cancelled" | "expired";
  source: "online" | "manual"; paymentMode: string; subtotalPaise: number; feePaise: number; gstPaise: number;
  totalPaise: number; holdExpiresAt: string | null; note: string | null; createdBy: string | null; createdAt: string;
};
export type DItem = {
  id: string; orderId: string; ticketOptionId: string | null; phaseId: string | null; optionName: string; passes: number;
  peoplePerPass: number; unitPricePaise: number; unitFeePaise: number; unitGstPaise: number;
  entryFrom: string | null; entryUntil: string | null;
};
export type DTicket = {
  id: string; eventId: string; userId: string; orderId: string; orderItemId: string;
  status: "pending" | "confirmed" | "cancelled"; quantity: number; admittedCount: number;
};
export type DSet = {
  id: string; eventId: string; title: string; artist: string | null; youtubeUrl: string | null; audioUrl: string | null;
  durationSeconds: number | null; thumbnailTreatment: string; sortOrder: number; isPublished: boolean; createdAt: string;
};
export type DNotify = { id: string; eventId: string; name: string | null; email: string; phone: string | null; createdAt: string };
export type DStaff = {
  id: string; userId: string; eventId: string; role: "partner" | "bouncer"; invitedBy: string | null;
  createdAt: string; expiresAt: string | null; revokedAt: string | null;
};
export type DInvite = {
  id: string; eventId: string; role: "partner" | "bouncer"; email: string; invitedBy: string; createdAt: string;
  inviteExpiresAt: string; accessExpiresAt: string | null; acceptedAt: string | null; revokedAt: string | null;
};
export type DAudit = { id: string; actorUserId: string | null; action: string; eventId: string | null; targetType: string | null; targetId: string | null; details: any; createdAt: string };
export type DAdmission = { id: string; ticketId: string; eventId: string; quantity: number; admittedBy: string; method: string; createdAt: string };

export type DemoState = {
  v: number;
  users: DUser[];
  events: DEvent[];
  phases: DPhase[];
  options: DOption[];
  orders: DOrder[];
  items: DItem[];
  tickets: DTicket[];
  admissions: DAdmission[];
  sets: DSet[];
  notify: DNotify[];
  staff: DStaff[];
  invites: DInvite[];
  audit: DAudit[];
  session: { userId: string } | null;
};

const KEY = "hmo_admin_demo_v1";
const VERSION = 1;

export const uid = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : "xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx".replace(/x/g, () => Math.floor(Math.random() * 16).toString(16));

const iso = (d: Date) => d.toISOString();
const days = (n: number) => new Date(Date.now() + n * 864e5);
const at = (d: Date, h: number, m = 0) => {
  const x = new Date(d);
  x.setHours(h, m, 0, 0);
  return x;
};

export function blankEvent(p: Partial<DEvent> & { id: string; title: string; slug: string; eventDate: string }): DEvent {
  return {
    status: "draft",
    isFeatured: false,
    isUpcoming: false,
    shortDescription: null,
    description: null,
    doorsOpenAt: null,
    startsAt: null,
    endsAt: null,
    venue: null,
    location: null,
    address: null,
    city: null,
    mapsUrl: null,
    lineup: [],
    thingsToKnow: [],
    faqs: [],
    ageLimit: null,
    dressCode: null,
    terms: null,
    salesOpenAt: null,
    salesCloseAt: null,
    isTicketingClosed: false,
    capacity: null,
    fewLeftThreshold: null,
    feeType: "none",
    feeValue: 0,
    feeApplies: "per_pass",
    gstRateBp: 0,
    gstAppliesTo: "fee",
    priceDisplay: "separate",
    backgroundImageUrl: null,
    heroMobileImageUrl: null,
    artworkTreatment: "original",
    ticketVisualUrl: null,
    createdAt: iso(new Date()),
    ...p,
  };
}

function seed(): DemoState {
  const admin: DUser = { id: uid(), email: "admin@demo.hmo", name: "Demo Admin", phone: null, platformRole: "hmo_admin" };
  const partner: DUser = { id: uid(), email: "partner@demo.hmo", name: "Demo Partner", phone: null, platformRole: "user" };
  const bouncer: DUser = { id: uid(), email: "bouncer@demo.hmo", name: "Demo Bouncer", phone: null, platformRole: "user" };
  const names = ["Aarav Sample", "Diya Example", "Kabir Test", "Meera Placeholder", "Rohan Demo", "Isha Mock", "Vihaan Fake", "Anya Dummy"];
  const customers: DUser[] = names.map((n, i) => ({
    id: uid(),
    email: `${n.split(" ")[0].toLowerCase()}@example.test`,
    name: n,
    phone: `+9100000000${10 + i}`,
    platformRole: "user",
  }));

  const night = days(10);
  const ev = blankEvent({
    id: uid(),
    title: "Demo Night",
    slug: "demo-night",
    status: "published",
    isFeatured: true,
    isUpcoming: true,
    shortDescription: "A sample event to try the admin — nothing here is real.",
    description: "This is demo data. Edit anything: details, tickets, fees, lineup. Your changes stay in this browser only.",
    eventDate: iso(at(night, 0)),
    doorsOpenAt: iso(at(night, 16)),
    startsAt: iso(at(night, 18)),
    endsAt: iso(at(night, 23, 30)),
    venue: "Sample Venue",
    location: "Indiranagar, Bengaluru",
    city: "Bengaluru",
    lineup: [
      { name: "DJ Sample", role: "Opening set", setTime: "6 PM", link: null },
      { name: "The Placeholders", role: "Closing set", setTime: "10 PM", link: null },
    ],
    thingsToKnow: ["Government ID required", "No re-entry"],
    faqs: [{ question: "Is there parking?", answer: "Limited street parking nearby." }],
    ageLimit: "18+",
    capacity: 120,
    fewLeftThreshold: 15,
    feeType: "percent",
    feeValue: 500,
    gstRateBp: 1800,
  });
  const past = blankEvent({
    id: uid(),
    title: "Demo Past Session",
    slug: "demo-past-session",
    status: "ended",
    eventDate: iso(at(days(-40), 0)),
    endsAt: iso(at(days(-40), 23)),
    venue: "Sample Venue",
    location: "Indiranagar, Bengaluru",
  });

  const p1: DPhase = { id: uid(), eventId: ev.id, name: "Early bird", sortOrder: 0, startsAt: null, endsAt: null, status: "open", passCap: 60, autoOpenNext: true, autoAdvancedAt: null, createdAt: iso(new Date()) };
  const p2: DPhase = { id: uid(), eventId: ev.id, name: "Phase 2", sortOrder: 1, startsAt: null, endsAt: null, status: "closed", passCap: null, autoOpenNext: false, autoAdvancedAt: null, createdAt: iso(new Date()) };
  const pPast: DPhase = { id: uid(), eventId: past.id, name: "Phase 1", sortOrder: 0, startsAt: null, endsAt: null, status: "closed", passCap: null, autoOpenNext: false, autoAdvancedAt: null, createdAt: iso(new Date()) };
  const opt = (o: Partial<DOption> & { phaseId: string; eventId: string; name: string; pricePaise: number }): DOption => ({
    id: uid(), description: null, peoplePerPass: 1, quantity: null, entryFrom: null, entryUntil: null, minPerOrder: null,
    maxPerOrder: null, sortOrder: 0, visibility: "visible", status: "open", createdAt: iso(new Date()), ...o,
  });
  const single = opt({ eventId: ev.id, phaseId: p1.id, name: "Entry before 6 PM", description: "Valid for entry until 6 PM", pricePaise: 150000, quantity: 50, entryUntil: iso(at(night, 18)), maxPerOrder: 6 });
  const group = opt({ eventId: ev.id, phaseId: p1.id, name: "Group of 3", description: "One QR admits three people", pricePaise: 400000, peoplePerPass: 3, quantity: 10, sortOrder: 1 });
  const regular = opt({ eventId: ev.id, phaseId: p2.id, name: "Regular", pricePaise: 180000 });
  const pastOpt = opt({ eventId: past.id, phaseId: pPast.id, name: "Standard", pricePaise: 175000, status: "closed" });

  const state: DemoState = {
    v: VERSION,
    users: [admin, partner, bouncer, ...customers],
    events: [ev, past],
    phases: [p1, p2, pPast],
    options: [single, group, regular, pastOpt],
    orders: [],
    items: [],
    tickets: [],
    admissions: [],
    sets: [
      { id: uid(), eventId: past.id, title: "Closing set", artist: "The Placeholders", youtubeUrl: "https://www.youtube.com/watch?v=dQw4w9WgXcQ", audioUrl: null, durationSeconds: 3725, thumbnailTreatment: "grain", sortOrder: 0, isPublished: true, createdAt: iso(new Date()) },
    ],
    notify: customers.slice(5).map((c) => ({ id: uid(), eventId: ev.id, name: c.name, email: c.email, phone: c.phone, createdAt: iso(days(-3)) })),
    staff: [
      { id: uid(), userId: partner.id, eventId: ev.id, role: "partner", invitedBy: admin.id, createdAt: iso(days(-5)), expiresAt: null, revokedAt: null },
      { id: uid(), userId: bouncer.id, eventId: ev.id, role: "bouncer", invitedBy: admin.id, createdAt: iso(days(-5)), expiresAt: null, revokedAt: null },
    ],
    invites: [],
    audit: [],
    session: null,
  };

  // Sample bookings: [customer index, option, passes, mode, status, admitted]
  const plan: [number, DOption, number, string, DOrder["status"], number][] = [
    [0, single, 2, "razorpay", "confirmed", 0],
    [1, group, 1, "razorpay", "confirmed", 2],
    [2, single, 1, "razorpay", "confirmed", 1],
    [3, single, 1, "cash", "confirmed", 0],
    [4, group, 1, "complimentary", "confirmed", 0],
    [5, single, 1, "razorpay", "pending", 0],
  ];
  for (const [ci, o, passes, mode, status, admitted] of plan) {
    const comp = mode === "complimentary";
    const unitFee = comp ? 0 : Math.round((o.pricePaise * 500) / 10000);
    const unitGst = comp ? 0 : Math.round((unitFee * 1800) / 10000);
    const unit = comp ? 0 : o.pricePaise;
    const order: DOrder = {
      id: uid(), eventId: ev.id, userId: customers[ci].id, status, source: mode === "razorpay" ? "online" : "manual", paymentMode: mode,
      subtotalPaise: unit * passes, feePaise: unitFee * passes, gstPaise: unitGst * passes, totalPaise: (unit + unitFee + unitGst) * passes,
      holdExpiresAt: null, note: null, createdBy: null, createdAt: iso(days(-ci - 1)),
    };
    const item: DItem = {
      id: uid(), orderId: order.id, ticketOptionId: o.id, phaseId: o.phaseId, optionName: o.name, passes, peoplePerPass: o.peoplePerPass,
      unitPricePaise: unit, unitFeePaise: unitFee, unitGstPaise: unitGst, entryFrom: o.entryFrom, entryUntil: o.entryUntil,
    };
    state.orders.push(order);
    state.items.push(item);
    state.tickets.push({
      id: uid(), eventId: ev.id, userId: customers[ci].id, orderId: order.id, orderItemId: item.id,
      status: status === "confirmed" ? "confirmed" : "pending", quantity: passes * o.peoplePerPass, admittedCount: admitted,
    });
  }
  return state;
}

let cache: DemoState | null = null;

export function loadState(): DemoState {
  if (cache) return cache;
  if (typeof window !== "undefined") {
    try {
      const raw = window.localStorage.getItem(KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as DemoState;
        if (parsed.v === VERSION) return (cache = parsed);
      }
    } catch {
      /* fall through to a fresh seed */
    }
  }
  cache = seed();
  saveState(cache);
  return cache;
}

export function saveState(s: DemoState) {
  cache = s;
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(KEY, JSON.stringify(s));
    } catch {
      /* storage full or blocked: keep in memory */
    }
  }
}

export function resetState() {
  cache = null;
  if (typeof window !== "undefined") window.localStorage.removeItem(KEY);
  return loadState();
}
