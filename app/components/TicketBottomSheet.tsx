"use client";

import { useState, useMemo } from "react";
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
}

const pkgKey = (pkgId: string | null) => pkgId ?? "__default";

export default function TicketBottomSheet({ open, onClose, event, pricing }: Props) {
  const router = useRouter();
  // One entry per pass in the cart, per package: the type (e.g. À la carte / Unlimited)
  // chosen for that pass. Lets one order mix types, e.g. 2× General admission with one of each.
  const [passes, setPasses] = useState<Record<string, (string | null)[]>>({});

  // Only show packages for the current on-sale stage
  const currentPackages = useMemo(() => {
    const pkgs = pricing.packages.length > 0 ? pricing.packages : [null];
    return pkgs.map((pkg) => {
      const pkgId = pkg?.id ?? null;
      // Prices for every type of this package, in the event's type order
      const prices = pricing.currentPrices.filter((p) => p.packageId === pkgId);
      // Types actually on sale for this package (a type with no price can't be chosen)
      const types = pricing.types.filter((t) => prices.some((p) => p.typeId === t.id));
      return { pkg, prices, types };
    });
  }, [pricing]);

  /** Default type for a new pass: the first type on sale (by sort order), e.g. À la carte. */
  function defaultTypeFor(prices: CurrentPrice[], types: TicketType[]): string | null {
    return types[0]?.id ?? prices[0]?.typeId ?? null;
  }

  function addPass(pkgId: string | null, prices: CurrentPrice[], types: TicketType[]) {
    const typeId = defaultTypeFor(prices, types);
    setPasses((prev) => ({ ...prev, [pkgKey(pkgId)]: [...(prev[pkgKey(pkgId)] ?? []), typeId] }));
  }

  /** Removes the most recently added pass of this package. */
  function removePass(pkgId: string | null) {
    setPasses((prev) => ({ ...prev, [pkgKey(pkgId)]: (prev[pkgKey(pkgId)] ?? []).slice(0, -1) }));
  }

  function setPassType(pkgId: string | null, index: number, typeId: string) {
    setPasses((prev) => {
      const list = [...(prev[pkgKey(pkgId)] ?? [])];
      list[index] = typeId;
      return { ...prev, [pkgKey(pkgId)]: list };
    });
  }

  // Cart for checkout: passes grouped by (package, type). Same shape as before.
  const cart: CartItem[] = useMemo(() => {
    const items: CartItem[] = [];
    for (const { pkg, prices } of currentPackages) {
      const pkgId = pkg?.id ?? null;
      for (const typeId of passes[pkgKey(pkgId)] ?? []) {
        const price = prices.find((p) => p.typeId === typeId) ?? prices[0];
        if (!price) continue;
        const existing = items.find((c) => c.packageId === pkgId && c.typeId === price.typeId);
        if (existing) {
          existing.quantity += 1;
        } else {
          items.push({
            packageId: pkgId,
            typeId: price.typeId,
            quantity: 1,
            price: price.price,
            packageName: price.packageName,
            typeName: price.typeName,
            attendeeCount: price.attendeeCount,
          });
        }
      }
    }
    return items;
  }, [passes, currentPackages]);

  const totalItems = cart.reduce((sum, c) => sum + c.quantity, 0);
  const totalPrice = cart.reduce((sum, c) => sum + c.price * c.quantity, 0);

  function handleCheckout() {
    if (cart.length === 0) return;
    track("checkout_started", { event_id: event.id, items: cart.length, total: totalPrice / 100 });
    sessionStorage.setItem("hmo_cart", JSON.stringify({ eventId: event.id, items: cart }));
    router.push(`/events/${event.id}/checkout`);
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
                style={{ background: "none", border: "none", color: "rgba(255,255,255,0.6)", fontSize: "24px", cursor: "pointer", padding: "4px", lineHeight: 1 }}
              >
                &times;
              </button>
            </div>

            {/* Scrollable content */}
            <div style={{ flex: 1, overflowY: "auto", padding: "0 20px" }}>
              {currentPackages.map(({ pkg, prices, types }) => {
                const pkgId = pkg?.id ?? null;
                const pkgPasses = passes[pkgKey(pkgId)] ?? [];
                const qty = pkgPasses.length;
                // Headline price = the default type's price (what one tap of + adds)
                const defaultType = defaultTypeFor(prices, types);
                const price = prices.find((p) => p.typeId === defaultType) ?? prices[0];
                const displayPrice = price ? `\u20B9${price.price / 100}` : "\u2014";
                const attendees = price?.attendeeCount ?? pkg?.attendeeCount ?? 1;
                const pkgName = pkg?.name ?? "General admission";
                const showTypeChoice = types.length > 1 && qty > 0;

                return (
                  <div key={pkgId ?? "single"} style={{ padding: "14px 0", borderBottom: "1px solid rgba(255,255,255,.08)" }}>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start" }}>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <p style={{ fontFamily: "var(--font-dm-sans)", fontSize: "16px", fontWeight: 700, color: "#F2F0F3", margin: 0 }}>
                          {pkgName}
                        </p>
                        <p style={{ fontFamily: "var(--font-dm-sans)", fontSize: "14px", fontWeight: 400, color: "rgba(255,255,255,0.5)", margin: "2px 0 0" }}>
                          {displayPrice} &middot; {attendees} {attendees === 1 ? "person" : "people"}
                        </p>
                        {attendees > 1 && (
                          <p style={{ fontFamily: "var(--font-dm-sans)", fontSize: "13px", fontWeight: 400, color: "rgba(255,255,255,0.35)", margin: "4px 0 0" }}>
                            {attendees} entries on one QR code
                          </p>
                        )}
                      </div>

                      {/* Stepper or + button */}
                      {qty === 0 ? (
                        <button
                          onClick={() => addPass(pkgId, prices, types)}
                          aria-label={`Add ${pkgName}`}
                          style={{
                            width: "44px",
                            height: "44px",
                            borderRadius: "2px",
                            border: "1px solid rgba(255,255,255,0.15)",
                            background: "none",
                            color: "#F2F0F3",
                            fontSize: "20px",
                            cursor: "pointer",
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "center",
                            flexShrink: 0,
                            marginLeft: "12px",
                          }}
                        >
                          +
                        </button>
                      ) : (
                        <div
                          style={{
                            display: "flex",
                            alignItems: "center",
                            border: "1px solid rgba(255,255,255,0.15)",
                            borderRadius: "2px",
                            overflow: "hidden",
                            flexShrink: 0,
                            marginLeft: "12px",
                          }}
                        >
                          <button
                            onClick={() => removePass(pkgId)}
                            aria-label={`Remove one ${pkgName}`}
                            style={{ width: "44px", height: "44px", background: "none", border: "none", color: "white", fontSize: "18px", cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center" }}
                          >
                            &minus;
                          </button>
                          <span aria-live="polite" style={{ width: "28px", textAlign: "center", fontFamily: "var(--font-dm-sans)", fontSize: "15px", fontWeight: 600, color: "#F2F0F3" }}>
                            {qty}
                          </span>
                          <button
                            onClick={() => addPass(pkgId, prices, types)}
                            aria-label={`Add another ${pkgName}`}
                            style={{ width: "44px", height: "44px", background: "none", border: "none", color: "#F2F0F3", fontSize: "18px", cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center" }}
                          >
                            +
                          </button>
                        </div>
                      )}
                    </div>

                    {/* Per-pass type choice: one row per pass, each defaulting to the first type */}
                    {showTypeChoice && (
                      <div style={{ marginTop: "12px", display: "flex", flexDirection: "column", gap: "12px" }}>
                        {pkgPasses.map((passType, index) => (
                          <div key={index} role="radiogroup" aria-label={`${pkgName} pass ${index + 1}`}>
                            {qty > 1 && (
                              <p style={{ fontFamily: "var(--font-dm-sans)", fontSize: "11px", fontWeight: 400, color: "#A29FA8", letterSpacing: "0.14em", textTransform: "uppercase", margin: "0 0 6px" }}>
                                Pass {index + 1}
                              </p>
                            )}
                            <div style={{ display: "flex", gap: "8px" }}>
                              {types.map((type) => {
                                const typePrice = prices.find((p) => p.typeId === type.id);
                                const checked = passType === type.id;
                                return (
                                  <button
                                    key={type.id}
                                    role="radio"
                                    aria-checked={checked}
                                    onClick={() => setPassType(pkgId, index, type.id)}
                                    style={{
                                      flex: 1,
                                      minHeight: "44px",
                                      padding: "12px 10px",
                                      borderRadius: "2px",
                                      background: checked ? "rgba(255,255,255,0.08)" : "rgba(255,255,255,0.02)",
                                      border: `1px solid ${checked ? "rgba(255,255,255,0.5)" : "rgba(255,255,255,0.12)"}`,
                                      color: "#F2F0F3",
                                      cursor: "pointer",
                                      textAlign: "left",
                                      display: "flex",
                                      gap: "10px",
                                      alignItems: "flex-start",
                                    }}
                                  >
                                    {/* Checkbox */}
                                    <span
                                      aria-hidden
                                      style={{
                                        width: "18px",
                                        height: "18px",
                                        flexShrink: 0,
                                        marginTop: "1px",
                                        borderRadius: "2px",
                                        border: `1px solid ${checked ? "#F2F0F3" : "rgba(255,255,255,0.35)"}`,
                                        background: checked ? "#F2F0F3" : "transparent",
                                        color: "#0A090C",
                                        fontSize: "13px",
                                        fontWeight: 800,
                                        lineHeight: "16px",
                                        textAlign: "center",
                                      }}
                                    >
                                      {checked ? "✓" : ""}
                                    </span>
                                    <span style={{ minWidth: 0 }}>
                                      <span style={{ display: "block", fontFamily: "var(--font-dm-sans)", fontSize: "14px", fontWeight: 700, color: "#F2F0F3" }}>
                                        {type.name}
                                      </span>
                                      {typePrice && (
                                        <span style={{ display: "block", fontFamily: "var(--font-dm-sans)", fontSize: "12px", fontWeight: 400, color: "rgba(255,255,255,0.5)", marginTop: "2px" }}>
                                          {"₹"}{typePrice.price / 100}
                                        </span>
                                      )}
                                      {/* Descriptions only on the first row, so 5 passes don't repeat them 5 times */}
                                      {index === 0 && type.description && (
                                        <span style={{ display: "block", fontFamily: "var(--font-dm-sans)", fontSize: "11px", fontWeight: 400, color: "rgba(255,255,255,0.35)", marginTop: "4px", lineHeight: 1.3 }}>
                                          {type.description}
                                        </span>
                                      )}
                                    </span>
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}

              {/* Bottom spacer */}
              <div style={{ height: "80px" }} />
            </div>

            {/* Fixed bottom bar */}
            <div
              style={{
                borderTop: "1px solid rgba(255,255,255,0.1)",
                padding: "14px 20px",
                paddingBottom: "max(14px, env(safe-area-inset-bottom))",
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                background: "#0A090C",
              }}
            >
              <div>
                {totalItems > 0 ? (
                  <p style={{ fontFamily: "var(--font-dm-sans)", fontSize: "14px", fontWeight: 400, color: "#F2F0F3", margin: 0 }}>
                    {totalItems} {totalItems === 1 ? "pass" : "passes"} &middot; &#x20B9;{totalPrice / 100}
                  </p>
                ) : (
                  <>
                    <p style={{ fontFamily: "var(--font-dm-sans)", fontSize: "14px", fontWeight: 700, color: "#F2F0F3", margin: 0 }}>
                      No tickets yet
                    </p>
                    <p style={{ fontFamily: "var(--font-dm-sans)", fontSize: "12px", fontWeight: 400, color: "rgba(255,255,255,0.4)", margin: "2px 0 0" }}>
                      Tap + to add
                    </p>
                  </>
                )}
              </div>
              <button
                onClick={handleCheckout}
                disabled={totalItems === 0}
                style={{
                  padding: "12px 28px",
                  borderRadius: "2px",
                  background: totalItems > 0 ? "#F2F0F3" : "rgba(255,255,255,0.1)",
                  border: "none",
                  color: totalItems > 0 ? "#0A090C" : "rgba(255,255,255,0.3)",
                  fontFamily: "var(--font-dm-sans)",
                  fontSize: "15px",
                  fontWeight: 700,
                  cursor: totalItems > 0 ? "pointer" : "default",
                }}
              >
                Checkout
              </button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
