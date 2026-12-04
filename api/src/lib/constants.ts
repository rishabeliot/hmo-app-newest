/** Payment modes accepted from admin endpoints (event_allowlist.payment_mode is a plain varchar). */
export const PAYMENT_MODES = ['razorpay', 'cash_div', 'cash_ted'] as const;
export type PaymentMode = (typeof PAYMENT_MODES)[number];

export function isPaymentMode(v: unknown): v is PaymentMode {
  return typeof v === 'string' && (PAYMENT_MODES as readonly string[]).includes(v);
}

/** Largest group pass an admin may set. A DB CHECK enforces >= 1; this caps fat-finger values. */
export const MAX_TICKET_QUANTITY = 20;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export function normaliseEmail(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const e = v.trim().toLowerCase();
  return e.length <= 150 && EMAIL_RE.test(e) ? e : null;
}
