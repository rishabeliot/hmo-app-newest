/* eslint-disable @typescript-eslint/no-explicit-any -- request bodies and rows are loosely typed in the demo */
/**
 * In-browser stand-in for the Express admin API (demo mode only).
 *
 * It answers the same /api/admin/* and /api/auth/staff/* calls the admin UI makes, using
 * the real permission matrix, field validation, pricing and availability code, so the
 * demo behaves like the real thing: partners and bouncers are limited the same way,
 * inventory can't be oversold, prices are frozen on bookings, and the scanner admits
 * group passes one chosen number at a time.
 */
import QRCode from "qrcode";
import {
  can,
  effectiveAssignmentExpiry,
  hasAnyStaffAccess,
  permissionsFor,
  permissionToManage,
  PERMISSIONS,
  type Permission,
  type StaffAccess,
} from "@/api/src/auth/permissions";
import { FIELD_PERMISSION, parseEventInput, slugify, validateMergedEvent } from "@/api/src/services/eventInput";
import { HttpError } from "@/api/src/lib/http";
import { computeTicketing, feeConfig, isEventOver, type SoldCounts } from "@/lib/ticketing";
import { NO_FEES, orderTotals } from "@/lib/pricing";
import { DEMO_OTP } from "./config";
import {
  blankEvent,
  loadState,
  saveState,
  uid,
  type DEvent,
  type DemoState,
  type DOption,
  type DPhase,
  type DUser,
} from "./store";

export type MockResult = { status: number; json?: unknown; text?: string; blob?: Blob; headers?: Record<string, string> };

const PAYMENT_MODES = ["razorpay", "cash_div", "cash_ted"];
const fail = (status: number, code: string, error: string, extra: Record<string, unknown> = {}): never => {
  throw new HttpError(status, code, error, extra);
};
const isUuid = (v: unknown): v is string => typeof v === "string" && /^[0-9a-f-]{36}$/i.test(v);
const now = () => new Date();
const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);
const toDate = (v: string | null | undefined) => (v ? new Date(v) : null);

// ─── Session and permissions ─────────────────────────────────────────────────

function access(s: DemoState): StaffAccess | null {
  if (!s.session) return null;
  const user = s.users.find((u) => u.id === s.session!.userId);
  if (!user) return null;
  const assignments = s.staff
    .filter((a) => a.userId === user.id && !a.revokedAt)
    .map((a) => {
      const ev = s.events.find((e) => e.id === a.eventId)!;
      const expiresAt = effectiveAssignmentExpiry({ role: a.role, expiresAt: toDate(a.expiresAt) }, { eventDate: new Date(ev.eventDate), endsAt: toDate(ev.endsAt) });
      return { id: a.id, eventId: a.eventId, role: a.role, expiresAt, eventTitle: ev.title, eventDate: new Date(ev.eventDate) };
    })
    .filter((a) => !a.expiresAt || a.expiresAt > now());
  const acc: StaffAccess = { userId: user.id, email: user.email, name: user.name, platformRole: user.platformRole, assignments };
  return hasAnyStaffAccess(acc) ? acc : null;
}

function requireAccess(s: DemoState): StaffAccess {
  return access(s) ?? fail(401, "unauthenticated", "Team login required");
}

function need(acc: StaffAccess, p: Permission, eventId?: string | null) {
  if (!can(acc, p, eventId)) fail(403, "forbidden", "You do not have permission to do this");
}

export function demoMe() {
  const s = loadState();
  const acc = access(s);
  if (!acc) return null;
  return meJson(acc);
}

function meJson(acc: StaffAccess) {
  return {
    user: { id: acc.userId, email: acc.email, name: acc.name },
    platformRole: acc.platformRole,
    platformPermissions: PERMISSIONS.filter((p) => can(acc, p)),
    assignments: acc.assignments.map((a) => ({
      assignmentId: a.id,
      eventId: a.eventId,
      eventTitle: a.eventTitle,
      eventDate: a.eventDate.toISOString(),
      role: a.role,
      expiresAt: iso(a.expiresAt),
      permissions: permissionsFor(acc, a.eventId),
    })),
  };
}

function audit(s: DemoState, actor: string | null, action: string, eventId: string | null, targetType: string | null, targetId: string | null, details: any = {}) {
  s.audit.unshift({ id: uid(), actorUserId: actor, action, eventId, targetType, targetId, details, createdAt: now().toISOString() });
  if (s.audit.length > 500) s.audit.length = 500;
}

// ─── Availability (same computation as the API) ──────────────────────────────

const eventRow = (e: DEvent) =>
  ({
    ...e,
    eventDate: new Date(e.eventDate),
    endsAt: toDate(e.endsAt),
    doorsOpenAt: toDate(e.doorsOpenAt),
    startsAt: toDate(e.startsAt),
    salesOpenAt: toDate(e.salesOpenAt),
    salesCloseAt: toDate(e.salesCloseAt),
    createdAt: new Date(e.createdAt),
  }) as any;
const phaseRow = (p: DPhase) => ({ ...p, startsAt: toDate(p.startsAt), endsAt: toDate(p.endsAt), autoAdvancedAt: toDate(p.autoAdvancedAt), createdAt: new Date(p.createdAt) }) as any;
const optionRow = (o: DOption) => ({ ...o, entryFrom: toDate(o.entryFrom), entryUntil: toDate(o.entryUntil), createdAt: new Date(o.createdAt) }) as any;

function sold(s: DemoState, eventId: string): SoldCounts {
  const byOption = new Map<string, { passes: number; people: number }>();
  let people = 0;
  for (const o of s.orders) {
    if (o.eventId !== eventId) continue;
    const counts = o.status === "confirmed" || (o.status === "pending" && o.holdExpiresAt && new Date(o.holdExpiresAt) > now());
    if (!counts) continue;
    for (const it of s.items.filter((i) => i.orderId === o.id)) {
      const n = it.passes * it.peoplePerPass;
      people += n;
      if (it.ticketOptionId) {
        const cur = byOption.get(it.ticketOptionId) ?? { passes: 0, people: 0 };
        byOption.set(it.ticketOptionId, { passes: cur.passes + it.passes, people: cur.people + n });
      }
    }
  }
  return { byOption, people };
}

