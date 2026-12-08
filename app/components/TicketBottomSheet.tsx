"use client";

import { useState, useMemo, useEffect } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { useRouter } from "next/navigation";
import { track } from "@/lib/analytics";

interface Stage {
  id: string;
  name: string;
  description: string | null;
  startsAt: string;
  endsAt: string;
  sortOrder: number;
}

interface Package {
  id: string;
  name: string;
  attendeeCount: number;
  sortOrder: number;
}

interface TicketType {
  id: string;
  name: string;
  description: string | null;
  sortOrder: number;
}

interface CurrentPrice {
  packageId: string | null;
  packageName: string | null;
  typeId: string | null;
  typeName: string | null;
  /** The ticket's description (package, else type). */
  description?: string | null;
  price: number;
  unitPrice: number;
  attendeeCount: number;
}

interface PricingData {
  defaultPrice: number;
  stages: Stage[];
  packages: Package[];
  types: TicketType[];
  currentStage: { id: string; name: string } | null;
  currentPrices: CurrentPrice[];
}

interface EventInfo {
  id: string;
  /** URL slug ("hmo-365"); links use it when present. */
  slug?: string;
  title: string;
  eventDate: string;
}

export interface CartItem {
  packageId: string | null;
  typeId: string | null;
  quantity: number;
  price: number;
  packageName: string | null;
  typeName: string | null;
  attendeeCount: number;
}

interface Props {
  open: boolean;
  onClose: () => void;
  event: EventInfo;
  pricing: PricingData;
  /** Called with the number of passes in the cart whenever it changes. */
  onCountChange?: (count: number) => void;
}

/** Most passes of one ticket in a single order (matches the design). */
const MAX_PER_TICKET = 10;

const rowKey = (p: { packageId: string | null; typeId: string | null }) => `${p.packageId ?? "-"}:${p.typeId ?? "-"}`;

/**
 * Ticket picker. Every priced ticket (package × type combination on sale now) is its own
 * row with a − n + stepper; there is no separate option picker. To sell "Unlimited", add it
 * as its own ticket in admin.
 */
