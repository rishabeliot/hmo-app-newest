"use client";

import { formatRupees } from "@/lib/pricing";
import { muted } from "../ui";

export type Stats = {
  total_booked: number;
  total_revenue: number;
  ticket_revenue: number;
  fee_revenue: number;
  gst_collected: number;
  revenue_razorpay: number;
  revenue_cash: number;
  revenue_upi: number;
  complimentary_bookings: number;
  passes_sold: number;
  people_booked: number;
  capacity: number | null;
  total_entries: number;
  admitted_entries: number;
};

function Card({ label, value, sub, wide }: { label: string; value: string; sub?: string; wide?: boolean }) {
  return (
    <div className="glass" style={{ flex: wide ? "2 1 240px" : "1 1 140px", borderRadius: "12px", padding: "16px" }}>
      <p style={{ margin: "0 0 4px", color: "rgba(255,255,255,0.5)", fontSize: "12px", fontFamily: "var(--font-dm-sans)" }}>{label}</p>
      <p style={{ margin: sub ? "0 0 6px" : 0, color: "#fff", fontSize: "28px", fontFamily: "var(--font-jersey)", lineHeight: 1 }}>{value}</p>
      {sub && <span style={{ ...muted, fontSize: "12px" }}>{sub}</span>}
    </div>
  );
}

/** Revenue and ticket cards (HMO admin and partners). */
export function OverviewCards({ stats, error }: { stats: Stats | null; error: boolean }) {
  if (error) return <p style={{ ...muted, fontSize: "13px" }}>Could not load stats</p>;
  if (!stats)
    return (
      <div style={{ display: "flex", gap: "12px", flexWrap: "wrap" }}>
        {[0, 1, 2, 3].map((i) => (
          <div key={i} style={{ flex: "1 1 140px", height: "84px", background: "rgba(255,255,255,0.08)", borderRadius: "12px" }} />
        ))}
      </div>
    );
  const breakdown = [
    stats.revenue_razorpay ? `Online ${formatRupees(stats.revenue_razorpay)}` : null,
    stats.revenue_cash ? `Cash ${formatRupees(stats.revenue_cash)}` : null,
    stats.revenue_upi ? `UPI ${formatRupees(stats.revenue_upi)}` : null,
    stats.complimentary_bookings ? `${stats.complimentary_bookings} comp` : null,
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <div style={{ display: "flex", gap: "12px", flexWrap: "wrap" }}>
      <Card label="Tickets sold" value={String(stats.passes_sold)} sub={`${stats.total_booked} bookings`} />
      <Card label="People" value={stats.capacity != null ? `${stats.people_booked} / ${stats.capacity}` : String(stats.people_booked)} sub={stats.capacity != null ? "booked of capacity" : "booked"} />
      <Card
        label="Revenue"
        value={formatRupees(stats.total_revenue)}
        sub={[breakdown, stats.fee_revenue || stats.gst_collected ? `incl. fees ${formatRupees(stats.fee_revenue)}, GST ${formatRupees(stats.gst_collected)}` : null].filter(Boolean).join(" · ") || undefined}
        wide
      />
      <Card label="Entered" value={`${stats.admitted_entries} / ${stats.total_entries}`} />
    </div>
  );
}
