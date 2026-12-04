/**
 * The permission matrix — the single place that decides what each role may do.
 * Route handlers ask for a permission (requirePermission); they never check roles.
 */

export const PERMISSIONS = [
  'events.read_all',
  'events.read_assigned',
  'events.create',
  'events.update',
  'events.delete',
  'attendees.read_full', // name, contact, price, payment mode, booking + ticket status
  'attendees.read_limited', // names and pass quantities, entry progress — no contact details, DOB or payment details
  'attendees.export',
  'waitlist.read',
  'notify.read', // per-event notify-me signups (contact details) — HMO admin only
  'waitlist.manage',
  'tickets.manage',
  'payments.manage',
  'payments.force_confirm',
  'analytics.read',
  'scanner.access',
  'scanner.admit',
  'scanner.attendee_list', // names + quantities only
  'scanner.entry_stats',
  'staff.read',
  'staff.invite_partner',
  'staff.invite_bouncer',
  'staff.revoke',
  'audit.read',
  'sets.manage', // Past sets on the home page
  'platform.manage',
] as const;

export type Permission = (typeof PERMISSIONS)[number];
export type PlatformRole = 'user' | 'hmo_admin';
export type StaffRole = 'partner' | 'bouncer';

/** Permissions that only make sense platform-wide. Event assignments can never grant them. */
export const PLATFORM_ONLY: ReadonlySet<Permission> = new Set<Permission>([
  'events.read_all',
  'events.create',
  'events.delete',
  'audit.read',
  'sets.manage',
  'platform.manage',
]);

export const PLATFORM_ROLE_PERMISSIONS: Record<PlatformRole, ReadonlySet<Permission>> = {
  hmo_admin: new Set(PERMISSIONS),
  user: new Set(),
};

export const EVENT_ROLE_PERMISSIONS: Record<StaffRole, ReadonlySet<Permission>> = {
  partner: new Set<Permission>([
    'events.read_assigned',
    'analytics.read',
    'attendees.read_limited',
    'attendees.export',
    'scanner.access',
    'scanner.admit',
    'scanner.attendee_list',
    'scanner.entry_stats',
    'staff.read',
    'staff.invite_bouncer',
    'staff.revoke', // bouncers only — see permissionToManage()
  ]),
  bouncer: new Set<Permission>([
    'scanner.access',
    'scanner.admit',
    'scanner.attendee_list',
    'scanner.entry_stats',
  ]),
};

// Sanity: no event role may hold a platform-only permission.
for (const [role, perms] of Object.entries(EVENT_ROLE_PERMISSIONS)) {
  for (const p of perms) {
    if (PLATFORM_ONLY.has(p)) throw new Error(`event role ${role} must not hold platform permission ${p}`);
  }
}

/** Inviting or revoking a staff member of `role` additionally requires this permission. */
export function permissionToManage(role: StaffRole): Permission {
  return role === 'partner' ? 'staff.invite_partner' : 'staff.invite_bouncer';
}

// ─── Assignment expiry ────────────────────────────────────────────────────────

/** Bouncer access lasts until the event's ends_at plus this grace period. */
export const BOUNCER_GRACE_AFTER_END_MS = 6 * 60 * 60 * 1000;
/**
 * Events without ends_at: bouncer access lasts this long after event_date. event_date is
 * often stored as local midnight of the event day, so 36h covers a late-night event.
 */
export const BOUNCER_DEFAULT_WINDOW_MS = 36 * 60 * 60 * 1000;

export function effectiveAssignmentExpiry(
  assignment: { role: StaffRole; expiresAt: Date | null },
  event: { eventDate: Date; endsAt: Date | null }
): Date | null {
  const explicit = assignment.expiresAt;
  if (assignment.role !== 'bouncer') return explicit;
  const auto = event.endsAt
    ? new Date(event.endsAt.getTime() + BOUNCER_GRACE_AFTER_END_MS)
    : new Date(event.eventDate.getTime() + BOUNCER_DEFAULT_WINDOW_MS);
  return explicit && explicit < auto ? explicit : auto;
}

// ─── Evaluation ───────────────────────────────────────────────────────────────

export type ActiveAssignment = {
  id: string;
  eventId: string;
  role: StaffRole;
  expiresAt: Date | null; // effective expiry
  eventTitle: string;
  eventDate: Date;
};

export type StaffAccess = {
  userId: string;
  email: string;
  name: string | null;
  platformRole: PlatformRole;
  /** Only live assignments: not revoked and not past their effective expiry. */
  assignments: ActiveAssignment[];
};

export function can(access: StaffAccess, permission: Permission, eventId?: string | null): boolean {
  if (PLATFORM_ROLE_PERMISSIONS[access.platformRole].has(permission)) return true;
  if (PLATFORM_ONLY.has(permission) || !eventId) return false;
  const a = access.assignments.find((x) => x.eventId === eventId);
  return !!a && EVENT_ROLE_PERMISSIONS[a.role].has(permission);
}

/** Every permission the user holds for an event (used by the UI to shape itself). */
export function permissionsFor(access: StaffAccess, eventId: string): Permission[] {
  return PERMISSIONS.filter((p) => can(access, p, eventId));
}

export function hasAnyStaffAccess(access: StaffAccess): boolean {
  return access.platformRole === 'hmo_admin' || access.assignments.length > 0;
}
