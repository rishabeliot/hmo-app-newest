/**
 * Ticket pricing — shared by the API (orders, availability) and the admin UI (previews).
 * All amounts are integer paise; rates are basis points (1800 = 18%). Rounding is
 * half-up to the nearest paisa, per pass, so a line total is always unit × passes.
 */

export type FeeConfig = {
  feeType: "none" | "flat" | "percent";
  /** Paise when flat; basis points when percent. */
  feeValue: number;
  feeApplies: "per_pass" | "per_order";
  gstRateBp: number;
  gstAppliesTo: "fee" | "ticket_and_fee";
  priceDisplay: "separate" | "included";
};

export const NO_FEES: FeeConfig = {
  feeType: "none",
  feeValue: 0,
  feeApplies: "per_pass",
  gstRateBp: 0,
  gstAppliesTo: "fee",
  priceDisplay: "separate",
};

const bp = (amount: number, basisPoints: number) => Math.round((amount * basisPoints) / 10000);

function feeOn(amount: number, cfg: FeeConfig): number {
  if (cfg.feeType === "flat") return cfg.feeValue;
  if (cfg.feeType === "percent") return bp(amount, cfg.feeValue);
  return 0;
}

export type PassBreakdown = { price: number; fee: number; gst: number; total: number; display: number };

/** What one pass costs. Per-order fees are not included here (see orderTotals). */
export function passBreakdown(pricePaise: number, cfg: FeeConfig): PassBreakdown {
  const fee = cfg.feeApplies === "per_pass" ? feeOn(pricePaise, cfg) : 0;
  const gstBase = cfg.gstAppliesTo === "fee" ? fee : pricePaise + fee;
  const gst = bp(gstBase, cfg.gstRateBp);
  const total = pricePaise + fee + gst;
  return { price: pricePaise, fee, gst, total, display: cfg.priceDisplay === "included" ? total : pricePaise };
}

export type OrderTotals = {
  lines: (PassBreakdown & { passes: number })[];
  subtotal: number;
  /** Per-pass fees plus any per-order fee. */
  fee: number;
  orderFee: number;
  gst: number;
  total: number;
};

/**
 * Totals for an order. A per-order fee is charged once, on the ticket subtotal when it
 * is a percentage, and is always shown as its own line (it can't be folded into a pass).
 */
export function orderTotals(lines: { unitPricePaise: number; passes: number }[], cfg: FeeConfig): OrderTotals {
  const priced = lines.map((l) => ({ ...passBreakdown(l.unitPricePaise, cfg), passes: l.passes }));
  const subtotal = priced.reduce((s, l) => s + l.price * l.passes, 0);
  const passFees = priced.reduce((s, l) => s + l.fee * l.passes, 0);
  const passGst = priced.reduce((s, l) => s + l.gst * l.passes, 0);
  const orderFee = cfg.feeApplies === "per_order" && subtotal > 0 ? feeOn(subtotal, cfg) : 0;
  const orderFeeGst = bp(orderFee, cfg.gstRateBp); // GST on the fee applies in both GST modes
  const fee = passFees + orderFee;
  const gst = passGst + orderFeeGst;
  return { lines: priced, subtotal, fee, orderFee, gst, total: subtotal + fee + gst };
}

/**
 * "₹X onwards": the cheapest open, available single (1-person) pass, as displayed;
 * if no single pass is available, the cheapest available pass of any size.
 */
export function startingPrice(
  options: { pricePaise: number; peoplePerPass: number; available: boolean }[],
  cfg: FeeConfig
): number | null {
  const open = options.filter((o) => o.available);
  const singles = open.filter((o) => o.peoplePerPass === 1);
  const pool = singles.length > 0 ? singles : open;
  if (pool.length === 0) return null;
  return Math.min(...pool.map((o) => passBreakdown(o.pricePaise, cfg).display));
}

export function formatRupees(paise: number): string {
  const r = paise / 100;
  return `₹${r.toLocaleString("en-IN", { minimumFractionDigits: Number.isInteger(r) ? 0 : 2, maximumFractionDigits: 2 })}`;
}
