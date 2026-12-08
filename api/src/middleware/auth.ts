import type { NextFunction, Request, Response } from 'express';
import { bearer, verifyCustomerToken, verifyStaffToken } from '../auth/tokens';
import { loadActiveAssignments, loadUserForAuth } from '../auth/access';
import { can, hasAnyStaffAccess, type Permission } from '../auth/permissions';
import { ah, HttpError, isUuid } from '../lib/http';

// ─── Customer sessions ───────────────────────────────────────────────────────

async function resolveCustomer(token: string) {
  let identity;
  try {
    identity = verifyCustomerToken(token);
  } catch {
    return null;
  }
  if (!isUuid(identity.userId)) return null;
  const user = await loadUserForAuth(identity.userId);
  if (!user || user.tokenVersion !== identity.tokenVersion) return null; // deleted or force-logged-out
  return { user_id: user.id, platform_role: user.platformRole };
}

export const requireAuth = ah(async (req: Request, res: Response, next: NextFunction) => {
  const token = bearer(req.headers.authorization);
  if (!token) {
    res.status(401).json({ error: 'Missing or malformed Authorization header' });
    return;
  }
  const user = await resolveCustomer(token);
  if (!user) {
    res.status(401).json({ error: 'Invalid or expired token' });
    return;
  }
  req.user = user;
  next();
});

export const optionalAuth = ah(async (req: Request, res: Response, next: NextFunction) => {
  const token = bearer(req.headers.authorization);
  if (!token) {
    next();
    return;
  }
  // Public routes: a token that's invalid, expired or for a deleted / logged-out account is
  // treated as no login at all, so a stale cookie never breaks the events pages.
  const user = await resolveCustomer(token);
  if (user) req.user = user;
  next();
});

// ─── Staff sessions ──────────────────────────────────────────────────────────

/**
 * Verifies the staff token, rejects stale token versions (forced logout), and loads
 * the user's current platform role and live event assignments from the database.
 */
export const requireStaff = ah(async (req: Request, _res: Response, next: NextFunction) => {
  const token = bearer(req.headers.authorization);
  if (!token) throw new HttpError(401, 'unauthenticated', 'Team login required');
  let identity;
  try {
    identity = verifyStaffToken(token);
  } catch {
    throw new HttpError(401, 'session_expired', 'Your login has expired. Please log in again.');
  }
  if (!isUuid(identity.userId)) throw new HttpError(401, 'session_expired', 'Your login has expired. Please log in again.');
  // User and assignments in parallel (one round trip instead of two).
  const [user, assignments] = await Promise.all([loadUserForAuth(identity.userId), loadActiveAssignments(identity.userId)]);
  if (!user || user.tokenVersion !== identity.tokenVersion) {
    throw new HttpError(401, 'session_revoked', 'You have been logged out. Please log in again.');
  }
  const access = { userId: user.id, email: user.email, name: user.name, platformRole: user.platformRole, assignments };
  if (!hasAnyStaffAccess(access)) {
    throw new HttpError(403, 'no_staff_access', 'This account no longer has team access');
  }
  req.staff = access;
  next();
});

/** Where the event a request acts on comes from. */
export type EventSource =
  | { param: string } // a UUID route parameter that is the event id
  | ((req: Request) => Promise<string | null>); // derived from another record (ticket, waitlist entry)

/**
 * Central authorisation gate for every staff route. Must run after requireStaff.
 *  - Platform permissions: granted by platform role only.
 *  - Event permissions: hmo_admin, or a live assignment on *that* event whose role grants it.
 * The event id is taken from the URL or derived from the target record — never trusted
 * from a body field alone — so changing an id in a request cannot reach another event.
 */
export function requirePermission(permission: Permission, source?: EventSource) {
  return ah(async (req: Request, _res: Response, next: NextFunction) => {
    const access = req.staff;
    if (!access) throw new HttpError(401, 'unauthenticated', 'Team login required');

    let eventId: string | null = null;
    if (source) {
      if (typeof source === 'function') {
        eventId = await source(req);
      } else {
        const raw = req.params[source.param];
        if (!isUuid(raw)) throw new HttpError(404, 'not_found', 'Not found');
        eventId = raw;
      }
      if (!eventId) throw new HttpError(404, 'not_found', 'Not found');
    }

    if (!can(access, permission, eventId)) {
      throw new HttpError(403, 'forbidden', 'You do not have permission to do this');
    }
    if (eventId) req.eventId = eventId;
    next();
  });
}

/** For handlers that need a second, data-dependent permission check. */
export function assertPermission(req: Request, permission: Permission, eventId?: string | null): void {
  if (!req.staff || !can(req.staff, permission, eventId)) {
    throw new HttpError(403, 'forbidden', 'You do not have permission to do this');
  }
}