function view(s: DemoState, eventId: string) {
  const ev = s.events.find((e) => e.id === eventId) ?? fail(404, "not_found", "Event not found");
  const phases = s.phases.filter((p) => p.eventId === eventId).sort((a, b) => a.sortOrder - b.sortOrder || a.createdAt.localeCompare(b.createdAt));
  const options = s.options.filter((o) => o.eventId === eventId).sort((a, b) => a.sortOrder - b.sortOrder || a.createdAt.localeCompare(b.createdAt));
  return computeTicketing(eventRow(ev), phases.map(phaseRow), options.map(optionRow), sold(s, eventId));
}

function advancePhases(s: DemoState, eventId: string) {
  const v = view(s, eventId);
  v.phases.forEach((p, i) => {
    if (!p.autoOpenNext || p.autoAdvancedAt || !["sold_out", "ended"].includes(p.state)) return;
    const stored = s.phases.find((x) => x.id === p.id)!;
    stored.autoAdvancedAt = now().toISOString();
    const next = v.phases[i + 1];
    if (next && next.status === "closed") s.phases.find((x) => x.id === next.id)!.status = "open";
    audit(s, null, "phase.auto_opened", eventId, "ticket_phase", next?.id ?? p.id, { trigger_phase_id: p.id, reason: p.state });
  });
}

const json = (x: unknown) => JSON.parse(JSON.stringify(x));
const customers = (s: DemoState) => new Set(s.users.filter((u) => u.platformRole === "user").map((u) => u.id));

function csv(header: string[], rows: unknown[][]) {
  const cell = (v: unknown) => {
    let t = v == null ? "" : String(v);
    if (/^[=+\-@\t\r]/.test(t)) t = `'${t}`;
    return `"${t.replace(/"/g, '""')}"`;
  };
  return [header.map(cell).join(","), ...rows.map((r) => r.map(cell).join(","))].join("\n");
}

// ─── Route table ─────────────────────────────────────────────────────────────

type Ctx = { s: DemoState; body: any; query: URLSearchParams; params: string[] };
type Handler = (c: Ctx) => MockResult | Promise<MockResult>;
const routes: [string, RegExp, Handler][] = [];
const on = (method: string, pattern: string, h: Handler) =>
  routes.push([method, new RegExp("^" + pattern.replace(/:[a-zA-Z]+/g, "([^/]+)") + "$"), h]);
const ok = (x: unknown, status = 200): MockResult => ({ status, json: x });

// Auth
on("POST", "/api/auth/staff/send-otp", ({ body }) => {
  if (typeof body?.email !== "string" || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(body.email)) fail(400, "bad_request", "A valid email address is required");
  return ok({ message: `Demo: no email is sent — use code ${DEMO_OTP}.` });
});

on("POST", "/api/auth/staff/verify-otp", ({ s, body }) => {
  const email = String(body?.email ?? "").trim().toLowerCase();
  if (body?.otp !== DEMO_OTP) fail(401, "invalid_otp", `Invalid code. In the demo the code is ${DEMO_OTP}.`);
  const invites = s.invites.filter((i) => i.email === email && !i.acceptedAt && !i.revokedAt && new Date(i.inviteExpiresAt) > now());
  let user = s.users.find((u) => u.email === email);
  if (!user && invites.length) {
    user = { id: uid(), email, name: null, phone: null, platformRole: "user" };
    s.users.push(user);
  }
  for (const inv of invites) {
    s.staff.filter((a) => a.userId === user!.id && a.eventId === inv.eventId && !a.revokedAt).forEach((a) => (a.revokedAt = now().toISOString()));
    const a = { id: uid(), userId: user!.id, eventId: inv.eventId, role: inv.role, invitedBy: inv.invitedBy, createdAt: now().toISOString(), expiresAt: inv.accessExpiresAt, revokedAt: null };
    s.staff.push(a);
    inv.acceptedAt = now().toISOString();
    audit(s, user!.id, "staff.invitation_accepted", inv.eventId, "event_staff", a.id, { role: inv.role });
  }
  if (!user) fail(403, "no_staff_access", "This account doesn't have team access. Try admin@demo.hmo, partner@demo.hmo or bouncer@demo.hmo.");
  s.session = { userId: user!.id };
  if (!access(s)) {
    s.session = null;
    fail(403, "no_staff_access", "This account doesn't have team access (no live role).");
  }
  return ok({ ok: true, platform_role: user!.platformRole });
});

on("POST", "/api/auth/staff/logout", ({ s }) => {
  s.session = null;
  return ok({ ok: true });
});

// Session
on("GET", "/api/admin/me", ({ s }) => ok(meJson(requireAccess(s))));
on("GET", "/api/admin/authz", ({ s, query }) => {
  const acc = requireAccess(s);
  need(acc, query.get("permission") as Permission, query.get("event_id"));
  return { status: 204 };
});
on("POST", "/api/admin/me/logout-all", ({ s }) => {
  s.session = null;
  return ok({ ok: true });
});

// Events
const summary = (e: DEvent) => ({
  id: e.id, title: e.title, slug: e.slug, status: e.status, isFeatured: e.isFeatured, eventDate: e.eventDate,
  endsAt: e.endsAt, venue: e.venue, isTicketingClosed: e.isTicketingClosed, isUpcoming: e.isFeatured,
});
on("GET", "/api/admin/events", ({ s }) => {
  const acc = requireAccess(s);
  const list = can(acc, "events.read_all") ? s.events : s.events.filter((e) => can(acc, "events.read_assigned", e.id));
  return ok({ events: [...list].sort((a, b) => b.eventDate.localeCompare(a.eventDate)).map(summary) });
});

function applyEventInput(s: DemoState, ev: DEvent, input: Record<string, any>) {
  for (const [k, v] of Object.entries(input)) (ev as any)[k] = v instanceof Date ? v.toISOString() : v;
  if (input.isFeatured) s.events.forEach((e) => e.id !== ev.id && (e.isFeatured = false));
  ev.isUpcoming = ev.isFeatured;
}

