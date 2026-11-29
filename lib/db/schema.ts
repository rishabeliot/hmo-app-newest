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
  check,
  type AnyPgColumn,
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
// live in event_staff, never here.
export const platformRoleEnum = pgEnum("platform_role", ["user", "hmo_admin"]);

export const staffRoleEnum = pgEnum("staff_role", ["partner", "bouncer"]);

// ─── Event / ticketing configuration (migration 0002) ─────────────────────────
export const eventStatusEnum = pgEnum("event_status", ["draft", "published", "ended"]);
export const feeTypeEnum = pgEnum("fee_type", ["none", "flat", "percent"]);
export const feeAppliesEnum = pgEnum("fee_applies", ["per_pass", "per_order"]);
export const gstBaseEnum = pgEnum("gst_base", ["fee", "ticket_and_fee"]);
export const priceDisplayEnum = pgEnum("price_display", ["separate", "included"]);
export const artworkTreatmentEnum = pgEnum("artwork_treatment", ["original", "grain", "halftone", "heatmap", "dithering"]);
export const saleStatusEnum = pgEnum("sale_status", ["open", "closed"]);
export const visibilityEnum = pgEnum("visibility", ["visible", "hidden"]);
export const orderStatusEnum = pgEnum("order_status", ["pending", "confirmed", "cancelled", "expired"]);
export const orderSourceEnum = pgEnum("order_source", ["online", "manual"]);

export type LineupItem = { name: string; role?: string | null; setTime?: string | null; link?: string | null };
export type FaqItem = { question: string; answer: string };

export const users = pgTable("users", {
  id: uuid("id").primaryKey().defaultRandom(),
  email: varchar("email", { length: 150 }).unique().notNull(),
  name: varchar("name", { length: 100 }),
  igHandle: varchar("ig_handle", { length: 80 }),
  phoneNumber: varchar("phone_number", { length: 20 }),
  dateOfBirth: date("date_of_birth"),
  /**
   * DEPRECATED — not read by any code since migration 0001. Kept only so the
   * expand/contract rollout is reversible; platform_role is the source of truth.
   * Drop in a later contract migration once every environment runs the new API.
   */
  legacyIsAdmin: boolean("is_admin").default(false).notNull(),
  platformRole: platformRoleEnum("platform_role").default("user").notNull(),
  /** Bumped to invalidate every outstanding JWT for this user (forced logout). */
  tokenVersion: integer("token_version").default(0).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const events = pgTable("events", {
  id: uuid("id").primaryKey().defaultRandom(),
  title: varchar("title", { length: 200 }).notNull(),
  /** URL slug, unique. */
  slug: varchar("slug", { length: 120 }).notNull(),
  /** Only `published` (and `ended`) events are shown to customers. */
  status: eventStatusEnum("status").default("draft").notNull(),
  /** Home-page feature. A partial unique index allows only one `true`. */
  isFeatured: boolean("is_featured").default(false).notNull(),
  /** Card / home-hero blurb (~140 chars). */
  shortDescription: varchar("short_description", { length: 160 }),
  /** "About" — the long description on the event page. */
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
  /** Optional end time. Drives automatic bouncer-access expiry (see api/src/auth/permissions.ts). */
  endsAt: timestamp("ends_at", { withTimezone: true }),
  doorsOpenAt: timestamp("doors_open_at", { withTimezone: true }),
  startsAt: timestamp("starts_at", { withTimezone: true }),
  // Venue (venue = venue name, location = area text, maps_url above)
  address: text("address"),
  city: varchar("city", { length: 100 }),
  // Page content — every section is hidden when empty
  lineup: jsonb("lineup").$type<LineupItem[]>().default([]).notNull(),
  thingsToKnow: jsonb("things_to_know").$type<string[]>().default([]).notNull(),
  faqs: jsonb("faqs").$type<FaqItem[]>().default([]).notNull(),
  ageLimit: varchar("age_limit", { length: 20 }),
  dressCode: varchar("dress_code", { length: 200 }),
  /** Event-specific terms; empty = global terms. */
  terms: text("terms"),
  // Sales settings (is_ticketing_closed above is the manual "close all sales" switch;
  // capacity above is total people and is enforced)
  salesOpenAt: timestamp("sales_open_at", { withTimezone: true }),
  salesCloseAt: timestamp("sales_close_at", { withTimezone: true }),
  fewLeftThreshold: integer("few_left_threshold"),
  // Fees and GST. fee_value: paise for flat, basis points for percent. Rates in basis points.
  feeType: feeTypeEnum("fee_type").default("none").notNull(),
  feeValue: integer("fee_value").default(0).notNull(),
  feeApplies: feeAppliesEnum("fee_applies").default("per_pass").notNull(),
  gstRateBp: integer("gst_rate_bp").default(0).notNull(),
  gstAppliesTo: gstBaseEnum("gst_applies_to").default("fee").notNull(),
  priceDisplay: priceDisplayEnum("price_display").default("separate").notNull(),
  // Media (background_image_url above is the hero artwork)
  heroMobileImageUrl: text("hero_mobile_image_url"),
  artworkTreatment: artworkTreatmentEnum("artwork_treatment").default("original").notNull(),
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
    /** Number of entries this booking covers (group pass). ticket_price is the total. */
    ticketQuantity: integer("ticket_quantity").default(1).notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.eventId, table.userId] }),
    check("event_allowlist_ticket_quantity_positive", sql`${table.ticketQuantity} >= 1`),
  ]
);

