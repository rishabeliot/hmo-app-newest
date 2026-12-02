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

export default function TicketBottomSheet({ open, onClose, event, pricing }: Props) {
  const router = useRouter();
  const [cart, setCart] = useState<CartItem[]>([]);
  // Which package is showing the type picker (null = none)
  const [typePickerForPkg, setTypePickerForPkg] = useState<string | null>(null);
  // Currently selected type per package
  const [selectedTypes, setSelectedTypes] = useState<Record<string, string>>(() => {
    const defaults: Record<string, string> = {};
    if (pricing.types.length > 0) {
      for (const pkg of pricing.packages) {
        defaults[pkg.id] = pricing.types[0].id;
      }
      defaults["__default"] = pricing.types[0].id;
    }
    return defaults;
  });

  const hasTypes = pricing.types.length > 0;

  // Only show packages for the current on-sale stage
  const currentPackages = useMemo(() => {
    const pkgs = pricing.packages.length > 0 ? pricing.packages : [null];
    return pkgs.map((pkg) => {
      const pkgId = pkg?.id ?? null;
      // Find prices for all types for this package
      const prices = pricing.currentPrices.filter((p) => p.packageId === pkgId);
      return { pkg, prices };
    });
  }, [pricing]);

  function getTypeForPkg(pkgId: string | null): string | null {
    if (!hasTypes) return null;
    return selectedTypes[pkgId ?? "__default"] ?? pricing.types[0]?.id ?? null;
  }

  function getCartQuantity(packageId: string | null, typeId: string | null) {
    return cart.find((c) => c.packageId === packageId && c.typeId === typeId)?.quantity ?? 0;
  }

  function getTotalQtyForPkg(packageId: string | null) {
    return cart.filter((c) => c.packageId === packageId).reduce((s, c) => s + c.quantity, 0);
  }

  function updateCart(packageId: string | null, typeId: string | null, delta: number, price: CurrentPrice) {
    setCart((prev) => {
      const existing = prev.find((c) => c.packageId === packageId && c.typeId === typeId);
      if (existing) {
        const newQty = Math.max(0, existing.quantity + delta);
        if (newQty === 0) return prev.filter((c) => c !== existing);
        return prev.map((c) => c === existing ? { ...c, quantity: newQty } : c);
      }
      if (delta > 0) {
        return [...prev, {
          packageId,
          typeId,
          quantity: 1,
          price: price.price,
          packageName: price.packageName,
          typeName: price.typeName,
          attendeeCount: price.attendeeCount,
        }];
      }
      return prev;
    });
  }

  function handlePlusTap(pkgId: string | null, prices: CurrentPrice[]) {
    if (hasTypes && prices.length > 1) {
      // Show type picker for this package
      setTypePickerForPkg(pkgId);
    } else {
      // No types or single type — add directly
      const typeId = getTypeForPkg(pkgId);
      const price = prices.find((p) => p.typeId === typeId) ?? prices[0];
      if (price) updateCart(pkgId, price.typeId, 1, price);
    }
  }

  function handleTypeSelect(pkgId: string | null, typeId: string, prices: CurrentPrice[]) {
    setSelectedTypes((prev) => ({ ...prev, [pkgId ?? "__default"]: typeId }));
    const price = prices.find((p) => p.typeId === typeId);
    if (price) updateCart(pkgId, typeId, 1, price);
    setTypePickerForPkg(null);
  }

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
              {currentPackages.map(({ pkg, prices }) => {
                const pkgId = pkg?.id ?? null;
                const typeId = getTypeForPkg(pkgId);
                const price = prices.find((p) => p.typeId === typeId) ?? prices[0];
                const qty = getTotalQtyForPkg(pkgId);
                const displayPrice = price ? `\u20B9${price.price / 100}` : "\u2014";
                const attendees = price?.attendeeCount ?? pkg?.attendeeCount ?? 1;
                const pkgName = pkg?.name ?? "General admission";
                const showTypePicker = typePickerForPkg === pkgId;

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
                          onClick={() => handlePlusTap(pkgId, prices)}
                          style={{
                            width: "40px",
                            height: "40px",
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
                            onClick={() => {
                              // Remove from cart for the current type
                              const cartTypeId = getTypeForPkg(pkgId);
                              const p = prices.find((pr) => pr.typeId === cartTypeId) ?? prices[0];
                              if (p) updateCart(pkgId, p.typeId, -1, p);
                            }}
                            style={{ width: "40px", height: "40px", background: "none", border: "none", color: "white", fontSize: "18px", cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center" }}
                          >
                            &minus;
                          </button>
                          <span style={{ width: "32px", textAlign: "center", fontFamily: "var(--font-dm-sans)", fontSize: "15px", color: "#F2F0F3" }}>
                            {qty}
                          </span>
                          <button
                            onClick={() => handlePlusTap(pkgId, prices)}
                            style={{ width: "40px", height: "40px", background: "none", border: "none", color: "#F2F0F3", fontSize: "18px", cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center" }}
                          >
                            +
                          </button>
                        </div>
                      )}
                    </div>

                    {/* Type picker — appears when user taps + */}
                    {showTypePicker && hasTypes && (
                      <div style={{ marginTop: "12px", display: "flex", gap: "8px" }}>
                        {pricing.types.map((type) => {
                          const typePrice = prices.find((p) => p.typeId === type.id);
                          return (
                            <button
                              key={type.id}
                              onClick={() => handleTypeSelect(pkgId, type.id, prices)}
                              style={{
                                flex: 1,
                                padding: "12px 8px",
                                borderRadius: "2px",
                                background: "rgba(255,255,255,0.04)",
                                border: "1px solid rgba(255,255,255,0.12)",
                                color: "#F2F0F3",
                                cursor: "pointer",
                                textAlign: "left",
                              }}
                            >
                              <p style={{ fontFamily: "var(--font-dm-sans)", fontSize: "14px", fontWeight: 700, color: "#F2F0F3", margin: 0 }}>
                                {type.name}
                              </p>
                              {typePrice && (
                                <p style={{ fontFamily: "var(--font-dm-sans)", fontSize: "12px", fontWeight: 400, color: "rgba(255,255,255,0.5)", margin: "2px 0 0" }}>
                                  {"\u20B9"}{typePrice.price / 100}
                                </p>
                              )}
                              {type.description && (
                                <p style={{ fontFamily: "var(--font-dm-sans)", fontSize: "11px", fontWeight: 400, color: "rgba(255,255,255,0.35)", margin: "4px 0 0", lineHeight: 1.3 }}>
                                  {type.description}
                                </p>
                              )}
                            </button>
                          );
                        })}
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