on("POST", "/api/admin/events", ({ s, body }) => {
  const acc = requireAccess(s);
  need(acc, "events.create");
  const input = parseEventInput(body ?? {}) as Record<string, any>;
  if (!input.title || !input.eventDate) fail(400, "bad_request", "Title and event date are required");
  const base = input.slug ?? slugify(input.title);
  let slug = base;
  for (let i = 2; s.events.some((e) => e.slug === slug); i++) slug = `${base}-${i}`;
  const ev = blankEvent({ id: uid(), title: input.title, slug, eventDate: input.eventDate.toISOString() });
  applyEventInput(s, ev, { ...input, slug });
  s.events.push(ev);
  audit(s, acc.userId, "event.create", ev.id, "event", ev.id, { title: ev.title, slug });
  return ok({ event: ev }, 201);
});

on("GET", "/api/admin/events/:id", ({ s, params: [id] }) => {
  const acc = requireAccess(s);
  need(acc, "events.read_assigned", id);
  const ev = s.events.find((e) => e.id === id) ?? fail(404, "not_found", "Event not found");
  return ok({
    event: ev,
    effectiveStatus: ev.status === "published" && isEventOver(eventRow(ev)) ? "ended" : ev.status,
    permissions: permissionsFor(acc, id),
    role: acc.platformRole === "hmo_admin" ? "hmo_admin" : acc.assignments.find((a) => a.eventId === id)?.role,
    paymentModes: PAYMENT_MODES,
  });
});

on("PATCH", "/api/admin/events/:id", ({ s, body, params: [id] }) => {
  const acc = requireAccess(s);
  need(acc, "events.read_assigned", id);
  const ev = s.events.find((e) => e.id === id) ?? fail(404, "not_found", "Event not found");
  const input = parseEventInput(body ?? {}) as Record<string, any>;
  const fields = Object.keys(input);
  if (!fields.length) fail(400, "bad_request", "No editable fields supplied");
  for (const p of new Set(fields.map((f) => FIELD_PERMISSION[f]))) need(acc, p, id);
  validateMergedEvent({ ...eventRow(ev), ...input });
  if (input.slug && input.slug !== ev.slug && s.events.some((e) => e.slug === input.slug)) fail(409, "slug_taken", "Another event already uses this URL slug");
  if (input.capacity != null && input.capacity < sold(s, id).people) fail(409, "below_sold", `Capacity can't be lower than the ${sold(s, id).people} people already booked`);
  const before = { ...ev };
  applyEventInput(s, ev, input);
  const changes = Object.fromEntries(fields.filter((k) => JSON.stringify((before as any)[k]) !== JSON.stringify((ev as any)[k])).map((k) => [k, { from: (before as any)[k], to: (ev as any)[k] }]));
  if (Object.keys(changes).length) audit(s, acc.userId, "event.update", id, "event", id, { changes });
  return ok({ event: ev });
});

on("PATCH", "/api/admin/events/:id/ticketing", ({ s, body, params: [id] }) => {
  const acc = requireAccess(s);
  need(acc, "tickets.manage", id);
  const ev = s.events.find((e) => e.id === id)!;
  ev.isTicketingClosed = !!body?.is_ticketing_closed;
  audit(s, acc.userId, "event.ticketing_changed", id, "event", id, { to: ev.isTicketingClosed ? "closed" : "open" });
  return ok({ ok: true });
});

// Stats
on("GET", "/api/admin/events/:id/stats", ({ s, params: [id] }) => {
  const acc = requireAccess(s);
  need(acc, "analytics.read", id);
  const cust = customers(s);
  const orders = s.orders.filter((o) => o.eventId === id && o.status === "confirmed" && cust.has(o.userId));
  const sum = (f: (o: (typeof orders)[number]) => number) => orders.reduce((a, o) => a + f(o), 0);
  const items = s.items.filter((i) => orders.some((o) => o.id === i.orderId));
  const ev = s.events.find((e) => e.id === id)!;
  return ok({
    stats: {
      total_booked: orders.length,
      total_revenue: sum((o) => o.totalPaise),
      ticket_revenue: sum((o) => o.subtotalPaise),
      fee_revenue: sum((o) => o.feePaise),
      gst_collected: sum((o) => o.gstPaise),
      revenue_razorpay: sum((o) => (o.paymentMode === "razorpay" ? o.totalPaise : 0)),
      revenue_cash: sum((o) => (o.paymentMode === "cash" ? o.totalPaise : 0)),
      revenue_upi: sum((o) => (o.paymentMode === "upi" ? o.totalPaise : 0)),
      complimentary_bookings: orders.filter((o) => o.paymentMode === "complimentary").length,
      passes_sold: items.reduce((a, i) => a + i.passes, 0),
      people_booked: items.reduce((a, i) => a + i.passes * i.peoplePerPass, 0),
      capacity: ev.capacity,
      ...entry(s, id),
    },
  });
});

function entry(s: DemoState, id: string) {
  const cust = customers(s);
  const tickets = s.tickets.filter((t) => t.eventId === id && t.status === "confirmed" && cust.has(t.userId));
  const total = tickets.reduce((a, t) => a + t.quantity, 0);
  const admitted = tickets.reduce((a, t) => a + t.admittedCount, 0);
  return { confirmed_tickets: tickets.length, total_entries: total, admitted_entries: admitted, remaining_entries: total - admitted };
}

// Ticketing
on("GET", "/api/admin/events/:id/ticketing", ({ s, params: [id] }) => {
  const acc = requireAccess(s);
  need(acc, "events.read_assigned", id);
  advancePhases(s, id);
  const v = view(s, id);
  const e = v.event;
  return ok(
    json({
      state: v.state, peopleSold: v.peopleSold, capacity: e.capacity, capacityRemaining: v.capacityRemaining, fewLeft: v.fewLeft,
      startingPrice: v.startingPrice,
      sales: { salesOpenAt: e.salesOpenAt, salesCloseAt: e.salesCloseAt, isTicketingClosed: e.isTicketingClosed, capacity: e.capacity, fewLeftThreshold: e.fewLeftThreshold },
      fees: feeConfig(e),
      phases: v.phases,
    })
  );
});

const str = (v: unknown, max: number) => (v == null || v === "" ? null : String(v).trim().slice(0, max));
const int = (v: unknown, field: string) => {
  if (v == null || v === "") return null;
  if (typeof v !== "number" || !Number.isInteger(v) || v < 0) fail(400, "bad_request", `${field} must be a whole number`);
  return v as number;
};
const dateIso = (v: unknown) => (v == null || v === "" ? null : new Date(String(v)).toISOString());