export const tickets = pgTable(
  "tickets",
  {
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
  /** 'admitted' only once admitted_count = quantity. Partial entry keeps 'not_entered'. */
  entryStatus: entryStatusEnum("entry_status").default("not_entered").notNull(),
  /** Entries covered by this QR (group pass). */
  quantity: integer("quantity").default(1).notNull(),
  /** Entries already admitted. The CHECK constraint makes over-admission impossible. */
  admittedCount: integer("admitted_count").default(0).notNull(),
  /** One ticket (QR) per order line. Null only for tickets not yet linked to an order. */
  orderId: uuid("order_id").references((): AnyPgColumn => orders.id),
  orderItemId: uuid("order_item_id").references((): AnyPgColumn => orderItems.id),
  ticketOptionId: uuid("ticket_option_id").references((): AnyPgColumn => ticketOptions.id),
  /** Entry window copied from the ticket option at purchase. Stored now; enforced by the scanner later. */
  entryFrom: timestamp("entry_from", { withTimezone: true }),
  entryUntil: timestamp("entry_until", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("tickets_event_id_idx").on(table.eventId),
    uniqueIndex("tickets_order_item_uq").on(table.orderItemId),
    index("tickets_order_id_idx").on(table.orderId),
    check("tickets_quantity_positive", sql`${table.quantity} >= 1`),
    check(
      "tickets_admitted_count_range",
      sql`${table.admittedCount} >= 0 AND ${table.admittedCount} <= ${table.quantity}`
    ),
  ]
);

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

// ─── Staff access ────────────────────────────────────────────────────────────

/** Event-level staff assignment. Revoked or expired rows grant nothing. */
export const eventStaff = pgTable(
  "event_staff",
  {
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
  },
  (table) => [
    // At most one live assignment per user per event.
    uniqueIndex("event_staff_active_user_event_uq")
      .on(table.userId, table.eventId)
      .where(sql`${table.revokedAt} IS NULL`),
    index("event_staff_event_id_idx").on(table.eventId),
    index("event_staff_user_id_idx").on(table.userId),
  ]
);

/**
 * Pending staff invitation. Access is granted only when the invitee verifies an OTP
 * sent to the invited identifier, which converts the invitation into an event_staff row.
 */
export const staffInvitations = pgTable(
  "staff_invitations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    eventId: uuid("event_id").notNull().references(() => events.id),
    role: staffRoleEnum("role").notNull(),
    /** 'email' today. 'phone' is reserved; see CLAUDE.md "Staff invitations". */
    identifierType: varchar("identifier_type", { length: 10 }).notNull(),
    /** Normalised: lower-case email, or E.164 phone. */
    identifier: varchar("identifier", { length: 150 }).notNull(),
    invitedBy: uuid("invited_by").notNull().references(() => users.id),
    /** Optional expiry of the access the invitation grants. */
    accessExpiresAt: timestamp("access_expires_at", { withTimezone: true }),
    /** The invitation itself must be accepted before this. */
    inviteExpiresAt: timestamp("invite_expires_at", { withTimezone: true }).notNull(),
    acceptedAt: timestamp("accepted_at", { withTimezone: true }),
    acceptedUserId: uuid("accepted_user_id").references(() => users.id),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    revokedBy: uuid("revoked_by").references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("staff_invitations_open_uq")
      .on(table.eventId, table.identifierType, table.identifier)
      .where(sql`${table.acceptedAt} IS NULL AND ${table.revokedAt} IS NULL`),
    index("staff_invitations_identifier_idx").on(table.identifierType, table.identifier),
    check("staff_invitations_identifier_type", sql`${table.identifierType} IN ('email', 'phone')`),
  ]
);

