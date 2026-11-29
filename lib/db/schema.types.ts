import type { InferSelectModel, InferInsertModel } from "drizzle-orm";
import type { users, events, eventAllowlist, tickets, waitlist, eventStaff, staffInvitations, ticketAdmissions, auditLog, ticketPhases, ticketOptions, orders, orderItems, eventSets, notifySignups } from "./schema";

export type User = InferSelectModel<typeof users>;
export type Event = InferSelectModel<typeof events>;
export type EventAllowlist = InferSelectModel<typeof eventAllowlist>;
export type Ticket = InferSelectModel<typeof tickets>;
export type Waitlist = InferSelectModel<typeof waitlist>;
export type EventStaff = InferSelectModel<typeof eventStaff>;
export type StaffInvitation = InferSelectModel<typeof staffInvitations>;
export type TicketAdmission = InferSelectModel<typeof ticketAdmissions>;
export type AuditLogEntry = InferSelectModel<typeof auditLog>;
export type PlatformRole = User["platformRole"];
export type StaffRole = EventStaff["role"];

export type NewUser = InferInsertModel<typeof users>;
export type NewEvent = InferInsertModel<typeof events>;
export type NewEventAllowlist = InferInsertModel<typeof eventAllowlist>;
export type NewTicket = InferInsertModel<typeof tickets>;
export type NewWaitlist = InferInsertModel<typeof waitlist>;

export type AllowlistBookingStatus = 'invited' | 'pending' | 'confirmed';
export type AllowlistPaymentMode = 'razorpay' | 'cash_div' | 'cash_ted' | 'cash_g' | 'cash_utu' | 'cash_elli';
export type TicketPhase = InferSelectModel<typeof ticketPhases>;
export type TicketOption = InferSelectModel<typeof ticketOptions>;
export type Order = InferSelectModel<typeof orders>;
export type OrderItem = InferSelectModel<typeof orderItems>;
export type EventSet = InferSelectModel<typeof eventSets>;
export type NotifySignup = InferSelectModel<typeof notifySignups>;