on("POST", "/api/admin/events/:id/phases", ({ s, body, params: [id] }) => {
  const acc = requireAccess(s);
  need(acc, "tickets.manage", id);
  if (!str(body?.name, 100)) fail(400, "bad_request", "Phase name is required");
  const max = Math.max(-1, ...s.phases.filter((p) => p.eventId === id).map((p) => p.sortOrder));
  const p: DPhase = {
    id: uid(), eventId: id, name: str(body.name, 100)!, sortOrder: max + 1, startsAt: dateIso(body.startsAt), endsAt: dateIso(body.endsAt),
    status: body.status === "closed" ? "closed" : "open", passCap: int(body.passCap, "Cap"), autoOpenNext: !!body.autoOpenNext, autoAdvancedAt: null,
    createdAt: now().toISOString(),
  };
  if (p.startsAt && p.endsAt && p.endsAt <= p.startsAt) fail(400, "bad_request", "A phase must end after it starts");
  s.phases.push(p);
  audit(s, acc.userId, "phase.create", id, "ticket_phase", p.id, { name: p.name });
  return ok({ phase: p }, 201);
});

on("PATCH", "/api/admin/phases/:pid", ({ s, body, params: [pid] }) => {
  const p = s.phases.find((x) => x.id === pid) ?? fail(404, "not_found", "Phase not found");
  const acc = requireAccess(s);
  need(acc, "tickets.manage", p.eventId);
  const before = { ...p };
  if (body.name !== undefined) p.name = str(body.name, 100) ?? fail(400, "bad_request", "Phase name is required");
  if (body.sortOrder !== undefined) p.sortOrder = Number(body.sortOrder) || 0;
  if (body.startsAt !== undefined) p.startsAt = dateIso(body.startsAt);
  if (body.endsAt !== undefined) p.endsAt = dateIso(body.endsAt);
  if (body.status === "open" || body.status === "closed") p.status = body.status;
  if (body.autoOpenNext !== undefined) p.autoOpenNext = !!body.autoOpenNext;
  if (body.passCap !== undefined) {
    const cap = int(body.passCap, "Cap");
    const phaseSold = view(s, p.eventId).phases.find((x) => x.id === p.id)?.sold ?? 0;
    if (cap != null && cap < phaseSold) {
      Object.assign(p, before);
      fail(409, "below_sold", `This phase has already sold ${phaseSold} passes`);
    }
    p.passCap = cap;
  }
  if (p.startsAt && p.endsAt && p.endsAt <= p.startsAt) {
    Object.assign(p, before);
    fail(400, "bad_request", "A phase must end after it starts");
  }
  if (body.autoOpenNext === true || body.endsAt !== undefined || body.passCap !== undefined) p.autoAdvancedAt = null;
  audit(s, acc.userId, "phase.update", p.eventId, "ticket_phase", p.id, { name: p.name, fields: Object.keys(body ?? {}) });
  return ok({ phase: p });
});

const hasSales = (s: DemoState, f: (i: DemoState["items"][number]) => boolean) => s.items.some(f);

on("DELETE", "/api/admin/phases/:pid", ({ s, params: [pid] }) => {
  const p = s.phases.find((x) => x.id === pid) ?? fail(404, "not_found", "Phase not found");
  const acc = requireAccess(s);
  need(acc, "tickets.manage", p.eventId);
  if (hasSales(s, (i) => i.phaseId === pid)) fail(409, "has_sales", "This phase has bookings. Close it instead of deleting it.");
  s.options = s.options.filter((o) => o.phaseId !== pid);
  s.phases = s.phases.filter((x) => x.id !== pid);
  audit(s, acc.userId, "phase.delete", p.eventId, "ticket_phase", pid, { name: p.name });
  return ok({ ok: true });
});

function optionFromBody(body: any, into: Partial<DOption>, creating: boolean) {
  if (body.name !== undefined || creating) into.name = str(body.name, 100) ?? fail(400, "bad_request", "Ticket option name is required");
  if (body.description !== undefined) into.description = str(body.description, 200);
  if (body.peoplePerPass !== undefined) into.peoplePerPass = int(body.peoplePerPass, "People per pass") || fail(400, "bad_request", "People per pass must be 1 or more");
  else if (creating) into.peoplePerPass = 1;
  if (body.pricePaise !== undefined || creating) into.pricePaise = int(body.pricePaise, "Price") ?? fail(400, "bad_request", "Price is required");
  if (body.quantity !== undefined) into.quantity = int(body.quantity, "Quantity");
  if (body.entryFrom !== undefined) into.entryFrom = dateIso(body.entryFrom);
  if (body.entryUntil !== undefined) into.entryUntil = dateIso(body.entryUntil);
  if (body.minPerOrder !== undefined) into.minPerOrder = int(body.minPerOrder, "Min per order");
  if (body.maxPerOrder !== undefined) into.maxPerOrder = int(body.maxPerOrder, "Max per order");
  if (body.sortOrder !== undefined) into.sortOrder = Number(body.sortOrder) || 0;
  if (body.visibility === "visible" || body.visibility === "hidden") into.visibility = body.visibility;
  if (body.status === "open" || body.status === "closed") into.status = body.status;
}

on("POST", "/api/admin/phases/:pid/options", ({ s, body, params: [pid] }) => {
  const p = s.phases.find((x) => x.id === pid) ?? fail(404, "not_found", "Phase not found");
  const acc = requireAccess(s);
  need(acc, "tickets.manage", p.eventId);
  const o: any = { id: uid(), eventId: p.eventId, phaseId: pid, description: null, quantity: null, entryFrom: null, entryUntil: null, minPerOrder: null, maxPerOrder: null, visibility: "visible", status: "open", createdAt: now().toISOString() };
  o.sortOrder = Math.max(-1, ...s.options.filter((x) => x.phaseId === pid).map((x) => x.sortOrder)) + 1;
  optionFromBody(body ?? {}, o, true);
  if (o.minPerOrder && o.maxPerOrder && o.minPerOrder > o.maxPerOrder) fail(400, "bad_request", "Minimum passes per order cannot exceed the maximum");
  s.options.push(o);
  audit(s, acc.userId, "option.create", p.eventId, "ticket_option", o.id, { name: o.name, price_paise: o.pricePaise, people_per_pass: o.peoplePerPass });
  return ok({ option: o }, 201);
});

