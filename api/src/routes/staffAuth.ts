/**
 * Staff (admin portal) authentication: POST /auth/staff/send-otp, /auth/staff/verify-otp.
 *
 * Differences from customer login (routes/auth.ts), by design:
 *  - OTPs are only sent to emails with staff standing: an hmo_admin, a live event
 *    assignment, or an open invitation. Responses do not reveal which.
 *  - Verifying never auto-allowlists events or triggers any customer onboarding.
 *    A users row is created only when accepting an invitation for a new email.
 *  - Issues a short-lived staff token (12h) with the staff audience.
 */
import { Router } from 'express';
import { and, eq, gt, isNull } from 'drizzle-orm';
import { db } from '../../../lib/db';
import { eventStaff, staffInvitations, users } from '../../../lib/db/schema';
import { ah, HttpError } from '../lib/http';
import { normaliseEmail } from '../lib/constants';
import { checkStaffRateLimit, sendStaffOtp, verifyStaffOtp } from '../services/otp';
import { loadStaffAccess, loadUserForAuth } from '../auth/access';
import { hasAnyStaffAccess } from '../auth/permissions';
import { signStaffToken, STAFF_SESSION_SECONDS } from '../auth/tokens';
import { audit } from '../services/audit';

const router = Router();

async function openInvitations(email: string) {
  return db
    .select()
    .from(staffInvitations)
    .where(
      and(
        eq(staffInvitations.identifierType, 'email'),
        eq(staffInvitations.identifier, email),
        isNull(staffInvitations.acceptedAt),
        isNull(staffInvitations.revokedAt),
        gt(staffInvitations.inviteExpiresAt, new Date())
      )
    );
}

async function hasStaffStanding(email: string): Promise<boolean> {
  const [user] = await db.select({ id: users.id }).from(users).where(eq(users.email, email));
  if (user) {
    const u = await loadUserForAuth(user.id);
    if (u && hasAnyStaffAccess(await loadStaffAccess(u))) return true;
  }
  return (await openInvitations(email)).length > 0;
}

const GENERIC_SENT = { message: 'If this email has team access, a login code has been sent.' };

router.post(
  '/send-otp',
  ah(async (req, res) => {
    const email = normaliseEmail(req.body?.email);
    if (!email) throw new HttpError(400, 'bad_request', 'A valid email address is required');

    if (!(await checkStaffRateLimit(email))) {
      throw new HttpError(429, 'rate_limited', 'Too many code requests. Try again in 10 minutes.');
    }
    if (await hasStaffStanding(email)) {
      try {
        await sendStaffOtp(email);
      } catch (err) {
        const reason = err instanceof Error ? err.message : String(err);
        if (process.env.NODE_ENV === 'production') {
          console.error('[staff send-otp] email send failed:', reason);
          throw new HttpError(502, 'email_failed', 'Could not send the login code. Try again shortly.');
        }
        // Local development (e.g. placeholder RESEND_API_KEY): the code is already in Redis.
        console.warn(`[staff send-otp] email not sent (${reason}). Dev: redis-cli GET staff_otp:${email}`);
      }
    }
    res.json(GENERIC_SENT);
  })
);

router.post(
  '/verify-otp',
  ah(async (req, res) => {
    const email = normaliseEmail(req.body?.email);
    const otp = req.body?.otp;
    if (!email || typeof otp !== 'string' || !/^\d{6}$/.test(otp)) {
      throw new HttpError(400, 'bad_request', 'email and a 6-digit code are required');
    }
    if (!(await verifyStaffOtp(email, otp))) {
      throw new HttpError(401, 'invalid_otp', 'Invalid or expired code');
    }

    // Accept any open invitations for this email (this OTP proves control of it).
    const invites = await openInvitations(email);
    if (invites.length > 0) {
      await db.transaction(async (tx) => {
        await tx.insert(users).values({ email }).onConflictDoNothing();
        const [user] = await tx.select({ id: users.id }).from(users).where(eq(users.email, email));
        for (const inv of invites) {
          // One live assignment per user per event: the newest invitation replaces the old role.
          await tx
            .update(eventStaff)
            .set({ revokedAt: new Date(), revokedBy: inv.invitedBy })
            .where(and(eq(eventStaff.userId, user.id), eq(eventStaff.eventId, inv.eventId), isNull(eventStaff.revokedAt)));
          const [assignment] = await tx
            .insert(eventStaff)
            .values({
              userId: user.id,
              eventId: inv.eventId,
              role: inv.role,
              invitedBy: inv.invitedBy,
              invitationId: inv.id,
              expiresAt: inv.accessExpiresAt,
            })
            .returning({ id: eventStaff.id });
          await tx
            .update(staffInvitations)
            .set({ acceptedAt: new Date(), acceptedUserId: user.id })
            .where(eq(staffInvitations.id, inv.id));
          await audit(tx, {
            actorUserId: user.id,
            action: 'staff.invitation_accepted',
            eventId: inv.eventId,
            targetType: 'event_staff',
            targetId: assignment.id,
            details: { invitation_id: inv.id, role: inv.role },
          });
        }
      });
    }

    const [row] = await db.select({ id: users.id }).from(users).where(eq(users.email, email));
    const user = row ? await loadUserForAuth(row.id) : null;
    const access = user ? await loadStaffAccess(user) : null;
    if (!user || !access || !hasAnyStaffAccess(access)) {
      throw new HttpError(403, 'no_staff_access', "This account doesn't have team access.");
    }

    res.json({
      token: signStaffToken(user),
      expires_in: STAFF_SESSION_SECONDS,
      platform_role: access.platformRole,
    });
  })
);

export default router;