/** One row per admission action (a group pass may produce several). */
export const ticketAdmissions = pgTable(
  "ticket_admissions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ticketId: uuid("ticket_id").notNull().references(() => tickets.id),
    eventId: uuid("event_id").notNull().references(() => events.id),
    quantity: integer("quantity").notNull(),
    admittedBy: uuid("admitted_by").notNull().references(() => users.id),
    method: varchar("method", { length: 10 }).notNull(),
    deviceId: varchar("device_id", { length: 64 }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("ticket_admissions_ticket_id_idx").on(table.ticketId),
    index("ticket_admissions_event_id_idx").on(table.eventId, table.createdAt),
    check("ticket_admissions_quantity_positive", sql`${table.quantity} >= 1`),
    check("ticket_admissions_method", sql`${table.method} IN ('qr', 'manual')`),
  ]
);

/** Append-only record of sensitive staff actions. Never store customer contact data here. */
export const auditLog = pgTable(
  "audit_log",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    actorUserId: uuid("actor_user_id").references(() => users.id),
    action: varchar("action", { length: 64 }).notNull(),
    eventId: uuid("event_id").references(() => events.id),
    targetType: varchar("target_type", { length: 32 }),
    targetId: varchar("target_id", { length: 64 }),
    details: jsonb("details").default({}).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("audit_log_event_id_idx").on(table.eventId, table.createdAt),
    index("audit_log_actor_idx").on(table.actorUserId, table.createdAt),
    index("audit_log_created_at_idx").on(table.createdAt),
  ]
);

// ─── Ticketing (migration 0002) ──────────────────────────────────────────────

/** Groups ticket options by sale period (Early bird, Phase 1, …). */
export const ticketPhases = pgTable(
  "ticket_phases",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    eventId: uuid("event_id").notNull().references(() => events.id),
    name: varchar("name", { length: 100 }).notNull(),
    sortOrder: integer("sort_order").default(0).notNull(),
    startsAt: timestamp("starts_at", { withTimezone: true }),
    endsAt: timestamp("ends_at", { withTimezone: true }),
    status: saleStatusEnum("status").default("open").notNull(),
    /** Optional cap on passes sold in this phase. */
    passCap: integer("pass_cap"),
    /** Open the next phase automatically when this one sells out or ends. */
    autoOpenNext: boolean("auto_open_next").default(false).notNull(),
    /** Set once the auto-open has fired, so it never re-opens a phase an admin closed. */
    autoAdvancedAt: timestamp("auto_advanced_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("ticket_phases_event_idx").on(table.eventId),
    check("ticket_phases_pass_cap_nonneg", sql`${table.passCap} IS NULL OR ${table.passCap} >= 0`),
  ]
);

export const ticketOptions = pgTable(
  "ticket_options",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    eventId: uuid("event_id").notNull().references(() => events.id),
    phaseId: uuid("phase_id").notNull().references(() => ticketPhases.id),
    name: varchar("name", { length: 100 }).notNull(),
    description: varchar("description", { length: 200 }),
    /** 1 = single pass; 2+ = group pass. Drives admission counts. */
    peoplePerPass: integer("people_per_pass").default(1).notNull(),
    pricePaise: integer("price_paise").notNull(),
    /** Passes available. NULL = no option limit (event capacity still applies). */
    quantity: integer("quantity"),
    entryFrom: timestamp("entry_from", { withTimezone: true }),
    entryUntil: timestamp("entry_until", { withTimezone: true }),
    minPerOrder: integer("min_per_order"),
    maxPerOrder: integer("max_per_order"),
    sortOrder: integer("sort_order").default(0).notNull(),
    visibility: visibilityEnum("visibility").default("visible").notNull(),
    status: saleStatusEnum("status").default("open").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("ticket_options_phase_idx").on(table.phaseId),
    index("ticket_options_event_idx").on(table.eventId),
    check("ticket_options_people_positive", sql`${table.peoplePerPass} >= 1`),
    check("ticket_options_price_nonneg", sql`${table.pricePaise} >= 0`),
    check("ticket_options_quantity_nonneg", sql`${table.quantity} IS NULL OR ${table.quantity} >= 0`),
    check(
      "ticket_options_order_limits",
      sql`(${table.minPerOrder} IS NULL OR ${table.minPerOrder} >= 1) AND (${table.maxPerOrder} IS NULL OR ${table.maxPerOrder} >= 1) AND (${table.minPerOrder} IS NULL OR ${table.maxPerOrder} IS NULL OR ${table.minPerOrder} <= ${table.maxPerOrder})`
    ),
  ]
);

