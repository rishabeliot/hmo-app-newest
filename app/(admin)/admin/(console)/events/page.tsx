"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Gate } from "../../_components/Gate";
import { adminFetch, errorMessage } from "../../_components/api";
import { canPlatform, hasDashboard, isHmoAdmin, useStaff } from "../../_components/staff";
import { formatDate } from "../../_components/ui";

type Event = {
  id: string;
  title: string;
  status: "draft" | "published" | "ended";
  isFeatured: boolean;
  eventDate: string;
  endsAt: string | null;
  venue: string | null;
  isTicketingClosed: boolean;
};

/** Published events whose end has passed are shown as Ended. */
function displayStatus(e: Event): "draft" | "published" | "ended" {
  if (e.status !== "published") return e.status;
  const end = e.endsAt ? new Date(e.endsAt) : new Date(new Date(e.eventDate).getTime() + 36 * 3600 * 1000);
  return end <= new Date() ? "ended" : "published";
}

/** HMO admins: every event. Partners: their assigned events only (filtered by the API). */
export default function AdminEventsPage() {
  return (
    <Gate allow={hasDashboard}>
      <EventsList />
    </Gate>
  );
}

function EventsList() {
  const router = useRouter();
  const me = useStaff();
  const [events, setEvents] = useState<Event[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    adminFetch<{ events: Event[] }>("/api/admin/events")
      .then((data) => setEvents(data.events))
      .catch((e) => setError(errorMessage(e)))
      .finally(() => setLoading(false));
  }, []);

  return (
    <div style={{ background: "#000000", minHeight: "100dvh", padding: "24px 24px 40px" }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: "24px" }}>
        <h1 style={{ fontFamily: "var(--font-jersey)", fontSize: "36px", color: "#ffffff", margin: 0 }}>
          {isHmoAdmin(me) ? "Events" : "My events"}
        </h1>
        {canPlatform(me, "events.create") && (
          <button
            onClick={() => router.push("/admin/events/new")}
            style={{
              fontFamily: "var(--font-dm-sans)",
              fontSize: "13px",
              color: "#ffffff",
              background: "rgba(255,255,255,0.1)",
              border: "1px solid rgba(255,255,255,0.2)",
              borderRadius: "24px",
              padding: "0 16px",
              minHeight: "44px",
              cursor: "pointer",
              whiteSpace: "nowrap",
            }}
          >
            + Add Event
          </button>
        )}
      </div>

      {loading && (
        <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
          {[1, 2, 3].map((i) => (
            <div key={i} className="glass" style={{ borderRadius: "16px", padding: "16px", height: "70px", opacity: 0.4 }} />
          ))}
        </div>
      )}

      {error && <p style={{ color: "#ff6b6b", fontFamily: "var(--font-dm-sans)", fontSize: "14px" }}>{error}</p>}

      {!loading && !error && events.length === 0 && (
        <p style={{ color: "rgba(255,255,255,0.5)", fontFamily: "var(--font-dm-sans)", fontSize: "14px" }}>No events found</p>
      )}

      <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
        {events.map((event) => (
          <button
            key={event.id}
            onClick={() => router.push(`/admin/events/${event.id}`)}
            className="glass"
            style={{
              borderRadius: "16px",
              padding: "16px",
              textAlign: "left",
              cursor: "pointer",
              width: "100%",
              background: "transparent",
              border: "1px solid rgba(255,255,255,0.1)",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px", marginBottom: "6px" }}>
              <span style={{ fontFamily: "var(--font-dm-sans)", fontSize: "17px", fontWeight: 700, color: "#ffffff" }}>{event.title}</span>
              <span style={{ display: "flex", gap: "6px", flexWrap: "wrap", justifyContent: "flex-end" }}>
                {event.isFeatured && <span style={tag("rgba(96,165,250,0.15)", "#93c5fd", "rgba(96,165,250,0.3)")}>Featured</span>}
                {(() => {
                  const st = displayStatus(event);
                  if (st === "draft") return <span style={tag("rgba(255,255,255,0.08)", "rgba(255,255,255,0.7)", "rgba(255,255,255,0.2)")}>Draft</span>;
                  if (st === "ended") return <span style={tag("rgba(255,255,255,0.08)", "rgba(255,255,255,0.5)", "rgba(255,255,255,0.15)")}>Ended</span>;
                  return event.isTicketingClosed ? (
                    <span style={tag("rgba(239,68,68,0.15)", "#f87171", "rgba(239,68,68,0.3)")}>Sales closed</span>
                  ) : (
                    <span style={tag("rgba(34,197,94,0.15)", "#4ade80", "rgba(34,197,94,0.3)")}>Published</span>
                  );
                })()}
              </span>
            </div>
            <p style={{ fontFamily: "var(--font-dm-sans)", fontSize: "13px", color: "rgba(255,255,255,0.6)", margin: 0 }}>
              {formatDate(event.eventDate)}
              {event.venue ? ` · ${event.venue}` : ""}
            </p>
          </button>
        ))}
      </div>
    </div>
  );
}

function tag(bg: string, color: string, border: string): React.CSSProperties {
  return {
    fontSize: "11px",
    fontFamily: "var(--font-dm-sans)",
    padding: "2px 10px",
    borderRadius: "99px",
    background: bg,
    color,
    border: `1px solid ${border}`,
    whiteSpace: "nowrap",
  };
}
