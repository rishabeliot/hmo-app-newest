/**
 * Staff management, forced logout and audit log.
 *
 *   GET    /admin/events/:id/staff                          staff.read
 *   POST   /admin/events/:id/staff/invitations              staff.invite_partner | staff.invite_bouncer
 *   DELETE /admin/events/:id/staff/invitations/:invitationId staff.revoke + invite permission for that role
 *   DELETE /admin/events/:id/staff/:assignmentId            staff.revoke + invite permission for that role
 *   GET    /admin/staff                                     platform.manage  (all events)
 *   POST   /admin/users/:userId/force-logout                platform.manage
 *   POST   /admin/me/logout-all                             any staff session (self)
 *   GET    /admin/audit                                     audit.read
 *
 * HMO admins manage partners and bouncers. Partners can invite/revoke bouncers on
 * their own events only (EVENT_ROLE_PERMISSIONS + permissionToManage()).
 */
import { Router } from 'express';
import { and, desc, eq, gt, isNull, lt, sql, type AnyColumn } from 'drizzle-orm';
import { db } from '../../../lib/db';
import { auditLog, events, eventStaff, staffInvitations, users } from '../../../lib/db/schema';
import { assertPermission, requirePermission } from '../middleware/auth';
import { effectiveAssignmentExpiry, permissionToManage, type StaffRole } from '../auth/permissions';
import { ah, badRequest, HttpError, isUuid, notFound, requireUuid } from '../lib/http';
import { normaliseEmail } from '../lib/constants';
import { audit, maskEmail } from '../services/audit';
import { sendStaffInvitation } from '../services/mailer';

// requireStaff is mounted once for all /admin routers in app.ts.
const router = Router();
const byEventParam = { param: 'id' } as const;

export const INVITATION_TTL_DAYS = 7;

function parseRole(v: unknown): StaffRole {
  if (v !== 'partner' && v !== 'bouncer') badRequest("role must be 'partner' or 'bouncer'");
  return v;
}

/** Email of the staff member who invited/created a row (staff data, not customer data). */
const emailOf = (col: AnyColumn) => sql<string | null>`(SELECT u.email FROM users u WHERE u.id = ${col})`;

async function eventStaffView(eventId: string) {
  const now = new Date();
  const [event] = await db.select({ eventDate: events.eventDate, endsAt: events.endsAt }).from(events).where(eq(events.id, eventId));
  if (!event) notFound('Event not found');

  const assignments = await db
    .select({
      id: eventStaff.id,
      userId: eventStaff.userId,
      email: users.email,
      name: users.name,
      role: eventStaff.role,
      createdAt: eventStaff.createdAt,
      expiresAt: eventStaff.expiresAt,
      invitedByEmail: emailOf(eventStaff.invitedBy),
    })
    .from(eventStaff)
    .innerJoin(users, eq(users.id, eventStaff.userId))
    .where(and(eq(eventStaff.eventId, eventId), isNull(eventStaff.revokedAt)))
    .orderBy(eventStaff.role, eventStaff.createdAt);

  const invitations = await db
    .select({
      id: staffInvitations.id,
      identifier: staffInvitations.identifier,
      identifierType: staffInvitations.identifierType,
      role: staffInvitations.role,
      createdAt: staffInvitations.createdAt,
      inviteExpiresAt: staffInvitations.inviteExpiresAt,
      accessExpiresAt: staffInvitations.accessExpiresAt,
      invitedByEmail: emailOf(staffInvitations.invitedBy),
    })
    .from(staffInvitations)
    .where(
      and(
        eq(staffInvitations.eventId, eventId),
        isNull(staffInvitations.acceptedAt),
        isNull(staffInvitations.revokedAt),
        gt(staffInvitations.inviteExpiresAt, now)
      )
    )
    .orderBy(staffInvitations.createdAt);

  return {
    staff: assignments.map((a) => {
      const effective = effectiveAssignmentExpiry(a, event);
      return { ...a, effectiveExpiresAt: effective, active: !effective || effective > now };
    }),
    invitations,
  };
}

// GET /admin/events/:id/staff
router.get(
  '/events/:id/staff',
  requirePermission('staff.read', byEventParam),
  ah(async (req, res) => {
    res.json(await eventStaffView(req.eventId!));
  })
);

