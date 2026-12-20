"use client";

import { useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { track } from "@/lib/analytics";
import ProfileSidebar from "@/app/components/ProfileSidebar";
import AuthBottomSheet from "@/app/components/AuthBottomSheet";
import VenueRow from "@/app/components/VenueRow";
import { Toast, useToast } from "@/app/components/Toast";

interface TicketData {
  id: string;
  /** "HMO-XXXXXXXX", unique per booking. */
  bookingRef?: string;
  eventId: string;
  userId: string;
  bookingStatus: string;
  entryStatus: string;
  qrCodeToken: string | null;
  packagePurchaseId: string | null;
  isPackagePurchaser: boolean;
  event: {
    title: string;
    eventDate: string;
    venue: string | null;
    location: string | null;
    address?: string | null;
    backgroundImageUrl: string | null;
    /** Landscape poster (3120×1200) from admin → Posters. */
    ticketVisualUrl?: string | null;
    mapsUrl: string | null;
    timeDisplay: string | null;
  } | null;
}

interface PackageData {
  tickets: Array<{
    id: string;
    entryStatus: string;
    attendeeName: string | null;
    userName: string | null;
  }>;
}

function formatDate(dateStr: string) {
  return new Date(dateStr).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short" });
}

function formatTime(dateStr: string, timeDisplay: string | null) {
  if (timeDisplay) return timeDisplay;
  return new Date(dateStr).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", hour12: true }).toUpperCase();
}

export default function TicketConfirmationPage() {
  const params = useParams();
  const router = useRouter();
  const id = params.id as string;

  const [ticket, setTicket] = useState<TicketData | null>(null);
  const [packageData, setPackageData] = useState<PackageData | null>(null);
  const [loading, setLoading] = useState(true);
  const [showQr, setShowQr] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [authSheetOpen, setAuthSheetOpen] = useState(false);
  const { message: toastMessage, visible: toastVisible, showToast } = useToast();

  useEffect(() => {
    fetch(`/api/tickets/${id}`)
      .then((r) => r.json())
      .then(async (data: TicketData) => {
        setTicket(data);
        track("ticket_viewed", { ticket_id: id, event_id: data.eventId });

        // If package, fetch package details for admission counts
        if (data.packagePurchaseId) {
          try {
            const pkgRes = await fetch(`/api/tickets/package/${data.packagePurchaseId}`);
            if (pkgRes.ok) {
              setPackageData(await pkgRes.json());
            }
          } catch { /* ignore */ }
        }
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [id]);

  const event = ticket?.event;
  // The booking's reference (same on every ticket of a group); falls back to this ticket's id.
  const shortId = (ticket?.bookingRef?.replace(/^HMO-/, "") ?? id.substring(0, 8)).toUpperCase();

  const totalAdmits = packageData
    ? packageData.tickets.length
    : 1;
  const admittedCount = packageData
    ? packageData.tickets.filter((t) => t.entryStatus === "admitted").length
    : ticket?.entryStatus === "admitted" ? 1 : 0;

  if (loading) {
    return (
      <main className="min-h-dvh" style={{ backgroundColor: "#0A090C" }}>
        <div style={{ padding: "80px 20px", textAlign: "center" }}>
          <p style={{ fontFamily: "var(--font-dm-sans)", color: "#A29FA8", fontSize: "14px" }}>
            Loading...
          </p>
        </div>
      </main>
    );
  }

  if (!ticket) {
    return (
      <main className="min-h-dvh" style={{ backgroundColor: "#0A090C" }}>
        <div style={{ padding: "80px 20px", textAlign: "center" }}>
          <p style={{ fontFamily: "var(--font-dm-sans)", color: "#C8C5CD", fontSize: "14px" }}>
            Ticket not found
          </p>
        </div>
      </main>
    );
  }

  return (
    <>
      <main className="min-h-dvh" style={{ backgroundColor: "#0A090C", paddingBottom: "calc(96px + env(safe-area-inset-bottom))" }}>
        {/* Poster: the landscape poster (2.6:1); falls back to the portrait one cropped */}
        {(event?.ticketVisualUrl || event?.backgroundImageUrl) && (
          <div style={{ position: "relative" }}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={(event.ticketVisualUrl || event.backgroundImageUrl)!}
              alt={event.title}
              style={{
                width: "100%",
                aspectRatio: event.ticketVisualUrl ? "2.6/1" : "16/9",
                objectFit: "cover",
                display: "block",
              }}
            />
            {/* Overlay nav */}
            <div
              style={{
                position: "absolute",
                top: "16px",
                right: "16px",
              }}
            >
              <button
                onClick={() => setSidebarOpen(true)}
                aria-label="Profile"
                style={{
                  width: "44px",
                  height: "44px",
                  borderRadius: "50%",
                  border: "1px solid rgba(255,255,255,.2)",
                  background: "transparent",
                  backdropFilter: "blur(10px)",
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
          </div>
        )}

        <div style={{ padding: "16px 20px" }}>
          {/* Booking confirmed status */}
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: "8px",
              marginBottom: "8px",
            }}
          >
            <span
              style={{
                width: "8px",
                height: "8px",
                borderRadius: "50%",
                background: "#5BF29B",
                display: "inline-block",
              }}
            />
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
              Booking confirmed &middot; HMO-{shortId}
            </span>
          </div>

          {/* YOU'RE IN */}
          <h1
            style={{
              fontFamily: "var(--font-dm-sans)",
              fontSize: "56px",
              fontWeight: 700,
              color: "#F2F0F3",
              margin: "0 0 24px",
              lineHeight: 0.88,
              letterSpacing: "-0.03em",
              textTransform: "uppercase",
            }}
          >
            {"YOU'RE IN"}
          </h1>

          {/* QR Widget — white card */}
          <div
            style={{
              background: "#F2F0F3",
              color: "#0A090C",
              borderRadius: "2px",
              marginBottom: "20px",
              cursor: "pointer",
              overflow: "hidden",
            }}
            onClick={() => {
              track("qr_enlarged", { ticket_id: id });
              setShowQr(true);
            }}
          >
            <div
              style={{
                display: "grid",
                gridTemplateColumns: "150px minmax(0,1fr)",
              }}
            >
              {/* Left — QR code */}
              <div
                style={{
                  padding: "16px",
                  borderRight: "1px dashed rgba(10,9,12,.3)",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={`/api/tickets/${id}/qr`}
                  alt="QR Code"
                  style={{
                    width: "118px",
                    height: "118px",
                    display: "block",
                  }}
                />
              </div>

              {/* Right — info */}
              <div style={{ padding: "16px 16px 16px 16px", display: "flex", flexDirection: "column", justifyContent: "center" }}>
                {/* Only meaningful for group bookings: one QR, one scan per person */}
                {totalAdmits > 1 && (
                  <p
                    style={{
                      fontFamily: "var(--font-dm-sans)",
                      fontSize: "11px",
                      fontWeight: 400,
                      color: "rgba(10,9,12,.5)",
                      letterSpacing: "0.14em",
                      textTransform: "uppercase",
                      margin: "0 0 8px",
                    }}
                  >
                    One code &middot; whole booking
                  </p>
                )}
                <p
                  style={{
                    fontFamily: "var(--font-dm-sans)",
                    fontSize: "22px",
                    fontWeight: 700,
                    color: "#0A090C",
                    margin: "0 0 4px",
                  }}
                >
                  Admits {totalAdmits}
                </p>
                <p
                  style={{
                    fontFamily: "var(--font-dm-sans)",
                    fontSize: "14px",
                    fontWeight: 400,
                    color: "rgba(10,9,12,.5)",
                    margin: "0 0 10px",
                  }}
                >
                  {admittedCount} of {totalAdmits} entered
                </p>

                {/* Progress bar segments */}
                <div style={{ display: "flex", gap: "3px", marginBottom: "12px" }}>
                  {Array.from({ length: totalAdmits }).map((_, i) => (
                    <div
                      key={i}
                      style={{
                        flex: 1,
                        height: "4px",
                        borderRadius: "2px",
                        background: i < admittedCount ? "#5BF29B" : "rgba(10,9,12,.15)",
                      }}
                    />
                  ))}
                </div>

                <p
                  style={{
                    fontFamily: "var(--font-dm-sans)",
                    fontSize: "12px",
                    fontWeight: 400,
                    color: "rgba(10,9,12,.4)",
                    margin: 0,
                  }}
                >
                  Tap to enlarge for the door
                </p>
              </div>
            </div>
          </div>

          {/* Event details: event, then date | doors, then the venue row (same as the event page) */}
          <div style={{ display: "grid", gridTemplateColumns: "minmax(0,1fr) minmax(0,1fr)", marginBottom: "16px", borderTop: "1px solid rgba(255,255,255,.12)" }}>
            <div style={{ gridColumn: "1 / -1", padding: "12px 0", borderBottom: "1px solid rgba(255,255,255,.12)" }}>
              <p style={detailLabel}>Event</p>
              <p style={detailValue}>{event?.title ?? "\u2014"}</p>
            </div>
            <div style={{ padding: "12px 12px 12px 0", borderBottom: "1px solid rgba(255,255,255,.12)" }}>
              <p style={detailLabel}>Date</p>
              <p style={detailValue}>{event ? formatDate(event.eventDate) : "\u2014"}</p>
            </div>
            <div style={{ padding: "12px 0 12px 16px", borderBottom: "1px solid rgba(255,255,255,.12)", borderLeft: "1px solid rgba(255,255,255,.12)" }}>
              <p style={detailLabel}>Doors</p>
              <p style={detailValue}>{event ? formatTime(event.eventDate, event.timeDisplay) : "\u2014"}</p>
            </div>
            {event && (
              <div style={{ gridColumn: "1 / -1" }}>
                <VenueRow
                  venue={[event.venue, event.location].filter(Boolean).join(", ")}
                  address={event.address}
                  mapsUrl={event.mapsUrl}
                  eventId={ticket.eventId}
                  onMessage={showToast}
                />
              </div>
            )}
          </div>

          {/* WhatsApp/email note */}
          <p
            style={{
              fontFamily: "var(--font-dm-sans)",
              fontSize: "14px",
              fontWeight: 400,
              color: "#C8C5CD",
              margin: "0 0 20px",
              lineHeight: 1.5,
            }}
          >
            {"We've also sent this ticket to WhatsApp and to your email."}
          </p>

          {/* Back to events */}
          <button
            onClick={() => router.push("/events")}
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              width: "100%",
              height: "56px",
              borderRadius: "2px",
              border: "1px solid rgba(255,255,255,.32)",
              background: "transparent",
              color: "#F2F0F3",
              fontFamily: "var(--font-dm-sans)",
              fontSize: "15px",
              fontWeight: 500,
              cursor: "pointer",
              gap: "8px",
            }}
          >
            Back to events <span>&rarr;</span>
          </button>
        </div>
      </main>

      <ProfileSidebar
        open={sidebarOpen}
        onClose={() => setSidebarOpen(false)}
        onLoginClick={() => setAuthSheetOpen(true)}
      />
      <AuthBottomSheet
        open={authSheetOpen}
        onClose={() => setAuthSheetOpen(false)}
        onSuccess={() => {
          setAuthSheetOpen(false);
          setSidebarOpen(false);
          window.location.reload();
        }}
      />

      <Toast message={toastMessage} visible={toastVisible} />

      {/* QR fullscreen overlay */}
      {showQr && (
        <div
          onClick={() => setShowQr(false)}
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(0,0,0,0.92)",
            zIndex: 100,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            cursor: "pointer",
          }}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={`/api/tickets/${id}/qr`}
            alt="QR Code"
            style={{
              width: "280px",
              height: "280px",
              borderRadius: "2px",
              background: "white",
              padding: "16px",
            }}
          />
        </div>
      )}
    </>
  );
}

const detailLabel: React.CSSProperties = {
  fontFamily: "var(--font-dm-sans)",
  fontSize: "11px",
  fontWeight: 400,
  color: "#A29FA8",
  letterSpacing: "0.14em",
  textTransform: "uppercase",
  margin: "0 0 4px",
};

const detailValue: React.CSSProperties = {
  fontFamily: "var(--font-dm-sans)",
  fontSize: "15px",
  fontWeight: 600,
  lineHeight: 1.35,
  color: "#F2F0F3",
  margin: 0,
};