on("PATCH", "/api/admin/options/:oid", ({ s, body, params: [oid] }) => {
  const o = s.options.find((x) => x.id === oid) ?? fail(404, "not_found", "Ticket option not found");
  const acc = requireAccess(s);
  need(acc, "tickets.manage", o.eventId);
  const draft = { ...o };
  optionFromBody(body ?? {}, draft, false);
  if (draft.minPerOrder && draft.maxPerOrder && draft.minPerOrder > draft.maxPerOrder) fail(400, "bad_request", "Minimum passes per order cannot exceed the maximum");
  const soldPasses = sold(s, o.eventId).byOption.get(o.id)?.passes ?? 0;
  if (draft.quantity != null && draft.quantity < soldPasses) fail(409, "below_sold", `${soldPasses} passes of this option are already sold`);
  const changes = Object.fromEntries(Object.keys(body ?? {}).filter((k) => (o as any)[k] !== (draft as any)[k]).map((k) => [k, { from: (o as any)[k], to: (draft as any)[k] }]));
  Object.assign(o, draft);
  audit(s, acc.userId, "option.update", o.eventId, "ticket_option", o.id, { name: o.name, changes });
  return ok({ option: o });
});

on("DELETE", "/api/admin/options/:oid", ({ s, params: [oid] }) => {
  const o = s.options.find((x) => x.id === oid) ?? fail(404, "not_found", "Ticket option not found");
  const acc = requireAccess(s);
  need(acc, "tickets.manage", o.eventId);
  if (hasSales(s, (i) => i.ticketOptionId === oid)) fail(409, "has_sales", "This ticket option has bookings. Close or hide it instead of deleting it.");
  s.options = s.options.filter((x) => x.id !== oid);
  audit(s, acc.userId, "option.delete", o.eventId, "ticket_option", oid, { name: o.name });
  return ok({ ok: true });
});

// Bookings
function bookings(s: DemoState, eventId: string, full: boolean, search: string, status: string | null) {
  const cust = customers(s);
  const statuses = !full ? ["confirmed"] : status === "all" ? ["confirmed", "pending", "cancelled", "expired"] : ["confirmed", "pending"];
  const q = search.toLowerCase();
  return s.orders
    .filter((o) => o.eventId === eventId && cust.has(o.userId) && statuses.includes(o.status))
    .map((o) => ({ o, u: s.users.find((u) => u.id === o.userId)! }))
    .filter(({ u }) => !q || (u.name ?? "").toLowerCase().includes(q) || (full && u.email.includes(q)))
    .sort((a, b) => b.o.createdAt.localeCompare(a.o.createdAt))
    .map(({ o, u }) => {
      const lines = s.items
        .filter((i) => i.orderId === o.id)
        .map((i) => {
          const t = s.tickets.find((x) => x.orderItemId === i.id);
          return {
            optionName: i.optionName, passes: i.passes, people: i.passes * i.peoplePerPass, admitted: t?.admittedCount ?? 0,
            ...(full ? { unitPricePaise: i.unitPricePaise, ticketId: t?.id ?? null, ticketStatus: t?.status ?? null } : {}),
          };
        });
      const base = { id: o.id, name: u.name ?? "Guest", lines, people: lines.reduce((a, l) => a + l.people, 0), admitted: lines.reduce((a, l) => a + l.admitted, 0) };
      return full
        ? { ...base, email: u.email, phone: u.phone, status: o.status, source: o.source, paymentMode: o.paymentMode, subtotalPaise: o.subtotalPaise, feePaise: o.feePaise, gstPaise: o.gstPaise, totalPaise: o.totalPaise, note: o.note, createdAt: o.createdAt }
        : base;
    });
}

on("GET", "/api/admin/events/:id/bookings", ({ s, query, params: [id] }) => {
  const acc = requireAccess(s);
  need(acc, "attendees.read_limited", id);
  const full = can(acc, "attendees.read_full", id);
  return ok({ level: full ? "full" : "limited", bookings: bookings(s, id, full, query.get("search") ?? "", query.get("status")) });
});

on("GET", "/api/admin/events/:id/bookings/export", ({ s, params: [id] }) => {
  const acc = requireAccess(s);
  need(acc, "attendees.export", id);
  const full = can(acc, "attendees.read_full", id);
  const rows: unknown[][] = [];
  for (const b of bookings(s, id, full, "", null) as any[])
    for (const l of b.lines)
      rows.push(full ? [b.name, b.email, b.phone, l.optionName, l.passes, l.people, l.admitted, (b.totalPaise / 100).toFixed(2), b.paymentMode, b.status, b.createdAt] : [b.name, l.optionName, l.passes, l.people, l.admitted]);
  const header = full
    ? ["Name", "Email", "Phone", "Ticket option", "Passes", "People", "Admitted", "Order total (INR)", "Payment mode", "Status", "Booked at"]
    : ["Name", "Ticket option", "Passes", "People", "Admitted"];
  audit(s, acc.userId, "attendees.export", id, "event", id, { rows: rows.length });
  return { status: 200, text: csv(header, rows), headers: { "content-type": "text/csv", "content-disposition": 'attachment; filename="bookings-demo.csv"' } };
});

