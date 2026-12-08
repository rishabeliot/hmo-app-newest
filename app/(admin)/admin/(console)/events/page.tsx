"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Gate } from "../../_components/Gate";
import { adminFetch, errorMessage } from "../../_components/api";
import { canPlatform, hasDashboard, isHmoAdmin, useStaff } from "../../_components/staff";
import { formatDate } from "../../_components/ui";
import { ConfirmDialog } from "../../_components/ConfirmDialog";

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
  const [deleting, setDeleting] = useState<Event | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  const canDelete = canPlatform(me, "events.delete");

  async function confirmDelete() {
    if (!deleting) return;
    setDeleteBusy(true);
    setDeleteError("");
    try {
      await adminFetch(`/api/admin/events/${deleting.id}`, { method: "DELETE" });
      setEvents((list) => list.filter((e) => e.id !== deleting.id));
      setDeleting(null);
    } catch (e) {
      setDeleteError(errorMessage(e));
    } finally {
      setDeleteBusy(false);
    }
  }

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
          <div
            key={event.id}
            className="glass"
            style={{ display: "flex", alignItems: "stretch", borderRadius: "16px", border: "1px solid rgba(255,255,255,0.1)" }}
          >
          <button
            onClick={() => router.push(`/admin/events/${event.id}`)}
            style={{
              flex: 1,
              minWidth: 0,
              borderRadius: "16px",
              padding: "16px",
              textAlign: "left",
              cursor: "pointer",
              background: "transparent",
              border: "none",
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
          {canDelete && (
            <button
              type="button"
              onClick={() => { setDeleteError(""); setDeleting(event); }}
              aria-label={`Delete ${event.title}`}
              style={{
                alignSelf: "center",
                margin: "0 12px",
                minHeight: "44px",
                padding: "0 14px",
                borderRadius: "22px",
                background: "transparent",
                border: "1px solid rgba(248,113,113,0.35)",
                color: "#f87171",
                fontFamily: "var(--font-dm-sans)",
                fontSize: "13px",
                cursor: "pointer",
                whiteSpace: "nowrap",
              }}
            >
              Delete
            </button>
          )}
          </div>
        ))}
      </div>

      <ConfirmDialog
        open={deleting !== null}
        title={`Delete ${deleting?.title ?? "this event"}?`}
        body={
          <>
            This permanently deletes the event, its ticket setup and anything not yet paid for. It can&apos;t be undone.
            Events where people already have tickets can&apos;t be deleted — unpublish those instead.
            {deleteError && <span style={{ display: "block", color: "#f87171", marginTop: "10px" }}>{deleteError}</span>}
          </>
        }
        confirmLabel="Delete event"
        danger
        busy={deleteBusy}
        onConfirm={confirmDelete}
        onCancel={() => setDeleting(null)}
      />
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
