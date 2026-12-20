"use client";

import { useEffect, useState, useCallback } from "react";
import { useParams, useRouter } from "next/navigation";
import Script from "next/script";
import { useToast, Toast } from "@/app/components/Toast";
import { track } from "@/lib/analytics";
import AuthBottomSheet from "@/app/components/AuthBottomSheet";
import PaymentLoader from "@/app/components/PaymentLoader";
import ProfileSidebar from "@/app/components/ProfileSidebar";
import EventTermsSheet from "@/app/components/EventTermsSheet";
import { computeFees, type EventFeeSettings } from "@/lib/fees";

interface CartItem {
  packageId: string | null;
  typeId: string | null;
  quantity: number;
  price: number;
  packageName: string | null;
  typeName: string | null;
  attendeeCount: number;
}

interface CartData {
  eventId: string;
  /** The event's URL slug (carts saved before slugs have only eventId). */
  slug?: string;
  items: CartItem[];
}

interface EventData {
  id: string;
  slug?: string;
  title: string;
  venue: string | null;
  location: string | null;
  eventDate: string;
  timeDisplay: string | null;
  backgroundImageUrl: string | null;
  isTicketingClosed: boolean;
  isAllowed: boolean;
  isBooked: boolean;
  /** Event-specific terms; empty = global terms. */
  terms?: string | null;
  /** Admin → Page content → Age limit, e.g. "21+". */
  ageLimit?: string | null;
  // Fee settings (events.fee_* / gst_*); optional until every environment has migration 0001
  feeType?: EventFeeSettings["feeType"];
  feeValue?: number;
  feeApplies?: EventFeeSettings["feeApplies"];
  gstRateBp?: number;
  gstAppliesTo?: EventFeeSettings["gstAppliesTo"];
}

declare global {
  interface Window {
    Razorpay: new (options: Record<string, unknown>) => { open(): void };
  }
}

/** Used only if the API has not returned fee settings (database without migration 0001): no fees. */
const LEGACY_FEES: EventFeeSettings = { feeType: "none", feeValue: 0, feeApplies: "per_order", gstRateBp: 0, gstAppliesTo: "fee" };

function formatDate(dateStr: string) {
  const d = new Date(dateStr);
  return d.toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short" });
}

function formatTime(dateStr: string, timeDisplay: string | null) {
  if (timeDisplay) return timeDisplay;
  const d = new Date(dateStr);
  return d.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", hour12: true }).toUpperCase();
}

