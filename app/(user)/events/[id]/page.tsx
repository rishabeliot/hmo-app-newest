"use client";

import { useEffect, useState, useRef } from "react";
import { useParams, useRouter } from "next/navigation";
import { track } from "@/lib/analytics";
import TicketBottomSheet from "@/app/components/TicketBottomSheet";
import ProfileSidebar from "@/app/components/ProfileSidebar";
import AuthBottomSheet from "@/app/components/AuthBottomSheet";
import { Toast, useToast } from "@/app/components/Toast";
import EventTermsSheet from "@/app/components/EventTermsSheet";
import VenueRow from "@/app/components/VenueRow";
import { extrasLabel, type EventFeeSettings } from "@/lib/fees";

interface Event {
  id: string;
  slug?: string;
  title: string;
  description: string | null;
  eventDate: string;
  venue: string | null;
  location: string | null;
  timeDisplay: string | null;
  backgroundImageUrl: string | null;
  youtubeUrl: string | null;
  isTicketingClosed: boolean;
  isUpcoming: boolean;
  isAllowed: boolean;
  isBooked: boolean;
  mapsUrl: string | null;
  defaultTicketPrice: number | null;
  /** Full street address (admin → Venue); shown under the venue and copied by the copy button. */
  address?: string | null;
  /** Admin → Page content. Sections are hidden when empty. */
  lineup?: { name: string; setTime?: string | null }[];
  faqs?: { question: string; answer: string }[];
  /** Event-specific terms; empty = global terms. */
  terms?: string | null;
  // Fee settings (events.fee_* / gst_*); optional until every environment has migration 0001
  feeType?: EventFeeSettings["feeType"];
  feeValue?: number;
  feeApplies?: EventFeeSettings["feeApplies"];
  gstRateBp?: number;
  gstAppliesTo?: EventFeeSettings["gstAppliesTo"];
}

interface PricingData {
  defaultPrice: number;
  stages: Array<{
    id: string;
    name: string;
    description: string | null;
    startsAt: string;
    endsAt: string;
    sortOrder: number;
  }>;
  packages: Array<{
    id: string;
    name: string;
    attendeeCount: number;
    sortOrder: number;
  }>;
  types: Array<{
    id: string;
    name: string;
    description: string | null;
    sortOrder: number;
  }>;
  currentStage: { id: string; name: string } | null;
  currentPrices: Array<{
    packageId: string | null;
    packageName: string | null;
    typeId: string | null;
    typeName: string | null;
    price: number;
    unitPrice: number;
    attendeeCount: number;
  }>;
}

/* ── Helpers ── */

function formatDate(dateStr: string) {
  return new Date(dateStr).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", year: "numeric" });
}

function formatTime(dateStr: string, timeDisplay: string | null) {
  if (timeDisplay) return timeDisplay;
  return new Date(dateStr).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", hour12: true }).toUpperCase();
}

/* ── Style constants ── */

const LABEL: React.CSSProperties = {
  fontFamily: "var(--font-dm-sans)",
  fontSize: "11px",
  fontWeight: 400,
  color: "#A29FA8",
  letterSpacing: "0.14em",
  textTransform: "uppercase",
  margin: 0,
};

const BORDER = "1px solid rgba(255,255,255,.12)";

const NAV_BTN: React.CSSProperties = {
  width: "44px",
  height: "44px",
  borderRadius: "50%",
  background: "rgba(10,9,12,.72)",
  backdropFilter: "blur(8px)",
  WebkitBackdropFilter: "blur(8px)",
  border: "0",
  color: "#F2F0F3",
  fontSize: "20px",
  cursor: "pointer",
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
};