/** One checkout or manual booking. Amounts in paise, frozen at purchase. */
export const orders = pgTable(
  "orders",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    eventId: uuid("event_id").notNull().references(() => events.id),
    userId: uuid("user_id").notNull().references(() => users.id),
    status: orderStatusEnum("status").notNull(),
    source: orderSourceEnum("source").notNull(),
    /** razorpay · cash · upi · complimentary */
    paymentMode: varchar("payment_mode", { length: 20 }).notNull(),
    razorpayOrderId: varchar("razorpay_order_id", { length: 100 }),
    razorpayPaymentId: varchar("razorpay_payment_id", { length: 100 }),
    subtotalPaise: integer("subtotal_paise").notNull(),
    feePaise: integer("fee_paise").default(0).notNull(),
    gstPaise: integer("gst_paise").default(0).notNull(),
    totalPaise: integer("total_paise").notNull(),
    /** Fee/GST configuration in force when the order was placed. */
    pricingSnapshot: jsonb("pricing_snapshot").default({}).notNull(),
    /** Pending online orders hold inventory until this time. */
    holdExpiresAt: timestamp("hold_expires_at", { withTimezone: true }),
    createdBy: uuid("created_by").references(() => users.id),
    note: text("note"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    confirmedAt: timestamp("confirmed_at", { withTimezone: true }),
  },
  (table) => [
    index("orders_event_idx").on(table.eventId, table.status),
    index("orders_user_idx").on(table.userId),
    uniqueIndex("orders_razorpay_order_uq").on(table.razorpayOrderId),
  ]
);

/** One line per ticket option in an order. Everything is a copy taken at purchase. */
export const orderItems = pgTable(
  "order_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orderId: uuid("order_id").notNull().references(() => orders.id),
    ticketOptionId: uuid("ticket_option_id").references(() => ticketOptions.id),
    phaseId: uuid("phase_id").references(() => ticketPhases.id),
    optionName: varchar("option_name", { length: 100 }).notNull(),
    passes: integer("passes").notNull(),
    peoplePerPass: integer("people_per_pass").notNull(),
    unitPricePaise: integer("unit_price_paise").notNull(),
    unitFeePaise: integer("unit_fee_paise").default(0).notNull(),
    unitGstPaise: integer("unit_gst_paise").default(0).notNull(),
    entryFrom: timestamp("entry_from", { withTimezone: true }),
    entryUntil: timestamp("entry_until", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("order_items_order_idx").on(table.orderId),
    index("order_items_option_idx").on(table.ticketOptionId),
    check("order_items_passes_positive", sql`${table.passes} >= 1`),
    check("order_items_people_positive", sql`${table.peoplePerPass} >= 1`),
  ]
);

/** Past Events sets (several per event). */
export const eventSets = pgTable(
  "event_sets",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    eventId: uuid("event_id").notNull().references(() => events.id),
    title: varchar("title", { length: 200 }).notNull(),
    artist: varchar("artist", { length: 200 }),
    youtubeUrl: text("youtube_url"),
    audioUrl: text("audio_url"),
    durationSeconds: integer("duration_seconds"),
    thumbnailTreatment: artworkTreatmentEnum("thumbnail_treatment").default("original").notNull(),
    sortOrder: integer("sort_order").default(0).notNull(),
    isPublished: boolean("is_published").default(false).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("event_sets_event_idx").on(table.eventId, table.sortOrder)]
);

/** Per-event "notify me" signups. HMO admin only (contains contact details). */
export const notifySignups = pgTable(
  "notify_signups",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    eventId: uuid("event_id").notNull().references(() => events.id),
    name: varchar("name", { length: 100 }),
    /** Stored lower-cased. */
    email: varchar("email", { length: 150 }).notNull(),
    phoneNumber: varchar("phone_number", { length: 20 }),
    userId: uuid("user_id").references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [uniqueIndex("notify_signups_event_email_uq").on(table.eventId, table.email)]
);
