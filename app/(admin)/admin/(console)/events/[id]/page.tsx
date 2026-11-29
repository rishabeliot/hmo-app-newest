"use client";

/**
 * Event console. Tabs appear by permission (from GET /admin/events/:id); every action is
 * re-checked by the API.
 *   HMO admin: Overview · Details · Venue · Page content · Tickets & phases · Fees · Media ·
 *              After the event · Bookings · Notify list · Scanner · Role Access
 *   Partner:   Overview · Bookings (names + quantities) · Scanner · Role Access
 */
import { Suspense, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useParams, usePathname, useRouter, useSearchParams } from "next/navigation";
import { Toast, useToast } from "@/app/components/Toast";
import { Gate } from "../../../_components/Gate";
import { adminFetch, errorMessage } from "../../../_components/api";
import { eventPermissions } from "../../../_components/staff";
import { StaffPanel } from "../../../_components/StaffPanel";
import { Scanner } from "../../../_components/Scanner";
import { errorText, formatDate, muted, pillButton } from "../../../_components/ui";
import type { AdminEvent } from "../../../_components/event/types";
import { DetailsTab } from "../../../_components/event/DetailsTab";
import { VenueTab } from "../../../_components/event/VenueTab";
import { ContentTab } from "../../../_components/event/ContentTab";
import { TicketsTab } from "../../../_components/event/TicketsTab";
import { FeesTab } from "../../../_components/event/FeesTab";
import { MediaTab } from "../../../_components/event/MediaTab";
import { SetsTab } from "../../../_components/event/SetsTab";
import { BookingsTab } from "../../../_components/event/BookingsTab";
import { NotifyTab } from "../../../_components/event/NotifyTab";
import { OverviewCards, type Stats } from "../../../_components/event/OverviewTab";

type TabKey = "overview" | "details" | "venue" | "content" | "tickets" | "fees" | "media" | "sets" | "bookings" | "notify" | "scanner" | "access";

export default function AdminEventPage() {
  const eventId = useParams().id as string;
  return (
    <Gate allow={(me) => eventPermissions(me, eventId).has("events.read_assigned")}>
      <Suspense fallback={null}>
        <EventConsole eventId={eventId} />
      </Suspense>
    </Gate>
  );
}

const STATUS_BADGE: Record<string, [string, string]> = {
  draft: ["Draft", "rgba(255,255,255,0.6)"],
  published: ["Published", "#4ade80"],
  ended: ["Ended", "rgba(255,255,255,0.6)"],
};

