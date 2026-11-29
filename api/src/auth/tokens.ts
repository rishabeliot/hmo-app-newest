/**
 * JWTs are identity-only: { user_id, token_version }. Roles and permissions are never
 * read from a token — they are resolved from the database on every request.
 *
 * Two audiences keep customer and staff sessions separate:
 *  - customer: `hmo_jwt` cookie, 30 days (unchanged lifetime)
 *  - staff:    `hmo_staff_jwt` cookie, STAFF_SESSION_SECONDS (12 hours)
 * A customer token can never be used against /admin, and vice versa.
 */
import jwt from 'jsonwebtoken';

export const CUSTOMER_AUDIENCE = 'hmo-customer';
export const STAFF_AUDIENCE = 'hmo-staff';
export const CUSTOMER_SESSION_SECONDS = 60 * 60 * 24 * 30;
export const STAFF_SESSION_SECONDS = 60 * 60 * 12;

export type TokenIdentity = { userId: string; tokenVersion: number };

function secret(): string {
  const s = process.env.JWT_SECRET;
  if (!s) throw new Error('JWT_SECRET is not configured');
  return s;
}

export function signCustomerToken(user: { id: string; tokenVersion: number }): string {
  return jwt.sign({ user_id: user.id, token_version: user.tokenVersion }, secret(), {
    algorithm: 'HS256',
    audience: CUSTOMER_AUDIENCE,
    expiresIn: CUSTOMER_SESSION_SECONDS,
  });
}

export function signStaffToken(user: { id: string; tokenVersion: number }): string {
  return jwt.sign({ user_id: user.id, token_version: user.tokenVersion }, secret(), {
    algorithm: 'HS256',
    audience: STAFF_AUDIENCE,
    expiresIn: STAFF_SESSION_SECONDS,
  });
}

type RawPayload = { user_id?: unknown; token_version?: unknown; aud?: unknown };

/**
 * Customer tokens issued before this change carry { user_id, is_admin } and no audience.
 * They stay valid (as token_version 0) so customers are not logged out by the deploy;
 * their is_admin claim is ignored. Staff tokens are rejected here.
 */
export function verifyCustomerToken(token: string): TokenIdentity {
  const p = jwt.verify(token, secret(), { algorithms: ['HS256'] }) as RawPayload;
  if (p.aud === STAFF_AUDIENCE) throw new Error('staff token used for customer API');
  if (p.aud !== undefined && p.aud !== CUSTOMER_AUDIENCE) throw new Error('unexpected audience');
  if (typeof p.user_id !== 'string') throw new Error('missing user_id');
  const tv = p.token_version === undefined ? 0 : p.token_version;
  if (typeof tv !== 'number') throw new Error('bad token_version');
  return { userId: p.user_id, tokenVersion: tv };
}

/** Staff tokens must carry the staff audience and an explicit token_version. */
export function verifyStaffToken(token: string): TokenIdentity {
  const p = jwt.verify(token, secret(), { algorithms: ['HS256'], audience: STAFF_AUDIENCE }) as RawPayload;
  if (typeof p.user_id !== 'string' || typeof p.token_version !== 'number') {
    throw new Error('malformed staff token');
  }
  return { userId: p.user_id, tokenVersion: p.token_version };
}

export function bearer(header: string | undefined): string | null {
  return header?.startsWith('Bearer ') ? header.slice(7) : null;
}