// POST /admin/events/:id/staff/invitations { email, role, access_expires_at? }
router.post(
  '/events/:id/staff/invitations',
  requirePermission('staff.read', byEventParam),
  ah(async (req, res) => {
    const eventId = req.eventId!;
    const role = parseRole(req.body?.role);
    assertPermission(req, permissionToManage(role), eventId);

    const identifierType = req.body?.identifier_type ?? 'email';
    if (identifierType === 'phone') {
      throw new HttpError(
        501,
        'phone_otp_unavailable',
        'Phone invitations are not available yet: no SMS/WhatsApp OTP provider is configured. Invite by email.'
      );
    }
    if (identifierType !== 'email') badRequest("identifier_type must be 'email'");
    const email = normaliseEmail(req.body?.email);
    if (!email) badRequest('A valid email address is required');

    let accessExpiresAt: Date | null = null;
    if (req.body?.access_expires_at != null && req.body.access_expires_at !== '') {
      accessExpiresAt = new Date(req.body.access_expires_at);
      if (isNaN(accessExpiresAt.getTime())) badRequest('access_expires_at must be an ISO date-time');
      if (accessExpiresAt <= new Date()) badRequest('access_expires_at must be in the future');
    }

    const [event] = await db.select({ id: events.id, title: events.title }).from(events).where(eq(events.id, eventId));
    if (!event) notFound('Event not found');

    const [existingUser] = await db
      .select({ id: users.id, platformRole: users.platformRole })
      .from(users)
      .where(eq(users.email, email));
    if (existingUser?.platformRole === 'hmo_admin') {
      throw new HttpError(409, 'conflict', 'This person is an HMO admin and already has full access');
    }
    if (existingUser) {
      const [live] = await db
        .select({ role: eventStaff.role })
        .from(eventStaff)
        .where(and(eq(eventStaff.userId, existingUser.id), eq(eventStaff.eventId, eventId), isNull(eventStaff.revokedAt)));
      if (live?.role === role) throw new HttpError(409, 'conflict', `Already a ${role} on this event`);
      // Changing someone's role on this event: only allowed if you may manage their current role too.
      if (live) assertPermission(req, permissionToManage(live.role), eventId);
    }

    const inviteExpiresAt = new Date(Date.now() + INVITATION_TTL_DAYS * 24 * 60 * 60 * 1000);
    let invitationId: string;
    try {
      invitationId = await db.transaction(async (tx) => {
        const [inv] = await tx
          .insert(staffInvitations)
          .values({ eventId, role, identifierType: 'email', identifier: email, invitedBy: req.staff!.userId, accessExpiresAt, inviteExpiresAt })
          .returning({ id: staffInvitations.id });
        await audit(tx, {
          actorUserId: req.staff!.userId,
          action: 'staff.invite',
          eventId,
          targetType: 'staff_invitation',
          targetId: inv.id,
          details: { role, identifier: maskEmail(email), access_expires_at: accessExpiresAt },
        });
        return inv.id;
      });
    } catch (err) {
      if ((err as { cause?: { code?: string }; code?: string })?.cause?.code === '23505' || (err as { code?: string })?.code === '23505') {
        throw new HttpError(409, 'conflict', 'An invitation for this email is already pending on this event');
      }
      throw err;
    }

    const base = process.env.ADMIN_APP_URL ?? process.env.CORS_ORIGIN ?? 'http://localhost:3000';
    let emailSent = true;
    try {
      await sendStaffInvitation(email, { eventTitle: event.title, role, loginUrl: `${base.replace(/\/$/, '')}/admin/login`, inviteExpiresAt });
    } catch (err) {
      emailSent = false;
      console.error('[staff invite] email failed:', err instanceof Error ? err.message : err);
    }
    res.status(201).json({ ok: true, invitation_id: invitationId, email_sent: emailSent, invite_expires_at: inviteExpiresAt });
  })
);

// DELETE /admin/events/:id/staff/invitations/:invitationId
router.delete(
  '/events/:id/staff/invitations/:invitationId',
  requirePermission('staff.revoke', byEventParam),
  ah(async (req, res) => {
    const invitationId = requireUuid(req.params.invitationId, 'invitationId');
    await db.transaction(async (tx) => {
      const [inv] = await tx
        .select()
        .from(staffInvitations)
        .where(and(eq(staffInvitations.id, invitationId), eq(staffInvitations.eventId, req.eventId!)))
        .for('update');
      if (!inv || inv.acceptedAt || inv.revokedAt) notFound('Pending invitation not found');
      assertPermission(req, permissionToManage(inv.role), req.eventId);
      await tx.update(staffInvitations).set({ revokedAt: new Date(), revokedBy: req.staff!.userId }).where(eq(staffInvitations.id, inv.id));
      await audit(tx, {
        actorUserId: req.staff!.userId,
        action: 'staff.invitation_revoked',
        eventId: req.eventId,
        targetType: 'staff_invitation',
        targetId: inv.id,
        details: { role: inv.role },
      });
    });
    res.json({ ok: true });
  })
);

// DELETE /admin/events/:id/staff/:assignmentId — revoke access (takes effect on the next request)
router.delete(
  '/events/:id/staff/:assignmentId',
  requirePermission('staff.revoke', byEventParam),
  ah(async (req, res) => {
    const assignmentId = requireUuid(req.params.assignmentId, 'assignmentId');
    await db.transaction(async (tx) => {
      const [a] = await tx
        .select()
        .from(eventStaff)
        .where(and(eq(eventStaff.id, assignmentId), eq(eventStaff.eventId, req.eventId!)))
        .for('update');
      if (!a || a.revokedAt) notFound('Team member not found');
      assertPermission(req, permissionToManage(a.role), req.eventId);
      await tx.update(eventStaff).set({ revokedAt: new Date(), revokedBy: req.staff!.userId }).where(eq(eventStaff.id, a.id));
      await audit(tx, {
        actorUserId: req.staff!.userId,
        action: 'staff.revoke',
        eventId: req.eventId,
        targetType: 'event_staff',
        targetId: a.id,
        details: { role: a.role, user_id: a.userId },
      });
    });
    res.json({ ok: true });
  })
);

