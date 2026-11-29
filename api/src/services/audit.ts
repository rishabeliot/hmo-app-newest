/**
 * Append-only audit trail for sensitive staff actions.
 * Store ids and changed values only — never customer emails, phones, names or DOB.
 */
import { db } from '../../../lib/db';
import { auditLog } from '../../../lib/db/schema';

type Executor = Pick<typeof db, 'insert'>;

export type AuditAction =
  | 'event.create'
  | 'event.update'
  | 'event.ticketing_changed'
  | 'event.waitlisting_changed'
  | 'attendee.add'
  | 'attendee.payment_mode_changed'
  | 'attendee.price_changed'
  | 'attendee.quantity_changed'
  | 'attendees.export'
  | 'waitlist.promote'
  | 'ticket.force_confirm'
  | 'ticket.admit'
  | 'staff.invite'
  | 'staff.invitation_revoked'
  | 'staff.invitation_accepted'
  | 'staff.revoke'
  | 'user.force_logout'
  | 'ticketing.settings_changed'
  | 'fees.changed'
  | 'phase.create'
  | 'phase.update'
  | 'phase.delete'
  | 'phase.auto_opened'
  | 'option.create'
  | 'option.update'
  | 'option.delete'
  | 'booking.manual_create'
  | 'set.create'
  | 'set.update'
  | 'set.delete';

export async function audit(
  exec: Executor,
  entry: {
    actorUserId: string | null;
    action: AuditAction;
    eventId?: string | null;
    targetType?: string;
    targetId?: string;
    details?: Record<string, unknown>;
  }
): Promise<void> {
  await exec.insert(auditLog).values({
    actorUserId: entry.actorUserId,
    action: entry.action,
    eventId: entry.eventId ?? null,
    targetType: entry.targetType ?? null,
    targetId: entry.targetId ?? null,
    details: entry.details ?? {},
  });
}

/** For staff identifiers in audit details: keeps the domain, hides most of the local part. */
export function maskEmail(email: string): string {
  const [local, domain] = email.split('@');
  return `${local.slice(0, 2)}***@${domain ?? ''}`;
}
