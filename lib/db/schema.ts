import {
  pgTable,
  pgEnum,
  uuid,
  varchar,
  text,
  integer,
  boolean,
  timestamp,
  date,
  jsonb,
  primaryKey,
  index,
  uniqueIndex,
  unique,
  check,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

export const bookingStatusEnum = pgEnum("booking_status", [
  "confirmed",
  "pending",
  "cancelled",
]);

export const entryStatusEnum = pgEnum("entry_status", [
  "not_entered",
  "admitted",
]);

// Platform-level role. Customers are 'user'. Event-level staff roles (partner, bouncer)
// live in event_staff, never here. (migration 0001)
export const platformRoleEnum = pgEnum("platform_role", ["user", "hmo_admin"]);
export const staffRoleEnum = pgEnum("staff_role", ["partner", "bouncer"]);

// Event configuration (migration 0001)
export const eventStatusEnum = pgEnum("event_status", ["draft", "published", "ended"]);
export const feeTypeEnum = pgEnum("fee_type", ["none", "flat", "percent"]);
export const feeAppliesEnum = pgEnum("fee_applies", ["per_pass", "per_order"]);
export const gstBaseEnum = pgEnum("gst_base", ["fee", "ticket_and_fee"]);
export const priceDisplayEnum = pgEnum("price_display", ["separate", "included"]);

/** One act on the event page. Any number, in display order; edited in admin. */
export type LineupItem = { name: string; setTime?: string | null };
/** One FAQ on the event page. Any number, in display order; edited in admin. */
export type FaqItem = { question: string; answer: string };

export const users = pgTable("users", {
  id: uuid("id").primaryKey().defaultRandom(),
  email: varchar("email", { length: 150 }).unique().notNull(),
  name: varchar("name", { length: 100 }),
  igHandle: varchar("ig_handle", { length: 80 }),
  phoneNumber: varchar("phone_number", { length: 20 }),
  dateOfBirth: date("date_of_birth"),
  /** Legacy admin flag, still read by the current API. 0001 copies it into platform_role. */
  isAdmin: boolean("is_admin").default(false).notNull(),
  platformRole: platformRoleEnum("platform_role").default("user").notNull(),
  /** Bumped to invalidate every outstanding JWT for this user (forced logout). */
  tokenVersion: integer("token_version").default(0).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const events = pgTable("events", {
  id: uuid("id").primaryKey().defaultRandom(),
  title: varchar("title", { length: 200 }).notNull(),
  description: text("description"),
  eventDate: timestamp("event_date", { withTimezone: true }).notNull(),
  venue: varchar("venue", { length: 200 }),
  backgroundImageUrl: text("background_image_url"),
  youtubeUrl: text("youtube_url"),
  razorpayItemId: varchar("razorpay_item_id", { length: 100 }),
  location: varchar("location", { length: 200 }),
  timeDisplay: varchar("time_display", { length: 50 }),
  isTicketingClosed: boolean("is_ticketing_closed").default(false).notNull(),
  isUpcoming: boolean("is_upcoming").default(false).notNull(),
  waitlistingEnabled: boolean("waitlisting_enabled").default(true).notNull(),
  defaultTicketPrice: integer("default_ticket_price").default(175000).notNull(),
  capacity: integer("capacity"),
  mapsUrl: text("maps_url"),
  greetingImageUrl: text("greeting_image_url"),
  checkoutImageUrl: text("checkout_image_url"),
  confirmationImageUrl: text("confirmation_image_url"),
  ticketVisualUrl: text("ticket_visual_url"),
  pricingInfo: text("pricing_info"),
  // ─── Configuration (migration 0001). Everything below is edited in admin. ───
  /** URL slug: /events/<slug>. Unique. Backfilled from the title. */
  slug: varchar("slug", { length: 120 }).notNull(),
  /** Customers only see published (and ended) events. New events start as drafts. */
  status: eventStatusEnum("status").default("draft").notNull(),
  /** The home-page hero. A partial unique index allows only one. */
  isFeatured: boolean("is_featured").default(false).notNull(),
  doorsOpenAt: timestamp("doors_open_at", { withTimezone: true }),
  lastEntryAt: timestamp("last_entry_at", { withTimezone: true }),
  startsAt: timestamp("starts_at", { withTimezone: true }),
  endsAt: timestamp("ends_at", { withTimezone: true }),
  /** Full street address, for the venue sheet and "Copy address". */
  address: text("address"),
  city: varchar("city", { length: 100 }),
  /** Sections are hidden on the event page when empty. */
  lineup: jsonb("lineup").$type<LineupItem[]>().default([]).notNull(),
  faqs: jsonb("faqs").$type<FaqItem[]>().default([]).notNull(),
  ageLimit: varchar("age_limit", { length: 20 }),
  /** Event-specific terms (basic formatting). NULL = the global terms in lib/terms.ts. */
  terms: text("terms"),
  /** "Tickets drop" time. NULL = on sale as soon as published. */
  salesOpenAt: timestamp("sales_open_at", { withTimezone: true }),
  salesCloseAt: timestamp("sales_close_at", { withTimezone: true }),
  /** Show "Few left" when this many people's worth of tickets or fewer remain. */
  fewLeftThreshold: integer("few_left_threshold"),
  /**
   * Fees. fee_value is paise for 'flat', basis points for 'percent'. GST in basis points.
   * Default: no booking fee and no GST (decided 2026-12-05); admin can turn them on per event.
   */
  feeType: feeTypeEnum("fee_type").default("none").notNull(),
  feeValue: integer("fee_value").default(0).notNull(),
  feeApplies: feeAppliesEnum("fee_applies").default("per_order").notNull(),
  gstRateBp: integer("gst_rate_bp").default(0).notNull(),
  gstAppliesTo: gstBaseEnum("gst_applies_to").default("fee").notNull(),
  priceDisplay: priceDisplayEnum("price_display").default("separate").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  uniqueIndex("events_slug_uq").on(table.slug),
  uniqueIndex("events_one_featured_uq").on(table.isFeatured).where(sql`${table.isFeatured}`),
  check("events_fee_value_nonneg", sql`${table.feeValue} >= 0`),
  check("events_gst_rate_range", sql`${table.gstRateBp} >= 0 AND ${table.gstRateBp} <= 10000`),
  check("events_capacity_nonneg", sql`${table.capacity} IS NULL OR ${table.capacity} >= 0`),
]);

export const eventAllowlist = pgTable(
  "event_allowlist",
  {
    eventId: uuid("event_id").notNull().references(() => events.id),
    userId: uuid("user_id").notNull().references(() => users.id),
    ticketPrice: integer("ticket_price").notNull(),
    paymentMode: varchar("payment_mode", { length: 20 }).notNull(),
    bookingStatus: varchar("booking_status", { length: 20 }).notNull().default("invited"),
  },
  (table) => [primaryKey({ columns: [table.eventId, table.userId] })]
);

export const ticketStages = pgTable("ticket_stages", {
  id: uuid("id").primaryKey().defaultRandom(),
  eventId: uuid("event_id")
    .notNull()
    .references(() => events.id, { onDelete: "cascade" }),
  name: varchar("name", { length: 100 }).notNull(),
  description: text("description"),
  startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
  endsAt: timestamp("ends_at", { withTimezone: true }).notNull(),
  sortOrder: integer("sort_order").notNull().default(0),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const ticketPackages = pgTable("ticket_packages", {
  id: uuid("id").primaryKey().defaultRandom(),
  eventId: uuid("event_id")
    .notNull()
    .references(() => events.id, { onDelete: "cascade" }),
  name: varchar("name", { length: 100 }).notNull(),
  /** Shown under the ticket on the event page (e.g. "Entry all night. No re-entry."). (migration 0001) */
  description: text("description"),
  attendeeCount: integer("attendee_count").notNull().default(1),
  sortOrder: integer("sort_order").notNull().default(0),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const ticketTypes = pgTable("ticket_types", {
  id: uuid("id").primaryKey().defaultRandom(),
  eventId: uuid("event_id")
    .notNull()
    .references(() => events.id, { onDelete: "cascade" }),
  name: varchar("name", { length: 100 }).notNull(),
  description: text("description"),
  sortOrder: integer("sort_order").notNull().default(0),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const priceMatrix = pgTable("price_matrix", {
  id: uuid("id").primaryKey().defaultRandom(),
  eventId: uuid("event_id")
    .notNull()
    .references(() => events.id, { onDelete: "cascade" }),
  stageId: uuid("stage_id").references(() => ticketStages.id, { onDelete: "cascade" }),
  packageId: uuid("package_id").references(() => ticketPackages.id, { onDelete: "cascade" }),
  typeId: uuid("type_id").references(() => ticketTypes.id, { onDelete: "cascade" }),
  price: integer("price").notNull(),
}, (table) => [
  uniqueIndex("price_matrix_combo_idx").on(
    table.eventId,
    sql`COALESCE(${table.stageId}, '00000000-0000-0000-0000-000000000000')`,
    sql`COALESCE(${table.packageId}, '00000000-0000-0000-0000-000000000000')`,
    sql`COALESCE(${table.typeId}, '00000000-0000-0000-0000-000000000000')`,
  ),
]);

export const tickets = pgTable("tickets", {
  id: uuid("id").primaryKey().defaultRandom(),
  eventId: uuid("event_id")
    .notNull()
    .references(() => events.id),
  userId: uuid("user_id")
    .notNull()
    .references(() => users.id),
  bookingStatus: bookingStatusEnum("booking_status").notNull(),
  razorpayOrderId: varchar("razorpay_order_id", { length: 100 }),
  razorpayPaymentId: varchar("razorpay_payment_id", { length: 100 }),
  qrCodeToken: text("qr_code_token").unique(),
  entryStatus: entryStatusEnum("entry_status").default("not_entered").notNull(),
  packageId: uuid("package_id").references(() => ticketPackages.id, { onDelete: "set null" }),
  typeId: uuid("type_id").references(() => ticketTypes.id, { onDelete: "set null" }),
  stageId: uuid("stage_id").references(() => ticketStages.id, { onDelete: "set null" }),
  unitPrice: integer("unit_price"),
  packagePurchaseId: uuid("package_purchase_id"),
  isPackagePurchaser: boolean("is_package_purchaser").notNull().default(true),
  attendeeName: varchar("attendee_name", { length: 100 }),
  attendeePhone: varchar("attendee_phone", { length: 20 }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  // Partial index, matching production (created by hand with WHERE ... IS NOT NULL)
  index("tickets_event_id_idx").on(table.eventId),
  // Booking reference "HMO-XXXXXXXX" = first 8 characters of the booking's primary ticket id.
  // Unique across all bookings, so a reference always identifies exactly one booking.
  uniqueIndex("tickets_booking_ref_uq").on(sql`upper(left(${table.id}::text, 8))`).where(sql`${table.isPackagePurchaser}`),
  index("tickets_package_purchase_idx").on(table.packagePurchaseId).where(sql`${table.packagePurchaseId} IS NOT NULL`),
]);

export const waitlist = pgTable("waitlist", {
  id: uuid("id").primaryKey().defaultRandom(),
  eventId: uuid("event_id").references(() => events.id),
  name: varchar("name", { length: 100 }).notNull(),
  phoneNumber: varchar("phone_number", { length: 20 }),
  igHandle: varchar("ig_handle", { length: 80 }),
  email: varchar("email", { length: 150 }),
  addedToEvent: boolean("added_to_event").default(false).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

// ─── Staff access, admissions and audit (migration 0001) ─────────────────────

/** Event-level staff assignment. Revoked or expired rows grant nothing. */
export const eventStaff = pgTable("event_staff", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").notNull().references(() => users.id),
  eventId: uuid("event_id").notNull().references(() => events.id),
  role: staffRoleEnum("role").notNull(),
  invitedBy: uuid("invited_by").references(() => users.id),
  invitationId: uuid("invitation_id"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }),
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
  revokedBy: uuid("revoked_by").references(() => users.id),
}, (table) => [
  // At most one live assignment per user per event.
  uniqueIndex("event_staff_active_user_event_uq").on(table.userId, table.eventId).where(sql`${table.revokedAt} IS NULL`),
  index("event_staff_event_id_idx").on(table.eventId),
  index("event_staff_user_id_idx").on(table.userId),
]);

/**
 * Pending staff invitation. Access is granted only when the invitee verifies an OTP
 * sent to the invited identifier, which turns the invitation into an event_staff row.
 */
export const staffInvitations = pgTable("staff_invitations", {
  id: uuid("id").primaryKey().defaultRandom(),
  eventId: uuid("event_id").notNull().references(() => events.id),
  role: staffRoleEnum("role").notNull(),
  /** 'email' today; 'phone' reserved. */
  identifierType: varchar("identifier_type", { length: 10 }).notNull(),
  /** Normalised: lower-case email, or E.164 phone. */
  identifier: varchar("identifier", { length: 150 }).notNull(),
  invitedBy: uuid("invited_by").notNull().references(() => users.id),
  accessExpiresAt: timestamp("access_expires_at", { withTimezone: true }),
  inviteExpiresAt: timestamp("invite_expires_at", { withTimezone: true }).notNull(),
  acceptedAt: timestamp("accepted_at", { withTimezone: true }),
  acceptedUserId: uuid("accepted_user_id").references(() => users.id),
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
  revokedBy: uuid("revoked_by").references(() => users.id),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  uniqueIndex("staff_invitations_open_uq")
    .on(table.eventId, table.identifierType, table.identifier)
    .where(sql`${table.acceptedAt} IS NULL AND ${table.revokedAt} IS NULL`),
  index("staff_invitations_identifier_idx").on(table.identifierType, table.identifier),
  check("staff_invitations_identifier_type", sql`${table.identifierType} IN ('email', 'phone')`),
]);

/**
 * Who admitted a ticket, when and from which device. One ticket row = one person, so a
 * ticket can be admitted at most once: the unique index makes a double admission
 * impossible even when two scanners race.
 */
export const ticketAdmissions = pgTable("ticket_admissions", {
  id: uuid("id").primaryKey().defaultRandom(),
  ticketId: uuid("ticket_id").notNull().references(() => tickets.id),
  eventId: uuid("event_id").notNull().references(() => events.id),
  admittedBy: uuid("admitted_by").notNull().references(() => users.id),
  method: varchar("method", { length: 10 }).notNull(),
  deviceId: varchar("device_id", { length: 64 }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  uniqueIndex("ticket_admissions_ticket_uq").on(table.ticketId),
  index("ticket_admissions_event_id_idx").on(table.eventId, table.createdAt),
  check("ticket_admissions_method", sql`${table.method} IN ('qr', 'manual')`),
]);

/** Append-only record of sensitive staff actions. Never store customer contact data here. */
export const auditLog = pgTable("audit_log", {
  id: uuid("id").primaryKey().defaultRandom(),
  actorUserId: uuid("actor_user_id").references(() => users.id),
  action: varchar("action", { length: 64 }).notNull(),
  eventId: uuid("event_id").references(() => events.id),
  targetType: varchar("target_type", { length: 32 }),
  targetId: varchar("target_id", { length: 64 }),
  details: jsonb("details").default({}).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  index("audit_log_event_id_idx").on(table.eventId, table.createdAt),
  index("audit_log_actor_idx").on(table.actorUserId, table.createdAt),
  index("audit_log_created_at_idx").on(table.createdAt),
]);

// ─── Customer sign-ups (migration 0001) ──────────────────────────────────────

/**
 * "Notify me" signups (email only). HMO admin only: contains contact details.
 * event_id NULL = the general list ("tell me when the next event is announced");
 * set = a specific event (e.g. "tell me when tickets drop").
 */
export const notifySignups = pgTable("notify_signups", {
  id: uuid("id").primaryKey().defaultRandom(),
  eventId: uuid("event_id").references(() => events.id),
  /** Stored lower-cased. */
  email: varchar("email", { length: 150 }).notNull(),
  userId: uuid("user_id").references(() => users.id),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  // One signup per email per list; NULLS NOT DISTINCT so the general list is unique too.
  unique("notify_signups_event_email_uq").on(table.eventId, table.email).nullsNotDistinct(),
]);

// ─── Past sets (migration 0001) ──────────────────────────────────────────────

/**
 * The home page's "Past events" list: recorded sets on YouTube, managed on their own
 * admin page (not tied to events). Title and thumbnail are filled from the YouTube link.
 */
export const pastSets = pgTable("past_sets", {
  id: uuid("id").primaryKey().defaultRandom(),
  title: varchar("title", { length: 200 }).notNull(),
  /** The line under the title, e.g. the venue ("Concept01"). */
  subtitle: varchar("subtitle", { length: 200 }),
  youtubeUrl: text("youtube_url").notNull(),
  youtubeVideoId: varchar("youtube_video_id", { length: 32 }).notNull(),
  /** Optional override; empty = YouTube's own thumbnail. */
  thumbnailUrl: text("thumbnail_url"),
  /** Display order (ascending). */
  sortOrder: integer("sort_order").default(0).notNull(),
  isVisible: boolean("is_visible").default(true).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [index("past_sets_order_idx").on(table.sortOrder)]);