// GET /admin/staff — every live assignment and pending invitation (HMO admin overview)
router.get(
  '/staff',
  requirePermission('platform.manage'),
  ah(async (_req, res) => {
    const staff = await db
      .select({
        id: eventStaff.id,
        userId: eventStaff.userId,
        email: users.email,
        name: users.name,
        role: eventStaff.role,
        eventId: eventStaff.eventId,
        eventTitle: events.title,
        eventDate: events.eventDate,
        endsAt: events.endsAt,
        expiresAt: eventStaff.expiresAt,
        createdAt: eventStaff.createdAt,
      })
      .from(eventStaff)
      .innerJoin(users, eq(users.id, eventStaff.userId))
      .innerJoin(events, eq(events.id, eventStaff.eventId))
      .where(isNull(eventStaff.revokedAt))
      .orderBy(desc(events.eventDate), eventStaff.role);
    const invitations = await db
      .select({
        id: staffInvitations.id,
        identifier: staffInvitations.identifier,
        role: staffInvitations.role,
        eventId: staffInvitations.eventId,
        eventTitle: events.title,
        inviteExpiresAt: staffInvitations.inviteExpiresAt,
      })
      .from(staffInvitations)
      .innerJoin(events, eq(events.id, staffInvitations.eventId))
      .where(and(isNull(staffInvitations.acceptedAt), isNull(staffInvitations.revokedAt), gt(staffInvitations.inviteExpiresAt, new Date())))
      .orderBy(desc(staffInvitations.createdAt));
    const now = new Date();
    res.json({
      staff: staff.map(({ endsAt, ...s }) => {
        const effective = effectiveAssignmentExpiry(s, { eventDate: s.eventDate, endsAt });
        return { ...s, effectiveExpiresAt: effective, active: !effective || effective > now };
      }),
      invitations,
    });
  })
);

async function bumpTokenVersion(userId: string, actorUserId: string, self: boolean) {
  await db.transaction(async (tx) => {
    const updated = await tx
      .update(users)
      .set({ tokenVersion: sql`${users.tokenVersion} + 1` })
      .where(eq(users.id, userId))
      .returning({ id: users.id });
    if (updated.length === 0) notFound('User not found');
    await audit(tx, { actorUserId, action: 'user.force_logout', targetType: 'user', targetId: userId, details: { self } });
  });
}

// POST /admin/users/:userId/force-logout — invalidates every session (staff and customer) for that user
router.post(
  '/users/:userId/force-logout',
  requirePermission('platform.manage'),
  ah(async (req, res) => {
    const userId = requireUuid(req.params.userId, 'userId');
    await bumpTokenVersion(userId, req.staff!.userId, userId === req.staff!.userId);
    res.json({ ok: true });
  })
);

// POST /admin/me/logout-all — sign this account out on every device
router.post(
  '/me/logout-all',
  ah(async (req, res) => {
    await bumpTokenVersion(req.staff!.userId, req.staff!.userId, true);
    res.json({ ok: true });
  })
);

// GET /admin/audit?event_id=&action=&before=&limit=
router.get(
  '/audit',
  requirePermission('audit.read'),
  ah(async (req, res) => {
    const conditions = [];
    if (req.query.event_id !== undefined) {
      if (!isUuid(req.query.event_id)) badRequest('event_id must be a UUID');
      conditions.push(eq(auditLog.eventId, req.query.event_id));
    }
    if (typeof req.query.action === 'string' && req.query.action) conditions.push(eq(auditLog.action, req.query.action));
    if (typeof req.query.before === 'string') {
      const before = new Date(req.query.before);
      if (isNaN(before.getTime())) badRequest('before must be an ISO date-time');
      conditions.push(lt(auditLog.createdAt, before));
    }
    const limit = Math.min(Math.max(Number(req.query.limit) || 50, 1), 200);
    const rows = await db
      .select({
        id: auditLog.id,
        action: auditLog.action,
        eventId: auditLog.eventId,
        eventTitle: events.title,
        targetType: auditLog.targetType,
        targetId: auditLog.targetId,
        details: auditLog.details,
        createdAt: auditLog.createdAt,
        actorUserId: auditLog.actorUserId,
        actorEmail: users.email,
      })
      .from(auditLog)
      .leftJoin(users, eq(users.id, auditLog.actorUserId))
      .leftJoin(events, eq(events.id, auditLog.eventId))
      .where(conditions.length ? and(...conditions) : undefined)
      .orderBy(desc(auditLog.createdAt))
      .limit(limit);
    res.json({ entries: rows, next_before: rows.length === limit ? rows[rows.length - 1].createdAt : null });
  })
);

export default router;
