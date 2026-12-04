/** Loads a user's current platform role and live event assignments from the database. */
import { and, eq, isNull } from 'drizzle-orm';
import { db } from '../../../lib/db';
import { events, eventStaff, users } from '../../../lib/db/schema';
import { effectiveAssignmentExpiry, type StaffAccess } from './permissions';

export async function loadUserForAuth(userId: string) {
  const [user] = await db
    .select({
      id: users.id,
      email: users.email,
      name: users.name,
      platformRole: users.platformRole,
      tokenVersion: users.tokenVersion,
    })
    .from(users)
    .where(eq(users.id, userId));
  return user ?? null;
}

export async function loadActiveAssignments(userId: string, now = new Date()) {
  const rows = await db
    .select({
      id: eventStaff.id,
      eventId: eventStaff.eventId,
      role: eventStaff.role,
      expiresAt: eventStaff.expiresAt,
      eventTitle: events.title,
      eventDate: events.eventDate,
      endsAt: events.endsAt,
    })
    .from(eventStaff)
    .innerJoin(events, eq(events.id, eventStaff.eventId))
    .where(and(eq(eventStaff.userId, userId), isNull(eventStaff.revokedAt)));

  return rows
    .map((r) => ({
      id: r.id,
      eventId: r.eventId,
      role: r.role,
      eventTitle: r.eventTitle,
      eventDate: r.eventDate,
      expiresAt: effectiveAssignmentExpiry(r, r),
    }))
    .filter((r) => !r.expiresAt || r.expiresAt > now);
}

export async function loadStaffAccess(user: NonNullable<Awaited<ReturnType<typeof loadUserForAuth>>>): Promise<StaffAccess> {
  return {
    userId: user.id,
    email: user.email,
    name: user.name,
    platformRole: user.platformRole,
    assignments: await loadActiveAssignments(user.id),
  };
}
