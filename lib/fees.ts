// Booking fee and GST from an event's settings (events.fee_* / gst_* columns).
// One implementation shared by checkout (display) and, later, the API (charge), so the
// amount shown always equals the amount charged. All amounts are paise.

export type FeeType = "none" | "flat" | "percent";
export type FeeApplies = "per_pass" | "per_order";
export type GstBase = "fee" | "ticket_and_fee";

export interface EventFeeSettings {
  /** 'none' = no booking fee. */
  feeType: FeeType;
  /** Paise for 'flat'; basis points for 'percent' (500 = 5%). */
  feeValue: number;
  /** For 'flat' fees: charge once per pass or once per order. */
  feeApplies: FeeApplies;
  /** GST in basis points (1800 = 18%). 0 = no GST line. */
  gstRateBp: number;
  /** What GST is charged on. */
  gstAppliesTo: GstBase;
}

export interface FeeBreakdown {
  subtotal: number;
  fee: number;
  gst: number;
  total: number;
}

export function computeFees(subtotal: number, passes: number, s: EventFeeSettings): FeeBreakdown {
  let fee = 0;
  if (s.feeType === "percent") {
    fee = Math.round((subtotal * s.feeValue) / 10000);
  } else if (s.feeType === "flat") {
    fee = s.feeApplies === "per_pass" ? s.feeValue * passes : s.feeValue;
  }
  const gstBase = s.gstAppliesTo === "ticket_and_fee" ? subtotal + fee : fee;
  const gst = s.gstRateBp > 0 ? Math.round((gstBase * s.gstRateBp) / 10000) : 0;
  return { subtotal, fee, gst, total: subtotal + fee + gst };
}

/** "+ fees & GST", "+ fees", "+ GST" or "" — for "from ₹X onwards" lines. */
export function extrasLabel(s: EventFeeSettings): string {
  const hasFee = s.feeType !== "none" && s.feeValue > 0;
  const hasGst = s.gstRateBp > 0 && (hasFee || s.gstAppliesTo === "ticket_and_fee");
  if (hasFee && hasGst) return "+ fees & GST";
  if (hasFee) return "+ fees";
  if (hasGst) return "+ GST";
  return "";
}

/** "₹1,800" / "₹1,800.50" from paise. */
export function formatRupees(paise: number): string {
  const r = paise / 100;
  return `₹${r.toLocaleString("en-IN", { minimumFractionDigits: Number.isInteger(r) ? 0 : 2, maximumFractionDigits: 2 })}`;
}