function EventConsole({ eventId }: { eventId: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const { message, visible, showToast } = useToast();
  const [event, setEvent] = useState<AdminEvent | null>(null);
  const [effectiveStatus, setEffectiveStatus] = useState("draft");
  const [perms, setPerms] = useState<Set<string>>(new Set());
  const [loadError, setLoadError] = useState("");
  const [stats, setStats] = useState<Stats | null>(null);
  const [statsError, setStatsError] = useState(false);

  useEffect(() => {
    adminFetch<{ event: AdminEvent; permissions: string[]; effectiveStatus: string }>(`/api/admin/events/${eventId}`)
      .then((d) => {
        setEvent(d.event);
        setPerms(new Set(d.permissions));
        setEffectiveStatus(d.effectiveStatus);
      })
      .catch((e) => setLoadError(errorMessage(e)));
  }, [eventId]);

  const loadStats = useCallback(() => {
    adminFetch<{ stats: Stats }>(`/api/admin/events/${eventId}/stats`)
      .then((d) => {
        setStats(d.stats);
        setStatsError(false);
      })
      .catch(() => setStatsError(true));
  }, [eventId]);
  useEffect(() => {
    if (perms.has("analytics.read")) loadStats();
  }, [perms, loadStats]);

  const tabs: { key: TabKey; label: string; show: boolean }[] = [
    { key: "overview", label: "Overview", show: perms.has("analytics.read") },
    { key: "details", label: "Details", show: perms.has("events.update") },
    { key: "venue", label: "Venue", show: perms.has("events.update") },
    { key: "content", label: "Page content", show: perms.has("events.update") },
    { key: "tickets", label: "Tickets & phases", show: perms.has("tickets.manage") },
    { key: "fees", label: "Fees", show: perms.has("payments.manage") },
    { key: "media", label: "Media", show: perms.has("events.update") },
    { key: "sets", label: "After the event", show: perms.has("events.update") },
    { key: "bookings", label: "Bookings", show: perms.has("attendees.read_limited") },
    { key: "notify", label: "Notify list", show: perms.has("notify.read") },
    { key: "scanner", label: "Scanner", show: perms.has("scanner.access") },
    { key: "access", label: "Role Access", show: perms.has("staff.read") },
  ];
  const visibleTabs = tabs.filter((t) => t.show);
  const requested = params.get("tab") as TabKey | null;
  const active: TabKey = visibleTabs.some((t) => t.key === requested) ? requested! : visibleTabs[0]?.key ?? "overview";
  const selectTab = (key: TabKey) => router.replace(`${pathname}?tab=${key}`, { scroll: false });

  const onSaved = (e: AdminEvent) => {
    setEvent(e);
    setEffectiveStatus(e.status);
  };

  if (loadError) return <p style={{ ...errorText, padding: "24px" }}>{loadError}</p>;
  const [statusLabel, statusColor] = STATUS_BADGE[effectiveStatus] ?? STATUS_BADGE.draft;
  const tabProps = event ? { event, onSaved, notify: showToast } : null;

  return (
    <div style={{ background: "#000000", minHeight: "100dvh", padding: "16px 20px 48px", maxWidth: "980px", margin: "0 auto" }}>
      <button
        onClick={() => router.push("/admin/events")}
        style={{ background: "none", border: "none", color: "rgba(255,255,255,0.5)", fontSize: "13px", fontFamily: "var(--font-dm-sans)", cursor: "pointer", padding: 0, minHeight: "44px" }}
      >
        ← Events
      </button>

      {!event ? (
        <div style={{ height: "60px", background: "rgba(255,255,255,0.05)", borderRadius: "8px", marginBottom: "20px" }} />
      ) : (
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: "12px", flexWrap: "wrap", marginBottom: "16px" }}>
          <div style={{ flex: 1, minWidth: "200px" }}>
            <h1 style={{ fontFamily: "var(--font-jersey)", fontSize: "28px", color: "#ffffff", margin: "0 0 6px 0" }}>{event.title}</h1>
            <div style={{ display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap" }}>
              <span style={{ fontSize: "11px", padding: "2px 8px", borderRadius: "99px", border: `1px solid ${statusColor}`, color: statusColor, fontFamily: "var(--font-dm-sans)" }}>{statusLabel}</span>
              {event.isFeatured && (
                <span style={{ fontSize: "11px", padding: "2px 8px", borderRadius: "99px", border: "1px solid #93c5fd", color: "#93c5fd", fontFamily: "var(--font-dm-sans)" }}>Featured</span>
              )}
              <span style={{ ...muted, fontSize: "13px" }}>
                {formatDate(event.eventDate)}
                {event.venue ? ` · ${event.venue}` : ""}
                {!perms.has("events.update") ? " · read-only" : ""}
              </span>
            </div>
          </div>
          {perms.has("scanner.access") && (
            <Link href={`/admin/events/${eventId}/scan`} className="glass" style={{ ...pillButton, display: "inline-flex", alignItems: "center", textDecoration: "none" }}>
              Open scanner
            </Link>
          )}
        </div>
      )}

      {visibleTabs.length > 1 && (
        <div role="tablist" style={{ display: "flex", gap: "4px", overflowX: "auto", background: "rgba(255,255,255,0.05)", borderRadius: "99px", padding: "4px", marginBottom: "20px" }}>
          {visibleTabs.map(({ key, label }) => (
            <button
              key={key}
              role="tab"
              aria-selected={active === key}
              onClick={() => selectTab(key)}
              style={{
                flex: "0 0 auto",
                minHeight: "40px",
                padding: "0 14px",
                borderRadius: "99px",
                border: "none",
                fontSize: "14px",
                whiteSpace: "nowrap",
                fontFamily: "var(--font-dm-sans)",
                cursor: "pointer",
                background: active === key ? "#ffffff" : "transparent",
                color: active === key ? "#000000" : "rgba(255,255,255,0.55)",
                fontWeight: active === key ? 700 : 400,
              }}
            >
              {label}
            </button>
          ))}
        </div>
      )}

      {active === "overview" && <OverviewCards stats={stats} error={statsError} />}
      {tabProps && active === "details" && <DetailsTab {...tabProps} />}
      {tabProps && active === "venue" && <VenueTab {...tabProps} />}
      {tabProps && active === "content" && <ContentTab {...tabProps} />}
      {tabProps && active === "tickets" && <TicketsTab {...tabProps} />}
      {tabProps && active === "fees" && <FeesTab {...tabProps} />}
      {tabProps && active === "media" && <MediaTab {...tabProps} />}
      {active === "sets" && <SetsTab eventId={eventId} notify={showToast} />}
      {active === "bookings" && (
        <BookingsTab
          eventId={eventId}
          canExport={perms.has("attendees.export")}
          canManualBook={perms.has("payments.manage")}
          canForceConfirm={perms.has("payments.force_confirm")}
          canShowQr={perms.has("tickets.manage")}
          notify={showToast}
          onChanged={loadStats}
        />
      )}
      {active === "notify" && <NotifyTab eventId={eventId} notify={showToast} />}
      {active === "scanner" && <Scanner eventId={eventId} showAttendeeList={perms.has("scanner.attendee_list")} />}
      {active === "access" && <StaffPanel eventId={eventId} perms={perms} notify={showToast} />}

      <Toast message={message} visible={visible} />
    </div>
  );
}