export default function TicketBottomSheet({ open, onClose, event, pricing, onCountChange }: Props) {
  const router = useRouter();
  const [qty, setQty] = useState<Record<string, number>>({});

  // One row per priced combination, in package order then type order.
  const rows = useMemo(() => {
    const pkgOrder = new Map(pricing.packages.map((p, i) => [p.id, i]));
    const typeOrder = new Map(pricing.types.map((t, i) => [t.id, i]));
    const typeById = new Map(pricing.types.map((t) => [t.id, t]));
    const multipleTypes = pricing.types.length > 1;
    return [...pricing.currentPrices]
      .sort((a, b) =>
        (pkgOrder.get(a.packageId ?? "") ?? 0) - (pkgOrder.get(b.packageId ?? "") ?? 0) ||
        (typeOrder.get(a.typeId ?? "") ?? 0) - (typeOrder.get(b.typeId ?? "") ?? 0))
      .map((p) => {
        const base = p.packageName ?? "General admission";
        const name = multipleTypes && p.typeName ? `${base} · ${p.typeName}` : base;
        const description = p.description ?? (p.typeId ? typeById.get(p.typeId)?.description ?? null : null);
        return { key: rowKey(p), price: p, name, description };
      });
  }, [pricing]);

  const cart: CartItem[] = useMemo(
    () =>
      rows
        .filter((r) => (qty[r.key] ?? 0) > 0)
        .map((r) => ({
          packageId: r.price.packageId,
          typeId: r.price.typeId,
          quantity: qty[r.key],
          price: r.price.price,
          packageName: r.price.packageName,
          typeName: r.price.typeName,
          attendeeCount: r.price.attendeeCount,
        })),
    [rows, qty]
  );

  const totalItems = cart.reduce((sum, c) => sum + c.quantity, 0);
  const totalPeople = cart.reduce((sum, c) => sum + c.quantity * c.attendeeCount, 0);
  const totalPrice = cart.reduce((sum, c) => sum + c.price * c.quantity, 0);

  useEffect(() => {
    onCountChange?.(totalItems);
  }, [totalItems, onCountChange]);

  function change(key: string, delta: number) {
    setQty((prev) => {
      const next = Math.min(MAX_PER_TICKET, Math.max(0, (prev[key] ?? 0) + delta));
      return { ...prev, [key]: next };
    });
  }

  function handleCheckout() {
    if (cart.length === 0) return;
    track("checkout_started", { event_id: event.id, items: cart.length, total: totalPrice / 100 });
    sessionStorage.setItem("hmo_cart", JSON.stringify({ eventId: event.id, slug: event.slug, items: cart }));
    router.push(`/events/${event.slug ?? event.id}/checkout`);
  }

  const eventDateStr = new Date(event.eventDate).toLocaleDateString("en-IN", { day: "numeric", month: "short" });

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(0,0,0,0.7)",
            zIndex: 50,
            display: "flex",
            alignItems: "flex-end",
          }}
          onClick={onClose}
        >
          <motion.div
            initial={{ y: "100%" }}
            animate={{ y: 0 }}
            exit={{ y: "100%" }}
            transition={{ type: "spring", damping: 30, stiffness: 300 }}
            onClick={(e) => e.stopPropagation()}
            style={{
              width: "100%",
              maxHeight: "85dvh",
              background: "#0A090C",
              borderRadius: "12px 12px 0 0",
              border: "1px solid rgba(255,255,255,.1)",
              borderBottom: "none",
              display: "flex",
              flexDirection: "column",
            }}
          >
            {/* Drag handle */}
            <div style={{ display: "flex", justifyContent: "center", padding: "12px 0 4px" }}>
              <div style={{ width: "36px", height: "4px", borderRadius: "2px", background: "rgba(255,255,255,0.2)" }} />
            </div>

            {/* Header */}
            <div style={{ padding: "8px 20px 16px", display: "flex", justifyContent: "space-between", alignItems: "flex-start" }}>
              <div>
                <h2 style={{ fontFamily: "var(--font-dm-sans)", fontSize: "32px", fontWeight: 800, color: "#F2F0F3", margin: 0 }}>
                  TICKETS
                </h2>
                <p style={{ fontFamily: "var(--font-dm-sans)", fontSize: "13px", fontWeight: 400, color: "rgba(255,255,255,0.5)", margin: "4px 0 0" }}>
                  {event.title} &middot; {eventDateStr}
                </p>
              </div>
              <button
                onClick={onClose}
                aria-label="Close"
                style={{ width: "44px", height: "44px", background: "none", border: "none", color: "rgba(255,255,255,0.6)", fontSize: "24px", cursor: "pointer", lineHeight: 1 }}
              >
                &times;
              </button>
            </div>

            {/* Ticket rows */}
            <div style={{ flex: 1, overflowY: "auto", padding: "0 20px" }}>
              {rows.map((r) => {
                const q = qty[r.key] ?? 0;
                const people = r.price.attendeeCount;
                return (
                  <div
                    key={r.key}
                    style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "14px", padding: "14px 0", borderBottom: "1px solid rgba(255,255,255,.08)" }}
                  >
                    <div style={{ flex: 1, minWidth: 0, fontFamily: "var(--font-dm-sans)" }}>
                      <p style={{ fontSize: "16px", fontWeight: 700, color: "#F2F0F3", margin: 0 }}>{r.name}</p>
                      <p style={{ fontSize: "14px", color: "rgba(255,255,255,0.5)", margin: "2px 0 0", fontVariantNumeric: "tabular-nums" }}>
                        {"₹"}{r.price.price / 100} &middot; {people} {people === 1 ? "person" : "people"}
                      </p>
                      {(r.description || people > 1) && (
                        <p style={{ fontSize: "13px", color: "rgba(255,255,255,0.35)", margin: "4px 0 0", lineHeight: 1.4 }}>
                          {r.description ?? `${people} entries on one QR code`}
                        </p>
                      )}
                    </div>

                    {q === 0 ? (
                      <button
                        onClick={() => change(r.key, 1)}
                        aria-label={`Add ${r.name}`}
                        style={{ width: "44px", height: "44px", borderRadius: "2px", border: "1px solid rgba(255,255,255,0.15)", background: "none", color: "#F2F0F3", fontSize: "20px", cursor: "pointer", flexShrink: 0 }}
                      >
                        +
                      </button>
                    ) : (
                      <div style={{ display: "flex", alignItems: "center", border: "1px solid rgba(255,255,255,0.24)", borderRadius: "2px", flexShrink: 0 }}>
                        <button
                          onClick={() => change(r.key, -1)}
                          aria-label={`Remove one ${r.name}`}
                          style={{ width: "44px", height: "44px", background: "none", border: "none", color: "#F2F0F3", fontSize: "18px", cursor: "pointer" }}
                        >
                          &minus;
                        </button>
                        <span aria-live="polite" style={{ width: "26px", textAlign: "center", fontFamily: "var(--font-dm-sans)", fontSize: "15px", fontWeight: 600, color: "#F2F0F3", fontVariantNumeric: "tabular-nums" }}>
                          {q}
                        </span>
                        <button
                          onClick={() => change(r.key, 1)}
                          disabled={q >= MAX_PER_TICKET}
                          aria-label={`Add another ${r.name}`}
                          style={{ width: "44px", height: "44px", background: "none", border: "none", color: q >= MAX_PER_TICKET ? "rgba(255,255,255,.3)" : "#F2F0F3", fontSize: "18px", cursor: q >= MAX_PER_TICKET ? "default" : "pointer" }}
                        >
                          +
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
              <div style={{ height: "16px" }} />
            </div>

            {/* Footer */}
            <div
              style={{
                borderTop: "1px solid rgba(255,255,255,0.1)",
                padding: "14px 20px",
                paddingBottom: "max(14px, env(safe-area-inset-bottom))",
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: "12px",
                background: "#0A090C",
                fontFamily: "var(--font-dm-sans)",
              }}
            >
              <div>
                {totalItems > 0 ? (
                  <>
                    <p style={{ fontSize: "15px", fontWeight: 600, color: "#F2F0F3", margin: 0, fontVariantNumeric: "tabular-nums" }}>
                      {totalItems} {totalItems === 1 ? "pass" : "passes"} &middot; &#x20B9;{totalPrice / 100}
                    </p>
                    <p style={{ fontSize: "12px", color: "rgba(255,255,255,0.4)", margin: "2px 0 0" }}>
                      {totalPeople} {totalPeople === 1 ? "person" : "people"}
                    </p>
                  </>
                ) : (
                  <>
                    <p style={{ fontSize: "14px", fontWeight: 700, color: "#F2F0F3", margin: 0 }}>No tickets yet</p>
                    <p style={{ fontSize: "12px", color: "rgba(255,255,255,0.4)", margin: "2px 0 0" }}>Tap + to add</p>
                  </>
                )}
              </div>
              <button
                onClick={handleCheckout}
                disabled={totalItems === 0}
                style={{
                  height: "52px",
                  padding: "0 22px",
                  borderRadius: "2px",
                  background: totalItems > 0 ? "#F2F0F3" : "rgba(255,255,255,0.1)",
                  border: "none",
                  color: totalItems > 0 ? "#0A090C" : "rgba(255,255,255,0.3)",
                  fontFamily: "var(--font-dm-sans)",
                  fontSize: "16px",
                  fontWeight: 700,
                  cursor: totalItems > 0 ? "pointer" : "default",
                  fontVariantNumeric: "tabular-nums",
                  whiteSpace: "nowrap",
                }}
              >
                {totalItems > 0 ? `Checkout (${totalItems})` : "Checkout"}
              </button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