on("POST", "/api/admin/events/:id/bookings", ({ s, body, params: [id] }) => {
  const acc = requireAccess(s);
  need(acc, "payments.manage", id);
  const email = String(body?.email ?? "").trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail(400, "bad_request", "A valid email address is required");
  if (!["cash", "upi", "complimentary"].includes(body?.payment_mode)) fail(400, "bad_request", "Choose a payment mode");
  if (!Array.isArray(body?.items) || !body.items.length) fail(400, "bad_request", "Add at least one ticket option");
  advancePhases(s, id);
  const v = view(s, id);
  const byId = new Map(v.phases.flatMap((p) => p.options.map((o) => [o.id, { o, p }] as const)));
  const merged = new Map<string, number>();
  for (const it of body.items) {
    if (!Number.isInteger(it.passes) || it.passes < 1) fail(400, "bad_request", "Passes must be a whole number of 1 or more");
    merged.set(it.option_id, (merged.get(it.option_id) ?? 0) + it.passes);
  }
  let people = 0;
  const phaseNeed = new Map<string, number>();
  for (const [oid, passes] of merged) {
    const f = byId.get(oid) ?? fail(400, "bad_request", "A ticket option does not belong to this event");
    const left = f.o.quantity == null ? Infinity : f.o.quantity - f.o.sold;
    if (passes > left) fail(409, "insufficient_inventory", `Only ${Math.max(0, left)} "${f.o.name}" passes left`);
    phaseNeed.set(f.p.id, (phaseNeed.get(f.p.id) ?? 0) + passes);
    if (f.p.passCap != null && f.p.sold + phaseNeed.get(f.p.id)! > f.p.passCap) fail(409, "insufficient_inventory", `Phase "${f.p.name}" has only ${Math.max(0, f.p.passCap - f.p.sold)} passes left`);
    people += passes * f.o.peoplePerPass;
  }
  if (v.capacityRemaining != null && people > v.capacityRemaining) fail(409, "insufficient_inventory", `Only ${v.capacityRemaining} places left at this event`);

  let user = s.users.find((u) => u.email === email);
  if (!user) {
    user = { id: uid(), email, name: str(body.name, 100), phone: null, platformRole: "user" } as DUser;
    s.users.push(user);
  }
  const comp = body.payment_mode === "complimentary";
  const cfg = comp ? NO_FEES : feeConfig(v.event);
  const lines = [...merged].map(([oid, passes]) => ({ ...byId.get(oid)!, passes }));
  const totals = orderTotals(lines.map((l) => ({ unitPricePaise: comp ? 0 : l.o.pricePaise, passes: l.passes })), cfg);
  const order = {
    id: uid(), eventId: id, userId: user.id, status: "confirmed" as const, source: "manual" as const, paymentMode: body.payment_mode,
    subtotalPaise: totals.subtotal, feePaise: totals.fee, gstPaise: totals.gst, totalPaise: totals.total, holdExpiresAt: null,
    note: str(body.note, 500), createdBy: acc.userId, createdAt: now().toISOString(),
  };
  s.orders.push(order);
  const tickets = lines.map((l, i) => {
    const pb = totals.lines[i];
    const item = {
      id: uid(), orderId: order.id, ticketOptionId: l.o.id, phaseId: l.p.id, optionName: l.o.name, passes: l.passes, peoplePerPass: l.o.peoplePerPass,
      unitPricePaise: pb.price, unitFeePaise: pb.fee, unitGstPaise: pb.gst, entryFrom: iso(l.o.entryFrom), entryUntil: iso(l.o.entryUntil),
    };
    s.items.push(item);
    const t = { id: uid(), eventId: id, userId: user!.id, orderId: order.id, orderItemId: item.id, status: "confirmed" as const, quantity: l.passes * l.o.peoplePerPass, admittedCount: 0 };
    s.tickets.push(t);
    return { ticketId: t.id, optionName: l.o.name, people: t.quantity };
  });
  audit(s, acc.userId, "booking.manual_create", id, "order", order.id, { payment_mode: order.paymentMode, total_paise: order.totalPaise });
  return ok({ ok: true, orderId: order.id, tickets }, 201);
});

on("POST", "/api/admin/tickets/:tid/force-confirm", ({ s, body, params: [tid] }) => {
  const t = s.tickets.find((x) => x.id === tid) ?? fail(404, "not_found", "Ticket not found");
  const acc = requireAccess(s);
  need(acc, "payments.force_confirm", t.eventId);
  if (String(body?.reason ?? "").trim().length < 3) fail(400, "bad_request", "reason is required (3–500 characters)");
  t.status = "confirmed";
  const o = s.orders.find((x) => x.id === t.orderId);
  if (o) o.status = "confirmed";
  audit(s, acc.userId, "ticket.force_confirm", t.eventId, "ticket", t.id, { reason: body.reason });
  return ok({ ok: true, ticket_id: t.id });
});

on("GET", "/api/admin/tickets/:tid/qr", async ({ s, params: [tid] }) => {
  const t = s.tickets.find((x) => x.id === tid) ?? fail(404, "not_found", "Ticket not found");
  const acc = requireAccess(s);
  need(acc, "tickets.manage", t.eventId);
  if (t.status !== "confirmed") fail(409, "not_confirmed", "This ticket has no QR yet (not confirmed)");
  const dataUrl = await QRCode.toDataURL(`HMO-DEMO:${t.id}`, { width: 400, margin: 2 });
  const bytes = Uint8Array.from(atob(dataUrl.split(",")[1]), (c) => c.charCodeAt(0));
  return { status: 200, blob: new Blob([bytes], { type: "image/png" }), headers: { "content-type": "image/png" } };
});

// Notify list
on("GET", "/api/admin/events/:id/notify", ({ s, params: [id] }) => {
  need(requireAccess(s), "notify.read", id);
  return ok({ signups: s.notify.filter((n) => n.eventId === id) });
});
on("GET", "/api/admin/events/:id/notify/export", ({ s, params: [id] }) => {
  need(requireAccess(s), "notify.read", id);
  const rows = s.notify.filter((n) => n.eventId === id).map((n) => [n.name, n.email, n.phone, n.createdAt]);
  return { status: 200, text: csv(["Name", "Email", "Phone", "Signed up"], rows), headers: { "content-type": "text/csv", "content-disposition": 'attachment; filename="notify-demo.csv"' } };
});

