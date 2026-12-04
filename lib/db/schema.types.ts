import type { InferSelectModel, InferInsertModel } from "drizzle-orm";
import type { users, events, eventAllowlist, tickets, waitlist, ticketStages, ticketPackages, ticketTypes, priceMatrix, eventStaff, staffInvitations, ticketAdmissions, auditLog, notifySignups, pastSets } from "./schema";
export type { LineupItem, FaqItem } from "./schema";

export type User = InferSelectModel<typeof users>;
export type Event = InferSelectModel<typeof events>;
export type EventAllowlist = InferSelectModel<typeof eventAllowlist>;
export type Ticket = InferSelectModel<typeof tickets>;
export type Waitlist = InferSelectModel<typeof waitlist>;
export type TicketStage = InferSelectModel<typeof ticketStages>;
export type TicketPackage = InferSelectModel<typeof ticketPackages>;
export type TicketType = InferSelectModel<typeof ticketTypes>;
export type PriceMatrix = InferSelectModel<typeof priceMatrix>;
export type EventStaff = InferSelectModel<typeof eventStaff>;
export type StaffInvitation = InferSelectModel<typeof staffInvitations>;
export type TicketAdmission = InferSelectModel<typeof ticketAdmissions>;
export type AuditLogEntry = InferSelectModel<typeof auditLog>;
export type NotifySignup = InferSelectModel<typeof notifySignups>;
export type PastSet = InferSelectModel<typeof pastSets>;

export type NewUser = InferInsertModel<typeof users>;
export type NewEvent = InferInsertModel<typeof events>;
export type NewEventAllowlist = InferInsertModel<typeof eventAllowlist>;
export type NewTicket = InferInsertModel<typeof tickets>;
export type NewWaitlist = InferInsertModel<typeof waitlist>;
export type NewTicketStage = InferInsertModel<typeof ticketStages>;
export type NewTicketPackage = InferInsertModel<typeof ticketPackages>;
export type NewTicketType = InferInsertModel<typeof ticketTypes>;
export type NewPriceMatrix = InferInsertModel<typeof priceMatrix>;

export type AllowlistBookingStatus = 'invited' | 'pending' | 'confirmed';
export type AllowlistPaymentMode = 'razorpay' | 'cash_div' | 'cash_ted' | 'cash_g' | 'cash_utu' | 'cash_elli';
