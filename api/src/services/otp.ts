import crypto from 'crypto';
import redis from './redis';
import { resend, sendStaffOtpEmail } from './mailer';

/**
 * Two OTP namespaces share one implementation:
 *  - customer: otp:{email} / otp_rl:{email}            (unchanged keys)
 *  - staff:    staff_otp:{email} / staff_otp_rl:{email} (admin portal)
 * Codes from one namespace cannot be used in the other.
 */
type Namespace = 'customer' | 'staff';
const KEYS: Record<Namespace, { code: string; rl: string }> = {
  customer: { code: 'otp', rl: 'otp_rl' },
  staff: { code: 'staff_otp', rl: 'staff_otp_rl' },
};

export const OTP_TTL_SECONDS = 300;
const RATE_LIMIT_MAX = 3;
const RATE_LIMIT_WINDOW_SECONDS = 600;
/** Wrong guesses allowed per issued code before it is discarded. */
const MAX_VERIFY_ATTEMPTS = 5;

async function rateLimit(ns: Namespace, email: string): Promise<boolean> {
  const key = `${KEYS[ns].rl}:${email}`;
  const count = await redis.incr(key);
  if (count === 1) await redis.expire(key, RATE_LIMIT_WINDOW_SECONDS);
  return count <= RATE_LIMIT_MAX;
}

async function issue(ns: Namespace, email: string): Promise<string> {
  const otp = crypto.randomInt(100000, 1000000).toString();
  await redis.set(`${KEYS[ns].code}:${email}`, otp, 'EX', OTP_TTL_SECONDS);
  await redis.del(`${KEYS[ns].code}_attempts:${email}`);
  return otp;
}

async function verify(ns: Namespace, email: string, otp: string): Promise<boolean> {
  const key = `${KEYS[ns].code}:${email}`;
  const stored = await redis.get(key);
  if (!stored) return false;
  const a = Buffer.from(stored);
  const b = Buffer.from(String(otp));
  if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
    await redis.del(key, `${KEYS[ns].code}_attempts:${email}`);
    return true;
  }
  if (ns === 'staff') {
    // Staff codes unlock PII and admin actions: cap guesses per code.
    const attemptsKey = `${KEYS[ns].code}_attempts:${email}`;
    const attempts = await redis.incr(attemptsKey);
    if (attempts === 1) await redis.expire(attemptsKey, OTP_TTL_SECONDS);
    if (attempts >= MAX_VERIFY_ATTEMPTS) await redis.del(key);
  }
  return false;
}

// ─── Customer (behaviour unchanged) ──────────────────────────────────────────

export function checkRateLimit(email: string): Promise<boolean> {
  return rateLimit('customer', email);
}

export async function sendOtp(email: string): Promise<void> {
  const otp = await issue('customer', email);
  const { error } = await resend.emails.send({
    from: process.env.EMAIL_FROM!,
    to: email,
    subject: 'Your HMO login code',
    text: `Your code is ${otp}. Valid for 5 minutes.`,
  });
  if (error) throw new Error(`Resend: ${error.message}`);
}

export function verifyOtp(email: string, otp: string): Promise<boolean> {
  return verify('customer', email, otp);
}

// ─── Staff ───────────────────────────────────────────────────────────────────

export function checkStaffRateLimit(email: string): Promise<boolean> {
  return rateLimit('staff', email);
}

export async function sendStaffOtp(email: string): Promise<void> {
  const otp = await issue('staff', email);
  await sendStaffOtpEmail(email, otp);
}

export function verifyStaffOtp(email: string, otp: string): Promise<boolean> {
  return verify('staff', email, otp);
}