// Sets
on("GET", "/api/admin/events/:id/sets", ({ s, params: [id] }) => {
  need(requireAccess(s), "events.read_assigned", id);
  return ok({ sets: s.sets.filter((x) => x.eventId === id).sort((a, b) => a.sortOrder - b.sortOrder) });
});
on("POST", "/api/admin/events/:id/sets", ({ s, body, params: [id] }) => {
  const acc = requireAccess(s);
  need(acc, "events.update", id);
  const set = {
    id: uid(), eventId: id, title: str(body?.title, 200) ?? fail(400, "bad_request", "Set title is required"), artist: str(body.artist, 200),
    youtubeUrl: str(body.youtubeUrl, 2048), audioUrl: str(body.audioUrl, 2048), durationSeconds: body.durationSeconds ?? null,
    thumbnailTreatment: body.thumbnailTreatment ?? "original", sortOrder: Math.max(-1, ...s.sets.filter((x) => x.eventId === id).map((x) => x.sortOrder)) + 1,
    isPublished: !!body.isPublished, createdAt: now().toISOString(),
  };
  s.sets.push(set);
  audit(s, acc.userId, "set.create", id, "event_set", set.id, { title: set.title });
  return ok({ set }, 201);
});
on("PATCH", "/api/admin/sets/:sid", ({ s, body, params: [sid] }) => {
  const set = s.sets.find((x) => x.id === sid) ?? fail(404, "not_found", "Set not found");
  need(requireAccess(s), "events.update", set.eventId);
  Object.assign(set, Object.fromEntries(Object.entries(body ?? {}).filter(([k]) => ["title", "artist", "youtubeUrl", "audioUrl", "durationSeconds", "thumbnailTreatment", "sortOrder", "isPublished"].includes(k))));
  return ok({ set });
});
on("DELETE", "/api/admin/sets/:sid", ({ s, params: [sid] }) => {
  const set = s.sets.find((x) => x.id === sid) ?? fail(404, "not_found", "Set not found");
  need(requireAccess(s), "events.update", set.eventId);
  s.sets = s.sets.filter((x) => x.id !== sid);
  return ok({ ok: true });
});

// Role Access (staff)
function staffView(s: DemoState, id: string) {
  const ev = s.events.find((e) => e.id === id)!;
  const email = (uidv: string | null) => s.users.find((u) => u.id === uidv)?.email ?? null;
  return {
    staff: s.staff
      .filter((a) => a.eventId === id && !a.revokedAt)
      .map((a) => {
        const u = s.users.find((x) => x.id === a.userId)!;
        const eff = effectiveAssignmentExpiry({ role: a.role, expiresAt: toDate(a.expiresAt) }, { eventDate: new Date(ev.eventDate), endsAt: toDate(ev.endsAt) });
        return { id: a.id, userId: u.id, email: u.email, name: u.name, role: a.role, createdAt: a.createdAt, expiresAt: a.expiresAt, invitedByEmail: email(a.invitedBy), effectiveExpiresAt: iso(eff), active: !eff || eff > now() };
      }),
    invitations: s.invites
      .filter((i) => i.eventId === id && !i.acceptedAt && !i.revokedAt)
      .map((i) => ({ id: i.id, identifier: i.email, identifierType: "email", role: i.role, createdAt: i.createdAt, inviteExpiresAt: i.inviteExpiresAt, accessExpiresAt: i.accessExpiresAt, invitedByEmail: email(i.invitedBy) })),
  };
}
on("GET", "/api/admin/events/:id/staff", ({ s, params: [id] }) => {
  need(requireAccess(s), "staff.read", id);
  return ok(staffView(s, id));
});
on("POST", "/api/admin/events/:id/staff/invitations", ({ s, body, params: [id] }) => {
  const acc = requireAccess(s);
  need(acc, "staff.read", id);
  const role = body?.role === "partner" || body?.role === "bouncer" ? body.role : fail(400, "bad_request", "role must be 'partner' or 'bouncer'");
  need(acc, permissionToManage(role), id);
  const email = String(body?.email ?? "").trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail(400, "bad_request", "A valid email address is required");
  const existing = s.users.find((u) => u.email === email);
  if (existing?.platformRole === "hmo_admin") fail(409, "conflict", "This person is an HMO admin and already has full access");
  if (existing && s.staff.some((a) => a.userId === existing.id && a.eventId === id && !a.revokedAt && a.role === role)) fail(409, "conflict", `Already a ${role} on this event`);
  if (s.invites.some((i) => i.eventId === id && i.email === email && !i.acceptedAt && !i.revokedAt)) fail(409, "conflict", "An invitation for this email is already pending on this event");
  const inv = { id: uid(), eventId: id, role, email, invitedBy: acc.userId, createdAt: now().toISOString(), inviteExpiresAt: new Date(Date.now() + 7 * 864e5).toISOString(), accessExpiresAt: dateIso(body.access_expires_at), acceptedAt: null, revokedAt: null };
  s.invites.push(inv);
  audit(s, acc.userId, "staff.invite", id, "staff_invitation", inv.id, { role });
  return ok({ ok: true, invitation_id: inv.id, email_sent: false, invite_expires_at: inv.inviteExpiresAt }, 201);
});
on("DELETE", "/api/admin/events/:id/staff/invitations/:iid", ({ s, params: [id, iid] }) => {
  const acc = requireAccess(s);
  const inv = s.invites.find((i) => i.id === iid && i.eventId === id) ?? fail(404, "not_found", "Pending invitation not found");
  need(acc, "staff.revoke", id);
  need(acc, permissionToManage(inv.role), id);
  inv.revokedAt = now().toISOString();
  return ok({ ok: true });
});
on("DELETE", "/api/admin/events/:id/staff/:aid", ({ s, params: [id, aid] }) => {
  const acc = requireAccess(s);
  const a = s.staff.find((x) => x.id === aid && x.eventId === id && !x.revokedAt) ?? fail(404, "not_found", "Team member not found");
  need(acc, "staff.revoke", id);
  need(acc, permissionToManage(a.role), id);
  a.revokedAt = now().toISOString();
  audit(s, acc.userId, "staff.revoke", id, "event_staff", a.id, { role: a.role });
  return ok({ ok: true });
});
on("GET", "/api/admin/staff", ({ s }) => {
  need(requireAccess(s), "platform.manage");
  const all = s.events.flatMap((e) => staffView(s, e.id).staff.map((x) => ({ ...x, eventId: e.id, eventTitle: e.title, eventDate: e.eventDate })));
  const invitations = s.events.flatMap((e) => staffView(s, e.id).invitations.map((i) => ({ ...i, eventId: e.id, eventTitle: e.title })));
  return ok({ staff: all, invitations });
});
on("POST", "/api/admin/users/:uid/force-logout", ({ s, params: [u] }) => {
  const acc = requireAccess(s);
  need(acc, "platform.manage");
  audit(s, acc.userId, "user.force_logout", null, "user", u, {});
  return ok({ ok: true });
});