export default function EventDetailPage() {
  const params = useParams();
  const router = useRouter();
  const id = params.id as string;

  const [event, setEvent] = useState<Event | null>(null);
  const [pricing, setPricing] = useState<PricingData | null>(null);
  const [loading, setLoading] = useState(true);
  const [showTickets, setShowTickets] = useState(false);
  const [termsOpen, setTermsOpen] = useState(false);
  /** Passes in the ticket sheet's cart, shown as a badge on "Get tickets". */
  const [cartCount, setCartCount] = useState(0);
  const [openFaq, setOpenFaq] = useState(-1);
  const [entered, setEntered] = useState(false);
  const pageRef = useRef<HTMLDivElement>(null);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [authSheetOpen, setAuthSheetOpen] = useState(false);
  const [sidebarRefreshKey, setSidebarRefreshKey] = useState(0);
  const { message: toastMessage, visible: toastVisible, showToast } = useToast();

  useEffect(() => {
    track("event_detail_viewed", { event_id: id });

    // Fetch event directly (fast — 1 query) + pricing in parallel
    Promise.all([
      fetch(`/api/events/${id}`).then((r) => r.ok ? r.json() : null),
      fetch(`/api/events/${id}/pricing`).then((r) => r.ok ? r.json() : null).catch(() => null),
    ]).then(([eventData, pricingData]) => {
      setEvent(eventData);
      // Old id links → the readable /events/<slug> address (no reload)
      if (eventData?.slug && id !== eventData.slug) {
        window.history.replaceState(null, "", `/events/${eventData.slug}`);
      }
      setPricing(pricingData);
      setLoading(false);
    });

    // Trigger slide-in animation
    requestAnimationFrame(() => setEntered(true));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  // Pricing is user-aware (optionalAuth), so refetch it after an in-place login
  function refreshPricing() {
    fetch(`/api/events/${id}/pricing`)
      .then((r) => (r.ok ? r.json() : null))
      .then((pricingData) => { if (pricingData) setPricing(pricingData); })
      .catch(() => {});
  }

  const lowestPrice = pricing?.currentPrices?.length
    ? Math.min(...pricing.currentPrices.map((p) => p.price))
    : event?.defaultTicketPrice ?? null;

  const priceDisplay = lowestPrice ? `\u20B9${lowestPrice / 100}` : null;

  return (
    <>
      <div
        ref={pageRef}
        style={{
          // "none" (not translateX(0)) once entered: any transform makes this div the containing
          // block for position:fixed children, which pinned the bottom bar to the page end
          transform: entered ? "none" : "translateX(100%)",
          transition: entered ? "transform .36s cubic-bezier(.2,.9,.1,1)" : "none",
          minHeight: "100dvh",
          backgroundColor: "#0A090C",
          fontFamily: "var(--font-dm-sans)",
        }}
      >
        <main style={{ paddingBottom: "calc(120px + env(safe-area-inset-bottom))" }}>
          {/* ── Hero image ── */}
          {event?.backgroundImageUrl ? (
            <div style={{ position: "relative", width: "100%", aspectRatio: "1080/1351", overflow: "hidden" }}>
              {/* Portrait poster, always full width at its fixed 1080×1351 shape */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={event.backgroundImageUrl}
                alt={event.title}
                style={{
                  position: "absolute",
                  inset: 0,
                  width: "100%",
                  height: "100%",
                  objectFit: "cover",
                  display: "block",
                }}
              />
              {/* Nav overlay */}
              <div
                style={{
                  position: "absolute",
                  top: 0,
                  left: 0,
                  right: 0,
                  height: "64px",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  padding: "0 14px",
                  zIndex: 5,
                }}
              >
                <button onClick={() => router.back()} aria-label="Back" style={NAV_BTN}>
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none">
                    <path d="M15 19l-7-7 7-7" stroke="#F2F0F3" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </button>
                <button onClick={() => setSidebarOpen(true)} aria-label="Profile" style={NAV_BTN}>
                  <div style={{ width: "12px", height: "12px", borderRadius: "50%", border: "1.5px solid #F2F0F3" }} />
                </button>
              </div>
            </div>
          ) : !loading ? (
            <div
              style={{
                height: "64px",
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                padding: "0 14px",
              }}
            >
              <button onClick={() => router.back()} aria-label="Back" style={NAV_BTN}>
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none">
                  <path d="M15 19l-7-7 7-7" stroke="#F2F0F3" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </button>
              <button onClick={() => setSidebarOpen(true)} aria-label="Profile" style={NAV_BTN}>
                <div style={{ width: "12px", height: "12px", borderRadius: "50%", border: "1.5px solid #F2F0F3" }} />
              </button>
            </div>
          ) : null}

          {/* ── Loading skeleton ── */}
          {loading ? (
            <div style={{ padding: "20px" }}>
              <div style={{ width: "100%", aspectRatio: "1080/1351", background: "rgba(255,255,255,.05)", borderRadius: "2px" }} />
              <div style={{ height: "24px" }} />
              <div style={{ width: "60%", height: "32px", background: "rgba(255,255,255,.07)", borderRadius: "2px" }} />
            </div>
          ) : event ? (
            <div style={{ padding: "14px 20px 0", display: "flex", flexDirection: "column", gap: "12px" }}>
              {/* ── Status badge ── */}
              {!event.isTicketingClosed && event.isUpcoming && (
                <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                  <span style={{ width: "6px", height: "6px", borderRadius: "50%", background: "#5BF29B", display: "inline-block" }} />
                  <span style={LABEL}>Tickets live now</span>
                </div>
              )}

              {/* ── Title ── */}
              <h1
                style={{
                  fontFamily: "var(--font-dm-sans)",
                  fontSize: "clamp(34px, 11vw, 44px)",
                  fontWeight: 700,
                  lineHeight: 0.9,
                  letterSpacing: "-0.02em",
                  textTransform: "uppercase",
                  color: "#F2F0F3",
                  margin: 0,
                }}
              >
                {event.title}
              </h1>

              {/* ── Date / Doors / Venue grid ── */}
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", borderTop: BORDER }}>
                {/* Date */}
                <div style={{ padding: "12px 0", display: "flex", flexDirection: "column", gap: "5px", borderBottom: BORDER }}>
                  <span style={LABEL}>Date</span>
                  <span style={{ fontSize: "15px", fontWeight: 500, color: "#F2F0F3" }}>{formatDate(event.eventDate)}</span>
                </div>
                {/* Doors */}
                <div style={{ padding: "12px 0 12px 16px", display: "flex", flexDirection: "column", gap: "5px", borderBottom: BORDER, borderLeft: BORDER }}>
                  <span style={LABEL}>Doors</span>
                  <span style={{ fontSize: "15px", fontWeight: 500, color: "#F2F0F3" }}>{formatTime(event.eventDate, event.timeDisplay)}</span>
                </div>
                {/* Venue — full width */}
                <div style={{ gridColumn: "1 / -1" }}>
                  <VenueRow
                    venue={[event.venue, event.location].filter(Boolean).join(", ")}
                    address={event.address}
                    mapsUrl={event.mapsUrl}
                    eventId={id}
                    onMessage={showToast}
                  />
                </div>
              </div>

              {/* ── Description ── */}
              {event.description && (
                <p
                  style={{
                    fontSize: "15px",
                    fontWeight: 400,
                    color: "#C8C5CD",
                    margin: "6px 0 0",
                    lineHeight: 1.6,
                    whiteSpace: "pre-line",
                  }}
                >
                  {event.description}
                </p>
              )}

              {/* ── Lineup ── */}
              {(event.lineup?.length ?? 0) > 0 && (
                <div style={{ display: "flex", flexDirection: "column" }}>
                  <span style={{ ...LABEL, paddingBottom: "10px", borderBottom: BORDER }}>Lineup</span>
                  {event.lineup!.map((act, i) => (
                    <div
                      key={i}
                      style={{
                        display: "flex",
                        alignItems: "baseline",
                        justifyContent: "space-between",
                        gap: "12px",
                        padding: "12px 0",
                        borderBottom: BORDER,
                      }}
                    >
                      <span style={{ fontSize: "17px", fontWeight: 500, color: "#F2F0F3" }}>{act.name}</span>
                      <span
                        style={{
                          fontFamily: "var(--font-dm-sans)",
                          fontSize: "11px",
                          letterSpacing: ".08em",
                          color: "#A29FA8",
                          fontVariantNumeric: "tabular-nums",
                          flexShrink: 0,
                        }}
                      >
                        {act.setTime}
                      </span>
                    </div>
                  ))}
                </div>
              )}

              {/* ── FAQs ── */}
              {(event.faqs?.length ?? 0) > 0 && (
                <div style={{ display: "flex", flexDirection: "column" }}>
                  <span style={{ ...LABEL, paddingBottom: "10px", borderBottom: BORDER }}>FAQs</span>
                  {event.faqs!.map((faq, i) => (
                    <div key={i} style={{ borderBottom: BORDER }}>
                      <button
                        onClick={() => setOpenFaq(openFaq === i ? -1 : i)}
                        style={{
                          width: "100%",
                          minHeight: "52px",
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "space-between",
                          gap: "12px",
                          background: "transparent",
                          border: 0,
                          color: "#F2F0F3",
                          fontFamily: "var(--font-dm-sans)",
                          fontSize: "15px",
                          fontWeight: 500,
                          textAlign: "left",
                          padding: 0,
                          cursor: "pointer",
                        }}
                      >
                        {faq.question}
                        <span style={{ fontSize: "18px", color: "#A29FA8", flexShrink: 0 }}>
                          {openFaq === i ? "\u2212" : "+"}
                        </span>
                      </button>
                      {openFaq === i && (
                        <p
                          style={{
                            margin: "0 0 14px",
                            fontSize: "14px",
                            lineHeight: 1.6,
                            color: "#C8C5CD",
                          }}
                        >
                          {faq.answer}
                        </p>
                      )}
                    </div>
                  ))}
                  <button
                    type="button"
                    onClick={() => { track("event_terms_opened", { event_id: id, from: "event_page" }); setTermsOpen(true); }}
                    style={{
                      alignSelf: "flex-start",
                      minHeight: "44px",
                      padding: "14px 0 0",
                      background: "none",
                      border: "none",
                      cursor: "pointer",
                      fontFamily: "inherit",
                      fontSize: "14px",
                      color: "#F2F0F3",
                      textDecoration: "underline",
                      textUnderlineOffset: "3px",
                      textDecorationColor: "rgba(242,240,243,.35)",
                    }}
                  >
                    Event terms
                  </button>
                </div>
              )}
            </div>
          ) : (
            <div style={{ padding: "60px 20px", textAlign: "center" }}>
              <p style={{ color: "#A29FA8", fontSize: "14px" }}>Event not found</p>
            </div>
          )}
        </main>

        {/* ── Anchored bottom bar ── */}
        {event && !event.isTicketingClosed && event.isUpcoming && !loading && (
          <div
            style={{
              position: "fixed",
              bottom: 0,
              left: 0,
              right: 0,
              zIndex: 10,
              background: "#0A090C",
              borderTop: BORDER,
              opacity: showTickets ? 0 : 1,
              transform: showTickets ? "translateY(-24px)" : "none",
              transition: "opacity .2s ease, transform .34s cubic-bezier(.2,.9,.1,1)",
            }}
          >
            <div
              style={{
                height: "84px",
                padding: "0 16px 0 20px",
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: "12px",
                paddingBottom: "env(safe-area-inset-bottom)",
              }}
            >
              <div style={{ display: "flex", flexDirection: "column", gap: "2px" }}>
                {priceDisplay && (
                  <span style={{ fontSize: "18px", fontWeight: 600, color: "#F2F0F3", fontVariantNumeric: "tabular-nums" }}>
                    {priceDisplay}{" "}
                    <span style={{ fontSize: "14px", fontWeight: 400, color: "#C8C5CD" }}>onwards</span>
                  </span>
                )}
                {event.feeType && extrasLabel(event as EventFeeSettings) && (
                  <span style={{ fontSize: "12px", color: "#A29FA8" }}>{extrasLabel(event as EventFeeSettings)}</span>
                )}
              </div>
              <button
                onClick={() => {
                  track("get_tickets_bottom_bar_clicked", { event_id: id });
                  setShowTickets(true);
                }}
                style={{
                  height: "52px",
                  borderRadius: "2px",
                  background: "#F2F0F3",
                  border: "none",
                  color: "#0A090C",
                  fontFamily: "var(--font-dm-sans)",
                  fontSize: "16px",
                  fontWeight: 600,
                  padding: "0 18px",
                  cursor: "pointer",
                  display: "flex",
                  alignItems: "center",
                  gap: "10px",
                }}
              >
                Get tickets
                {cartCount > 0 && (
                  <span
                    aria-label={`${cartCount} in cart`}
                    style={{ minWidth: "24px", height: "24px", borderRadius: "12px", background: "#0A090C", color: "#F2F0F3", fontSize: "13px", fontWeight: 600, display: "flex", alignItems: "center", justifyContent: "center", padding: "0 6px", boxSizing: "border-box", fontVariantNumeric: "tabular-nums" }}
                  >
                    {cartCount}
                  </span>
                )}
              </button>
            </div>
          </div>
        )}
      </div>

      {/* ── Ticket selection bottom sheet ── */}
      {event && pricing && (
        <TicketBottomSheet
          open={showTickets}
          onClose={() => setShowTickets(false)}
          event={event}
          pricing={pricing}
          onCountChange={setCartCount}
        />
      )}

      <EventTermsSheet open={termsOpen} onClose={() => setTermsOpen(false)} eventTerms={event?.terms} />

      <ProfileSidebar
        open={sidebarOpen}
        onClose={() => setSidebarOpen(false)}
        onLoginClick={() => setAuthSheetOpen(true)}
        refreshKey={sidebarRefreshKey}
      />
      <AuthBottomSheet
        open={authSheetOpen}
        onClose={() => setAuthSheetOpen(false)}
        onSuccess={() => {
          // Close only the sheet; the sidebar (if open) refetches and shows the logged-in view
          setAuthSheetOpen(false);
          setSidebarRefreshKey((k) => k + 1);
          refreshPricing();
        }}
      />
      <Toast message={toastMessage} visible={toastVisible} />
    </>
  );
}