export default function CheckoutPage() {
  const params = useParams();
  const router = useRouter();
  /** What's in the URL: the event's slug ("hmo-365"), or its id on old links. */
  const routeKey = params.id as string;

  const [cart, setCart] = useState<CartData | null>(null);
  const [event, setEvent] = useState<EventData | null>(null);
  const [authState, setAuthState] = useState<"loading" | "authenticated" | "unauthenticated">("loading");
  const [accepted, setAccepted] = useState(false);
  const [termsOpen, setTermsOpen] = useState(false);
  const [paying, setPaying] = useState(false);
  const [showAuthSheet, setShowAuthSheet] = useState(false);
  /** Logged in but missing name / WhatsApp number: the sheet opens at the details step. */
  const [profileGap, setProfileGap] = useState<{ name: string | null } | null>(null);
  const [showLoader, setShowLoader] = useState(false);
  const [groupNamesOpen, setGroupNamesOpen] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const { message, visible, showToast } = useToast();
  /** The event's real id (orders, analytics). Known from the cart, which is read first. */
  const eventId = cart?.eventId ?? event?.id ?? routeKey;

  useEffect(() => {
    // Load cart from sessionStorage
    try {
      const stored = sessionStorage.getItem("hmo_cart");
      if (stored) {
        const data = JSON.parse(stored) as CartData;
        if ((data.eventId === routeKey || data.slug === routeKey) && data.items?.length > 0) {
          setCart(data);
        } else {
          router.replace(`/events/${routeKey}`);
          return;
        }
      } else {
        router.replace(`/events/${routeKey}`);
        return;
      }
    } catch {
      router.replace(`/events/${routeKey}`);
      return;
    }

    // Fetch event data + auth state
    Promise.all([
      fetch(`/api/events/${routeKey}`).then((r) => r.ok ? r.json() : null),
      fetch("/api/auth/me").then((r) => (r.ok ? r.json() : null)).catch(() => null),
    ]).then(([eventData, me]) => {
      setEvent(eventData);
      setAuthState(me ? "authenticated" : "unauthenticated");
      setProfileGap(me && (!me.name || !me.phoneNumber) ? { name: me.name ?? null } : null);
      track("checkout_viewed", { event_id: eventData?.id ?? routeKey });
      // Old id links → the readable /events/<slug>/checkout address
      if (eventData?.slug && routeKey !== eventData.slug) {
        window.history.replaceState(null, "", `/events/${eventData.slug}/checkout`);
      }
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [routeKey]);

  const ticketsTotal = cart?.items.reduce((sum, item) => sum + item.price * item.quantity, 0) ?? 0;
  const totalPersons = cart?.items.reduce((sum, item) => sum + item.attendeeCount * item.quantity, 0) ?? 0;
  const totalPasses = cart?.items.reduce((sum, item) => sum + item.quantity, 0) ?? 0;

  // Fee and GST come from the event's settings (admin can change or remove them).
  const feeSettings: EventFeeSettings = event?.feeType
    ? { feeType: event.feeType, feeValue: event.feeValue ?? 0, feeApplies: event.feeApplies ?? "per_order", gstRateBp: event.gstRateBp ?? 0, gstAppliesTo: event.gstAppliesTo ?? "fee" }
    : LEGACY_FEES;
  const { fee: convenienceFee, gst: gstOnFee, total: grandTotal } = computeFees(ticketsTotal, totalPasses, feeSettings);

  const fetchEvent = useCallback(async () => {
    const res = await fetch(`/api/events/${routeKey}`);
    if (!res.ok) return null;
    return res.json();
  }, [routeKey]);

  async function handleAuthSuccess(_isNewUser: boolean, _email: string) {
    setShowAuthSheet(false);
    setSidebarOpen(false);
    const updated = await fetchEvent();
    setEvent(updated);
    setAuthState("authenticated");
    setProfileGap(null);
  }

  async function handlePay() {
    if (!accepted) {
      showToast("Please accept terms first");
      return;
    }
    if (authState !== "authenticated" || profileGap) {
      setShowAuthSheet(true);
      return;
    }
    if (!cart || !event) return;

    setPaying(true);
    try {
      // Build items array for multi-item backend
      const items = cart.items.map((item) => ({
        package_id: item.packageId,
        type_id: item.typeId,
        quantity: item.quantity,
      }));

      const orderRes = await fetch("/api/tickets/create-order", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ event_id: eventId, items }),
      });
      const orderData = await orderRes.json();

      if (orderRes.status === 409 && orderData.code === "profile_incomplete") {
        setProfileGap({ name: null });
        setShowAuthSheet(true);
        setPaying(false);
        return;
      }

      if (orderRes.status === 409 && orderData.ticket_id) {
        router.push(`/tickets/${orderData.ticket_id}`);
        return;
      }

      if (!orderRes.ok) {
        track("payment_failed", { event_id: eventId, reason: "order_creation_failed" });
        showToast(orderData.error ?? "Failed to create order");
        setPaying(false);
        return;
      }

      // Show payment loader
      setShowLoader(true);

      const options = {
        key: orderData.key_id,
        amount: orderData.amount,
        currency: orderData.currency,
        order_id: orderData.order_id,
        name: "Hear Me Out",
        description: event.title,
        theme: { color: "#000000" },
        handler: async (response: {
          razorpay_order_id: string;
          razorpay_payment_id: string;
          razorpay_signature: string;
        }) => {
          setShowLoader(true);
          const confirmRes = await fetch("/api/tickets/confirm", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              razorpay_order_id: response.razorpay_order_id,
              razorpay_payment_id: response.razorpay_payment_id,
              razorpay_signature: response.razorpay_signature,
            }),
          });
          const confirmData = await confirmRes.json();
          if (confirmRes.ok && confirmData.ticket_id) {
            track("payment_completed", { event_id: eventId, ticket_id: confirmData.ticket_id, amount: orderData.amount / 100 });
            sessionStorage.removeItem("hmo_cart");
            router.push(`/tickets/${confirmData.ticket_id}`);
          } else {
            track("payment_failed", { event_id: eventId, reason: "confirmation_failed" });
            setShowLoader(false);
            showToast(confirmData.error ?? "Payment confirmation failed");
          }
        },
        modal: {
          ondismiss: () => {
            track("payment_failed", { event_id: eventId, reason: "razorpay_dismissed" });
            setShowLoader(false);
            showToast("Payment cancelled");
            setPaying(false);
          },
        },
      };

      // Brief delay so loader is visible before Razorpay opens
      setTimeout(() => {
        track("payment_initiated", { event_id: eventId, amount: orderData.amount / 100 });
        const rp = new window.Razorpay(options);
        rp.open();
        setShowLoader(false);
      }, 1500);

    } catch (err) {
      console.error("Payment error:", err);
      setShowLoader(false);
      showToast(err instanceof Error ? err.message : "Payment failed. Please try again.");
      setPaying(false);
    }
  }

  if (!cart) {
    return (
      <main className="min-h-dvh" style={{ backgroundColor: "#0A090C" }}>
        <div style={{ padding: "60px 20px", textAlign: "center" }}>
          <p style={{ fontFamily: "var(--font-dm-sans)", color: "#A29FA8", fontSize: "14px" }}>
            Loading...
          </p>
        </div>
      </main>
    );
  }

  return (
    <>
      <Script src="https://checkout.razorpay.com/v1/checkout.js" strategy="afterInteractive" />

      {showLoader && <PaymentLoader amount={grandTotal} />}

      <main
        className="min-h-dvh"
        style={{ backgroundColor: "#0A090C", paddingBottom: "100px" }}
      >
        {/* Top bar — 64px */}
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            padding: "0 20px",
            height: "64px",
          }}
        >
          <button
            onClick={() => router.back()}
            aria-label="Back"
            style={{
              width: "44px",
              height: "44px",
              borderRadius: "50%",
              background: "transparent",
              border: "1px solid rgba(255,255,255,.2)",
              color: "#F2F0F3",
              fontSize: "20px",
              cursor: "pointer",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            &larr;
          </button>
          <span
            style={{
              fontFamily: "var(--font-dm-sans)",
              fontSize: "11px",
              fontWeight: 400,
              color: "#A29FA8",
              letterSpacing: "0.14em",
              textTransform: "uppercase",
            }}
          >
            Step 2 of 3 &middot; Checkout
          </span>
          <button
            onClick={() => setSidebarOpen(true)}
            aria-label="Profile"
            style={{
              width: "44px",
              height: "44px",
              borderRadius: "50%",
              border: "1px solid rgba(255,255,255,.2)",
              background: "transparent",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              cursor: "pointer",
            }}
          >
            <div
              style={{
                width: "12px",
                height: "12px",
                borderRadius: "50%",
                border: "1.5px solid #F2F0F3",
              }}
            />
          </button>
        </div>

        {/* Title */}
        <div style={{ padding: "0 20px 24px" }}>
          <h1
            style={{
              fontFamily: "var(--font-dm-sans)",
              fontSize: "56px",
              fontWeight: 700,
              color: "#F2F0F3",
              margin: 0,
              lineHeight: 0.88,
              letterSpacing: "-0.025em",
              textTransform: "uppercase",
            }}
          >
            Checkout
          </h1>
        </div>

        {/* Event info row */}
        {event && (
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "96px minmax(0,1fr)",
              gap: "16px",
              padding: "0 20px 24px",
              alignItems: "center",
            }}
          >
            {event.backgroundImageUrl && (
              <div
                style={{
                  width: "96px",
                  height: "120px",
                  borderRadius: "2px",
                  overflow: "hidden",
                }}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={event.backgroundImageUrl}
                  alt={event.title}
                  style={{
                    width: "100%",
                    height: "100%",
                    objectFit: "fill",
                    display: "block",
                  }}
                />
              </div>
            )}
            <div>
              <p
                style={{
                  fontFamily: "var(--font-dm-sans)",
                  fontSize: "16px",
                  fontWeight: 700,
                  color: "#F2F0F3",
                  margin: 0,
                }}
              >
                {event.title}
              </p>
              <p
                style={{
                  fontFamily: "var(--font-dm-sans)",
                  fontSize: "13px",
                  fontWeight: 400,
                  color: "#C8C5CD",
                  margin: "4px 0 0",
                }}
              >
                {formatDate(event.eventDate)} &middot; Doors {formatTime(event.eventDate, event.timeDisplay)}
              </p>
              <p
                style={{
                  fontFamily: "var(--font-dm-sans)",
                  fontSize: "13px",
                  fontWeight: 400,
                  color: "#C8C5CD",
                  margin: "2px 0 0",
                }}
              >
                {event.venue}
              </p>
            </div>
          </div>
        )}

        {/* Divider */}
        <div style={{ height: "1px", background: "rgba(255,255,255,.12)", margin: "0 20px" }} />

        {/* Line items */}
        <div style={{ padding: "16px 20px" }}>
          {cart.items.map((item, i) => (
            <div
              key={i}
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "flex-start",
                padding: "10px 0",
                borderBottom: "1px solid rgba(255,255,255,.12)",
              }}
            >
              <div>
                <p
                  style={{
                    fontFamily: "var(--font-dm-sans)",
                    fontSize: "15px",
                    fontWeight: 500,
                    color: "#F2F0F3",
                    margin: 0,
                  }}
                >
                  {item.quantity} &times; {item.packageName ?? "General admission"}
                </p>
                {item.typeName && (
                  <p
                    style={{
                      fontFamily: "var(--font-dm-sans)",
                      fontSize: "13px",
                      fontWeight: 400,
                      color: "#A29FA8",
                      margin: "2px 0 0",
                    }}
                  >
                    {item.typeName}
                  </p>
                )}
              </div>
              <span
                style={{
                  fontFamily: "var(--font-dm-sans)",
                  fontSize: "15px",
                  fontWeight: 500,
                  color: "#F2F0F3",
                  flexShrink: 0,
                  fontVariantNumeric: "tabular-nums",
                }}
              >
                &#x20B9;{(item.price * item.quantity) / 100}
              </span>
            </div>
          ))}
        </div>

        {/* Price breakdown box */}
        <div
          style={{
            margin: "8px 20px",
            background: "#141217",
            border: "1px solid rgba(255,255,255,.1)",
            borderRadius: "2px",
            padding: "18px",
            fontVariantNumeric: "tabular-nums",
          }}
        >
          <PriceRow
            label={`Tickets \u00B7 ${totalPasses} ${totalPasses === 1 ? "pass" : "passes"} \u00B7 ${totalPersons} ${totalPersons === 1 ? "person" : "people"}`}
            amount={ticketsTotal}
          />
          {convenienceFee > 0 && <PriceRow label="Convenience fee" amount={convenienceFee} />}
          {gstOnFee > 0 && <PriceRow label="GST" amount={gstOnFee} />}
          <div style={{ height: "1px", background: "rgba(255,255,255,.12)", margin: "12px 0" }} />
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
            }}
          >
            <span
              style={{
                fontFamily: "var(--font-dm-sans)",
                fontSize: "15px",
                fontWeight: 400,
                color: "#C8C5CD",
              }}
            >
              Total
            </span>
            <span
              style={{
                fontFamily: "var(--font-dm-sans)",
                fontSize: "28px",
                fontWeight: 700,
                color: "#F2F0F3",
              }}
            >
              &#x20B9;{grandTotal / 100}
            </span>
          </div>
        </div>

        {/* Divider */}
        <div style={{ height: "1px", background: "rgba(255,255,255,.12)", margin: "24px 20px 0" }} />

        {/* Group names, terms and delivery note */}
        <div style={{ padding: "20px" }}>
          {/* Group names accordion */}
          {totalPersons > 1 && (
            <div style={{ marginBottom: "20px" }}>
              <button
                type="button"
                onClick={() => {
                  const closing = groupNamesOpen;
                  setGroupNamesOpen(!groupNamesOpen);
                  // iOS Safari leaves the page scrolled past its new end after content shrinks
                  // (a blank gap until the next touch), so clamp the scroll after collapsing.
                  if (closing) {
                    requestAnimationFrame(() => {
                      const max = document.documentElement.scrollHeight - window.innerHeight;
                      if (window.scrollY > max) window.scrollTo(0, Math.max(0, max));
                    });
                  }
                }}
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  width: "100%",
                  padding: "12px 0",
                  borderBottom: "1px solid rgba(255,255,255,.12)",
                  background: "none",
                  border: "none",
                  borderBottomWidth: "1px",
                  borderBottomStyle: "solid",
                  borderBottomColor: "rgba(255,255,255,.12)",
                  cursor: "pointer",
                }}
              >
                <span
                  style={{
                    fontFamily: "var(--font-dm-sans)",
                    fontSize: "11px",
                    fontWeight: 400,
                    color: "#A29FA8",
                    letterSpacing: "0.14em",
                    textTransform: "uppercase",
                  }}
                >
                  Group names (optional)
                </span>
                <span
                  style={{
                    color: "#A29FA8",
                    fontSize: "14px",
                    transform: groupNamesOpen ? "rotate(180deg)" : "rotate(0deg)",
                    transition: "transform 0.2s",
                  }}
                >
                  &#9662;
                </span>
              </button>
              {groupNamesOpen && (
                <div style={{ padding: "12px 0" }}>
                  <p
                    style={{
                      fontFamily: "var(--font-dm-sans)",
                      fontSize: "13px",
                      color: "#C8C5CD",
                      margin: 0,
                    }}
                  >
                    You can add names for your group after booking from the ticket page.
                  </p>
                </div>
              )}
            </div>
          )}

          {/* T&C checkbox */}
          <div
            style={{
              display: "flex",
              alignItems: "flex-start",
              gap: "12px",
            }}
          >
            <button
              type="button"
              role="checkbox"
              aria-checked={accepted}
              onClick={() => { if (!accepted) track("terms_accepted"); setAccepted(!accepted); }}
              style={{
                width: "22px",
                height: "22px",
                minWidth: "22px",
                borderRadius: "2px",
                background: accepted ? "#F2F0F3" : "transparent",
                border: `1px solid ${accepted ? "#F2F0F3" : "rgba(255,255,255,.3)"}`,
                cursor: "pointer",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                padding: 0,
                flexShrink: 0,
                marginTop: "1px",
              }}
            >
              {accepted && (
                <svg width="12" height="10" viewBox="0 0 12 10" fill="none">
                  <path d="M1 5L4.5 8.5L11 1" stroke="#0A090C" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              )}
            </button>
            <span
              style={{
                fontFamily: "var(--font-dm-sans)",
                fontSize: "14px",
                fontWeight: 400,
                color: "#C8C5CD",
                lineHeight: 1.5,
                cursor: "pointer",
              }}
              onClick={() => { if (!accepted) track("terms_accepted"); setAccepted(!accepted); }}
            >
              I agree to the{" "}
              <span
                role="link"
                tabIndex={0}
                onClick={(e) => { e.stopPropagation(); track("event_terms_opened", { event_id: eventId, from: "checkout" }); setTermsOpen(true); }}
                onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); e.stopPropagation(); setTermsOpen(true); } }}
                style={{ color: "#F2F0F3", textDecoration: "underline", textUnderlineOffset: "3px", textDecorationColor: "rgba(242,240,243,.5)", cursor: "pointer" }}
              >
                event terms
              </span>
              . Tickets are non-refundable. Entry is {event?.ageLimit?.trim() || "21+"} with ID.
            </span>
          </div>

          {/* Where the ticket goes (logged in) / how login works at payment (logged out) */}
          <p
            style={{
              display: "flex",
              alignItems: "flex-start",
              gap: "10px",
              margin: "16px 0 0",
              fontFamily: "var(--font-dm-sans)",
              fontSize: "13px",
              fontWeight: 400,
              lineHeight: 1.5,
              color: "#A29FA8",
            }}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden style={{ flexShrink: 0, marginTop: "2px" }}>
              <circle cx="12" cy="12" r="10" />
              <line x1="12" y1="7" x2="12" y2="13" />
              <line x1="12" y1="17" x2="12.01" y2="17" />
            </svg>
            <span>
              {authState === "authenticated"
                ? "Ticket will be sent to your email and WhatsApp."
                : "You'll confirm your email with a code when you pay. Your cart stays as it is."}
            </span>
          </p>
        </div>
      </main>

      {/* Fixed bottom bar */}
      <div
        style={{
          position: "fixed",
          bottom: 0,
          left: 0,
          right: 0,
          height: "84px",
          background: "#0A090C",
          borderTop: "1px solid rgba(255,255,255,.12)",
          padding: "0 20px",
          paddingBottom: "env(safe-area-inset-bottom)",
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          zIndex: 40,
        }}
      >
        <div>
          <p
            style={{
              fontFamily: "var(--font-dm-sans)",
              fontSize: "11px",
              fontWeight: 400,
              color: "#A29FA8",
              letterSpacing: "0.14em",
              textTransform: "uppercase",
              margin: "0 0 2px",
            }}
          >
            Pay
          </p>
          <p
            style={{
              fontFamily: "var(--font-dm-sans)",
              fontSize: "18px",
              fontWeight: 700,
              color: "#F2F0F3",
              margin: 0,
              fontVariantNumeric: "tabular-nums",
            }}
          >
            &#x20B9;{grandTotal / 100}
          </p>
        </div>
        <button
          onClick={handlePay}
          disabled={paying}
          style={{
            padding: "0 28px",
            height: "48px",
            borderRadius: "2px",
            background: accepted ? "#F2F0F3" : "transparent",
            border: accepted ? "none" : "1px solid rgba(255,255,255,.12)",
            color: accepted ? "#0A090C" : "rgba(255,255,255,.3)",
            fontFamily: "var(--font-dm-sans)",
            fontSize: "15px",
            fontWeight: 600,
            cursor: accepted && !paying ? "pointer" : "default",
            fontVariantNumeric: "tabular-nums",
          }}
        >
          {!accepted ? "Accept terms first" : authState !== "authenticated" ? "Login / Signup to pay" : paying ? "Processing..." : `Pay \u20B9${grandTotal / 100}`}
        </button>
      </div>

      {/* Dev bypass */}
      {process.env.NODE_ENV !== "production" && (
        <div style={{ position: "fixed", bottom: "90px", left: "20px", zIndex: 41 }}>
          <button
            onClick={async () => {
              const res = await fetch("/api/tickets/dev-confirm", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                // Same cart as the Pay button (local testing only; the API refuses this in production)
                body: JSON.stringify({
                  event_id: eventId,
                  items: (cart?.items ?? []).map((item) => ({ package_id: item.packageId, type_id: item.typeId, quantity: item.quantity })),
                }),
              });
              const data = await res.json();
              if (res.ok) {
                sessionStorage.removeItem("hmo_cart");
                router.push(`/tickets/${data.ticket_id}`);
              } else if (res.status === 409 && data.ticket_id) {
                router.push(`/tickets/${data.ticket_id}`);
              } else {
                showToast(data.error ?? "Dev confirm failed");
              }
            }}
            style={{
              background: "none",
              border: "none",
              color: "rgba(255,255,255,0.3)",
              fontFamily: "var(--font-dm-sans)",
              fontSize: "11px",
              cursor: "pointer",
              textDecoration: "underline",
            }}
          >
            Skip payment (dev)
          </button>
        </div>
      )}

      <ProfileSidebar
        open={sidebarOpen}
        onClose={() => setSidebarOpen(false)}
        onLoginClick={() => setShowAuthSheet(true)}
      />
      <AuthBottomSheet
        open={showAuthSheet}
        onClose={() => setShowAuthSheet(false)}
        onSuccess={handleAuthSuccess}
        completeProfile={profileGap}
      />
      <EventTermsSheet open={termsOpen} onClose={() => setTermsOpen(false)} eventTerms={event?.terms} />
      <Toast message={message} visible={visible} />
    </>
  );
}

function PriceRow({ label, amount }: { label: string; amount: number }) {
  return (
    <div
      style={{
        display: "flex",
        justifyContent: "space-between",
        alignItems: "center",
        padding: "6px 0",
      }}
    >
      <span
        style={{
          fontFamily: "var(--font-dm-sans)",
          fontSize: "14px",
          fontWeight: 400,
          color: "#C8C5CD",
        }}
      >
        {label}
      </span>
      <span
        style={{
          fontFamily: "var(--font-dm-sans)",
          fontSize: "14px",
          fontWeight: 400,
          color: "#F2F0F3",
          fontVariantNumeric: "tabular-nums",
        }}
      >
        &#x20B9;{amount / 100}
      </span>
    </div>
  );
}