// Audit
on("GET", "/api/admin/audit", ({ s, query }) => {
  need(requireAccess(s), "audit.read");
  const action = query.get("action");
  const eventId = query.get("event_id");
  const entries = s.audit
    .filter((a) => (!action || a.action === action) && (!eventId || a.eventId === eventId))
    .slice(0, 200)
    .map((a) => ({ ...a, eventTitle: s.events.find((e) => e.id === a.eventId)?.title ?? null, actorEmail: s.users.find((u) => u.id === a.actorUserId)?.email ?? null }));
  return ok({ entries, next_before: null });
});

// Scanner
function scanTicket(s: DemoState, id: string) {
  const t = s.tickets.find((x) => x.id === id);
  if (!t) return null;
  const u = s.users.find((x) => x.id === t.userId);
  const item = s.items.find((i) => i.id === t.orderItemId);
  return { t, name: u?.name ?? null, passName: item?.optionName ?? null };
}
const counts = (t: { quantity: number; admittedCount: number }) => ({ quantity: t.quantity, admitted_count: t.admittedCount, remaining: t.quantity - t.admittedCount });
const SCAN_MSG: Record<string, string> = {
  qr_invalid: "Invalid QR code", ticket_not_found: "Ticket not found", wrong_event: "This ticket is for a different event",
  not_confirmed: "This ticket has not been paid for / confirmed", fully_admitted: "Everyone on this ticket has already been admitted",
  exceeds_remaining: "That is more people than remain on this ticket",
};
const scanFail = (status: number, code: string, extra: Record<string, unknown> = {}) => fail(status, code, SCAN_MSG[code], extra);

on("POST", "/api/admin/events/:id/scan/lookup", ({ s, body, params: [id] }) => {
  need(requireAccess(s), "scanner.access", id);
  let ticketId: string;
  let method: "qr" | "manual";
  if (typeof body?.qr_token === "string") {
    const m = /^HMO-DEMO:([0-9a-f-]{36})$/i.exec(body.qr_token.trim());
    if (!m) scanFail(400, "qr_invalid");
    ticketId = m![1];
    method = "qr";
  } else {
    ticketId = String(body?.ticket_id ?? "").trim();
    method = "manual";
  }
  if (!isUuid(ticketId)) scanFail(404, "ticket_not_found");
  const found = scanTicket(s, ticketId) ?? scanFail(404, "ticket_not_found");
  const { t } = found;
  if (t.eventId !== id) scanFail(409, "wrong_event");
  if (t.status !== "confirmed") scanFail(409, "not_confirmed");
  if (t.admittedCount >= t.quantity) scanFail(409, "fully_admitted", { ticket_id: t.id, attendee_name: found.name, ...counts(t) });
  return ok({ ticket_id: t.id, attendee_name: found.name, pass_name: found.passName, method, ...counts(t) });
});

on("POST", "/api/admin/events/:id/scan/admit", ({ s, body, params: [id] }) => {
  const acc = requireAccess(s);
  need(acc, "scanner.admit", id);
  const q = body?.quantity;
  if (!Number.isInteger(q) || q < 1) fail(400, "bad_request", "quantity must be a positive integer");
  const found = scanTicket(s, String(body?.ticket_id)) ?? scanFail(404, "ticket_not_found");
  const { t } = found;
  if (t.eventId !== id) scanFail(409, "wrong_event");
  if (t.status !== "confirmed") scanFail(409, "not_confirmed");
  if (t.admittedCount >= t.quantity) scanFail(409, "fully_admitted", { ticket_id: t.id, ...counts(t) });
  if (t.admittedCount + q > t.quantity) scanFail(409, "exceeds_remaining", { ticket_id: t.id, ...counts(t) });
  t.admittedCount += q;
  s.admissions.push({ id: uid(), ticketId: t.id, eventId: id, quantity: q, admittedBy: acc.userId, method: body?.method ?? "manual", createdAt: now().toISOString() });
  audit(s, acc.userId, "ticket.admit", id, "ticket", t.id, { quantity: q, admitted_count: t.admittedCount, ticket_quantity: t.quantity });
  return ok({ ok: true, ticket_id: t.id, admitted_now: q, ...counts(t) });
});

on("GET", "/api/admin/events/:id/scan/attendees", ({ s, params: [id] }) => {
  need(requireAccess(s), "scanner.attendee_list", id);
  const cust = customers(s);
  const rows = s.tickets
    .filter((t) => t.eventId === id && t.status === "confirmed" && cust.has(t.userId))
    .map((t) => ({ name: s.users.find((u) => u.id === t.userId)?.name ?? "Guest", quantity: t.quantity, admitted_count: t.admittedCount }))
    .sort((a, b) => a.name.localeCompare(b.name));
  return ok({ attendees: rows });
});

on("GET", "/api/admin/events/:id/entry-stats", ({ s, params: [id] }) => {
  need(requireAccess(s), "scanner.entry_stats", id);
  const ev = s.events.find((e) => e.id === id) ?? fail(404, "not_found", "Event not found");
  return ok({ event: { id, title: ev.title }, stats: entry(s, id) });
});

// Image upload: no Cloudinary in the demo — use a placeholder image instead.
on("POST", "/api/admin/upload", ({ s }) => {
  need(requireAccess(s), "events.update");
  return ok({ url: `https://picsum.photos/seed/${uid().slice(0, 8)}/1200/800` });
});

// ─── Dispatcher ──────────────────────────────────────────────────────────────

export async function handleDemoRequest(method: string, url: URL, body: unknown): Promise<MockResult> {
  const s = loadState();
  const route = routes.find(([m, re]) => m === method && re.test(url.pathname));
  if (!route) return { status: 404, json: { error: `Not available in the demo: ${method} ${url.pathname}`, code: "not_found" } };
  const params = (route[1].exec(url.pathname) ?? []).slice(1).map(decodeURIComponent);
  try {
    const result = await route[2]({ s, body, query: url.searchParams, params });
    saveState(s);
    return result;
  } catch (err) {
    if (err instanceof HttpError) return { status: err.status, json: { error: err.message, code: err.code, ...err.extra } };
    console.error("[demo api]", err);
    return { status: 500, json: { error: "Something went wrong in the demo", code: "internal" } };
  }
}
