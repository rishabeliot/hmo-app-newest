"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { track, identify } from "@/lib/analytics";
import ProfileSidebar from "@/app/components/ProfileSidebar";
import AuthBottomSheet from "@/app/components/AuthBottomSheet";
import NotifySheet, { notifyStorageKey } from "@/app/components/NotifySheet";
import { HOME_CACHE_KEY } from "@/app/components/homeCache";

interface Event {
  id: string;
  /** URL slug ("hmo-365"); links use it when present. */
  slug?: string;
  title: string;
  description: string | null;
  eventDate: string;
  venue: string | null;
  location: string | null;
  backgroundImageUrl: string | null;
  youtubeUrl: string | null;
  isTicketingClosed: boolean;
  isUpcoming: boolean;
  isAllowed: boolean;
  isBooked: boolean;
  defaultTicketPrice: number | null;
}

interface EventsData {
  upcoming: Event | null;
  past: Event[];
}

function formatEventMeta(event: Event) {
  const d = new Date(event.eventDate);
  const day = d.toLocaleDateString("en-IN", { weekday: "short" });
  const date = d.getDate();
  const month = d.toLocaleDateString("en-IN", { month: "short" });
  const time = d
    .toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", hour12: true })
    .toUpperCase();
  const venue = event.venue ?? "";
  const loc = event.location ?? "";
  const venuePart = [venue, loc].filter(Boolean).join(", ");
  const parts = [`${day} ${date} ${month}`, time, venuePart].filter(Boolean);
  return parts.join(" \u00B7 ");
}

function getStatusBadge(event: Event) {
  if (event.isBooked) {
    return { label: "You\u2019re going", dotColor: "#5BF29B" };
  }
  if (event.isTicketingClosed) {
    return { label: "Sold out", dotColor: "#A29FA8" };
  }
  return { label: "Tickets live now", dotColor: "#5BF29B" };
}

function extractYouTubeId(url: string): string | null {
  try {
    const u = new URL(url);
    if (u.hostname.includes("youtu.be")) return u.pathname.slice(1).split("/")[0];
    if (u.hostname.includes("youtube.com")) return u.searchParams.get("v");
  } catch { /* ignore */ }
  return null;
}

function VideoModal({ youtubeUrl, title, subtitle, onClose }: { youtubeUrl: string; title: string; subtitle: string; onClose: () => void }) {
  const videoId = extractYouTubeId(youtubeUrl);
  if (!videoId) return null;

  return (
    <div
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 100,
        background: "#0A090C",
      }}
    >
      {/* Top bar with close */}
      <div
        style={{
          height: "56px",
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          padding: "0 16px",
        }}
      >
        <button
          onClick={onClose}
          style={{
            width: "44px",
            height: "44px",
            borderRadius: "50%",
            background: "rgba(255,255,255,.08)",
            border: "none",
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
          Set
        </span>
        <div style={{ width: "44px" }} />
      </div>

      {/* YouTube embed — full width, no overflow hidden on parent */}
      <div
        style={{
          width: "100%",
          position: "relative",
          paddingTop: "56.25%",
          background: "#000",
        }}
      >
        <iframe
          src={`https://www.youtube.com/embed/${videoId}?autoplay=1&playsinline=1&rel=0&modestbranding=1&fs=1`}
          title={title}
          allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share; fullscreen"
          allowFullScreen
          style={{
            position: "absolute",
            top: 0,
            left: 0,
            width: "100%",
            height: "100%",
            border: "none",
          }}
        />
      </div>

      {/* Video info */}
      <div style={{ padding: "16px 20px" }}>
        <p
          style={{
            fontFamily: "var(--font-dm-sans)",
            fontSize: "18px",
            fontWeight: 600,
            color: "#F2F0F3",
            margin: "0 0 4px",
          }}
        >
          {title}
        </p>
        <p
          style={{
            fontFamily: "var(--font-dm-sans)",
            fontSize: "13px",
            fontWeight: 400,
            color: "#A29FA8",
            margin: 0,
          }}
        >
          {subtitle}
        </p>
      </div>

      {/* Fullscreen CSS — when YouTube goes fullscreen the iframe expands to fill the viewport */}
      <style>{`
        iframe:-webkit-full-screen {
          position: fixed !important;
          top: 0 !important;
          left: 0 !important;
          width: 100vw !important;
          height: 100vh !important;
          z-index: 9999 !important;
        }
        iframe:fullscreen {
          position: fixed !important;
          top: 0 !important;
          left: 0 !important;
          width: 100vw !important;
          height: 100vh !important;
          z-index: 9999 !important;
        }
      `}</style>
    </div>
  );
}

/** A recorded set in the "Past events" list (GET /api/sets, managed in admin → Past sets). */
interface PastSet {
  id: string;
  title: string;
  subtitle: string | null;
  youtubeUrl: string;
  thumbnailUrl: string;
}

function PastEventRow({ set: event, onPlay }: { set: PastSet; onPlay: (set: PastSet) => void }) {
  const handleClick = () => {
    track("past_set_clicked", { set_id: event.id });
    onPlay(event);
  };

  return (
    <button
      onClick={handleClick}
      style={{
        display: "grid",
        gridTemplateColumns: "128px minmax(0,1fr)",
        gap: "14px",
        padding: "14px 0",
        borderBottom: "1px solid rgba(255,255,255,.12)",
        background: "none",
        border: "none",
        borderBlockEnd: "1px solid rgba(255,255,255,.12)",
        cursor: "pointer",
        width: "100%",
        textAlign: "left",
        alignItems: "center",
      }}
    >
      {/* Thumbnail — use YouTube thumbnail if video available */}
      <div
        style={{
          width: "128px",
          aspectRatio: "16/9",
          borderRadius: "2px",
          overflow: "hidden",
          position: "relative",
          backgroundColor: "rgba(255,255,255,0.06)",
        }}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={event.thumbnailUrl}
          alt=""
          loading="lazy"
          onError={(e) => { e.currentTarget.style.visibility = "hidden"; }}
          style={{
            width: "100%",
            height: "100%",
            objectFit: "cover",
            display: "block",
          }}
        />
        {(
          <div
            style={{
              position: "absolute",
              bottom: "6px",
              left: "6px",
              width: "24px",
              height: "24px",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              background: "rgba(0,0,0,0.55)",
              borderRadius: "2px",
            }}
          >
            <svg width="10" height="12" viewBox="0 0 10 12" fill="white">
              <path d="M0 0l10 6-10 6V0z" />
            </svg>
          </div>
        )}
      </div>

      {/* Info */}
      <div style={{ display: "flex", flexDirection: "column", justifyContent: "center", gap: "4px" }}>
        <p
          style={{
            fontFamily: "var(--font-dm-sans)",
            fontSize: "16px",
            fontWeight: 600,
            color: "#F2F0F3",
            margin: 0,
            lineHeight: 1.3,
          }}
        >
          {event.title}
        </p>
        <p
          style={{
            fontFamily: "var(--font-dm-sans)",
            fontSize: "11px",
            fontWeight: 400,
            letterSpacing: ".08em",
            color: "#A29FA8",
            margin: 0,
            fontVariantNumeric: "tabular-nums",
          }}
        >
          {event.subtitle}
        </p>
      </div>
    </button>
  );
}

function SkeletonBlock({ width, height, radius }: { width: string | number; height: number; radius: number }) {
  return (
    <div
      style={{
        width,
        height,
        borderRadius: radius,
        background: "rgba(255,255,255,0.06)",
      }}
    />
  );
}

function HeroSkeleton() {
  return (
    <div style={{ padding: "0 20px" }}>
      <div
        style={{
          border: "1px solid rgba(255,255,255,.14)",
          borderRadius: "6px",
          overflow: "hidden",
        }}
      >
        <SkeletonBlock width="100%" height={420} radius={0} />
        <div style={{ padding: "16px", borderTop: "1px solid rgba(255,255,255,.1)" }}>
          <SkeletonBlock width="70%" height={36} radius={2} />
          <div style={{ height: "10px" }} />
          <SkeletonBlock width="85%" height={14} radius={2} />
          <div style={{ height: "16px" }} />
          <SkeletonBlock width="100%" height={52} radius={2} />
        </div>
      </div>
    </div>
  );
}

function PastEventsSkeleton() {
  return (
    <div style={{ padding: "0 20px", marginTop: "48px" }}>
      <SkeletonBlock width="50%" height={36} radius={2} />
      <div style={{ height: "16px" }} />
      {[1, 2, 3].map((i) => (
        <div
          key={i}
          style={{
            display: "grid",
            gridTemplateColumns: "128px 1fr",
            gap: "14px",
            padding: "14px 0",
            borderBottom: "1px solid rgba(255,255,255,.08)",
          }}
        >
          <SkeletonBlock width={128} height={72} radius={2} />
          <div style={{ display: "flex", flexDirection: "column", justifyContent: "center", gap: "6px" }}>
            <SkeletonBlock width="60%" height={16} radius={2} />
            <SkeletonBlock width="30%" height={11} radius={2} />
          </div>
        </div>
      ))}
    </div>
  );
}

export default function EventsPage() {
  const [user, setUser] = useState<{ id: string; email: string; name: string | null } | null>(null);
  const [eventsData, setEventsData] = useState<EventsData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [playingEvent, setPlayingEvent] = useState<PastSet | null>(null);
  const [sets, setSets] = useState<PastSet[]>([]);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [authSheetOpen, setAuthSheetOpen] = useState(false);
  const [sidebarRefreshKey, setSidebarRefreshKey] = useState(0);
  const [notifyOpen, setNotifyOpen] = useState(false);
  /** Already on the general notify list (remembered on this device). */
  const [onNotifyList, setOnNotifyList] = useState(false);
  useEffect(() => {
    try {
      setOnNotifyList(localStorage.getItem(notifyStorageKey()) === "1");
    } catch {}
  }, []);

  // `silent` refreshes data in place without swapping the page for skeletons (used after login)
  const load = async ({ silent = false }: { silent?: boolean } = {}) => {
    setError(null);
    if (!silent) {
      // Repeat visit: show what this device saw last time straight away, then refresh in place.
      let cached: { events?: EventsData; sets?: PastSet[] } | null = null;
      try {
        cached = JSON.parse(localStorage.getItem(HOME_CACHE_KEY) ?? "null");
      } catch {}
      if (cached?.events) {
        setEventsData(cached.events);
        setSets(cached.sets ?? []);
        silent = true;
        setLoading(false);
      } else {
        setLoading(true);
      }
    }
    try {
      const [userRes, eventsRes, setsRes] = await Promise.all([
        fetch("/api/auth/me").catch(() => null),
        fetch("/api/events"),
        fetch("/api/sets").catch(() => null),
      ]);
      const setsData = setsRes?.ok ? ((await setsRes.json()) as { sets: PastSet[] }) : null;
      setSets(setsData?.sets ?? []);
      const userData = userRes?.ok ? await userRes.json() : null;
      if (userData?.email) identify(userData.email);
      if (!eventsRes.ok) {
        if (!silent) setError("Failed to load. Please try again.");
        return;
      }
      setUser(userData);
      const events = (await eventsRes.json()) as EventsData;
      setEventsData(events);
      try {
        localStorage.setItem(HOME_CACHE_KEY, JSON.stringify({ events, sets: setsData?.sets ?? [] }));
      } catch {}
    } catch {
      if (!silent) setError("Failed to load. Please try again.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    track("events_page_viewed");
    load();
  }, []);

  const upcoming = eventsData?.upcoming;
  // "Past events" = the recorded sets, in the order set in admin → Past sets
  const past = sets;

  return (
    <main
      className="min-h-dvh"
      style={{
        backgroundColor: "#0A090C",
        fontFamily: "var(--font-dm-sans)",
      }}
    >
      {/* ── Top bar ── */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          height: "60px",
          padding: "0 20px",
        }}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/hmo-logo.png" alt="HMO" style={{ height: "40px", objectFit: "contain" }} />
        <button
          onClick={() => setSidebarOpen(true)}
          aria-label="Profile"
          style={{
            width: "44px",
            height: "44px",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            borderRadius: "50%",
            border: "1px solid rgba(255,255,255,.28)",
            background: "none",
            flexShrink: 0,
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

      {/* ── Error state ── */}
      {error && (
        <div style={{ padding: "80px 20px", textAlign: "center" }}>
          <p
            style={{
              color: "#C8C5CD",
              fontFamily: "var(--font-dm-sans)",
              fontSize: "14px",
              marginBottom: "20px",
            }}
          >
            {error}
          </p>
          <button
            onClick={() => load()}
            style={{
              padding: "12px 28px",
              borderRadius: "2px",
              background: "rgba(255,255,255,0.1)",
              border: "1px solid rgba(255,255,255,.14)",
              color: "#F2F0F3",
              fontFamily: "var(--font-dm-sans)",
              fontSize: "14px",
              fontWeight: 600,
              cursor: "pointer",
            }}
          >
            Retry
          </button>
        </div>
      )}

      {!error && (
        <>
          {/* ── Hero event ── */}
          <div style={{ padding: "0 20px" }}>
            {loading ? (
              <HeroSkeleton />
            ) : upcoming ? (
              <div
                style={{
                  border: "1px solid rgba(255,255,255,.14)",
                  borderRadius: "6px",
                  overflow: "hidden",
                }}
              >
                {/* Event image - portrait 4:5 */}
                <div
                  style={{
                    width: "100%",
                    aspectRatio: "4/5",
                    position: "relative",
                    backgroundColor: "rgba(255,255,255,0.04)",
                    overflow: "hidden",
                  }}
                >
                  {upcoming.backgroundImageUrl && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={upcoming.backgroundImageUrl}
                      alt={upcoming.title}
                      style={{
                        width: "100%",
                        height: "100%",
                        objectFit: "cover",
                        display: "block",
                      }}
                    />
                  )}

                  {/* Status badge */}
                  {(() => {
                    const badge = getStatusBadge(upcoming);
                    return (
                      <div
                        style={{
                          position: "absolute",
                          top: "12px",
                          left: "12px",
                          display: "flex",
                          alignItems: "center",
                          gap: "6px",
                          padding: "6px 10px",
                          background: "rgba(10,9,12,.78)",
                          backdropFilter: "blur(8px)",
                          WebkitBackdropFilter: "blur(8px)",
                          borderRadius: "2px",
                        }}
                      >
                        <div
                          style={{
                            width: "6px",
                            height: "6px",
                            borderRadius: "50%",
                            backgroundColor: badge.dotColor,
                          }}
                        />
                        <span
                          style={{
                            fontFamily: "var(--font-dm-sans)",
                            fontSize: "12px",
                            fontWeight: 500,
                            color: "#F2F0F3",
                          }}
                        >
                          {badge.label}
                        </span>
                      </div>
                    );
                  })()}
                </div>

                {/* Title area below image */}
                <div
                  style={{
                    borderTop: "1px solid rgba(255,255,255,.1)",
                    padding: "16px",
                  }}
                >
                  <h1
                    style={{
                      fontFamily: "var(--font-dm-sans)",
                      fontSize: "40px",
                      fontWeight: 700,
                      lineHeight: ".9",
                      letterSpacing: "-.02em",
                      textTransform: "uppercase",
                      color: "#F2F0F3",
                      margin: "0 0 10px",
                    }}
                  >
                    {upcoming.title}
                  </h1>
                  <p
                    style={{
                      fontFamily: "var(--font-dm-sans)",
                      fontSize: "14px",
                      fontWeight: 400,
                      color: "#C8C5CD",
                      margin: "0 0 16px",
                    }}
                  >
                    {formatEventMeta(upcoming)}
                  </p>

                  {/* CTA button */}
                  {upcoming.isBooked ? (
                    <Link
                      href={`/events/${upcoming.slug ?? upcoming.id}`}
                      onClick={() => track("view_event_clicked", { event_id: upcoming.id })}
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        gap: "8px",
                        height: "52px",
                        borderRadius: "2px",
                        border: "1px solid rgba(255,255,255,.14)",
                        background: "transparent",
                        fontFamily: "var(--font-dm-sans)",
                        fontSize: "16px",
                        fontWeight: 600,
                        color: "#C8C5CD",
                        textDecoration: "none",
                      }}
                    >
                      Booked &middot; View event &rarr;
                    </Link>
                  ) : upcoming.isTicketingClosed ? (
                    <Link
                      href={`/events/${upcoming.slug ?? upcoming.id}`}
                      onClick={() => track("view_sold_out_event_clicked", { event_id: upcoming.id })}
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        gap: "8px",
                        height: "52px",
                        borderRadius: "2px",
                        border: "1px solid rgba(255,255,255,.14)",
                        background: "transparent",
                        fontFamily: "var(--font-dm-sans)",
                        fontSize: "16px",
                        fontWeight: 600,
                        color: "#C8C5CD",
                        textDecoration: "none",
                      }}
                    >
                      Sold out &middot; View event &rarr;
                    </Link>
                  ) : (
                    <Link
                      href={`/events/${upcoming.slug ?? upcoming.id}`}
                      onClick={() => track("get_tickets_clicked", { event_id: upcoming.id })}
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        height: "52px",
                        borderRadius: "2px",
                        background: "white",
                        padding: "0 20px",
                        textDecoration: "none",
                        color: "black",
                        fontFamily: "var(--font-dm-sans)",
                        fontSize: "16px",
                        fontWeight: 600,
                      }}
                    >
                      <span>Get tickets</span>
                      <span style={{ fontSize: "20px" }}>&rarr;</span>
                    </Link>
                  )}
                </div>
              </div>
            ) : (
              /* Nothing on sale: "the next one is coming" + Notify me (design: isEmpty) */
              <div style={{ border: "1px solid rgba(255,255,255,.14)", borderRadius: "6px", padding: "20px", display: "flex", flexDirection: "column", gap: "12px" }}>
                <span style={{ fontFamily: "var(--font-dm-sans)", fontSize: "11px", letterSpacing: ".14em", textTransform: "uppercase", color: "#A29FA8" }}>
                  Next event &middot; To be announced
                </span>
                <h1 style={{ margin: 0, fontFamily: "var(--font-dm-sans)", fontWeight: 800, fontSize: "40px", lineHeight: 0.9, letterSpacing: "-.02em", textTransform: "uppercase", color: "#F2F0F3" }}>
                  The next one is coming
                </h1>
                <p style={{ margin: 0, fontFamily: "var(--font-dm-sans)", fontSize: "15px", lineHeight: 1.5, color: "#C8C5CD" }}>
                  We&apos;ll tell you the moment tickets go live.
                </p>
                {onNotifyList ? (
                  <div style={{ marginTop: "6px", height: "52px", boxSizing: "border-box", border: "1px solid rgba(91,242,155,.4)", borderRadius: "2px", display: "flex", alignItems: "center", justifyContent: "space-between", padding: "0 20px", fontFamily: "var(--font-dm-sans)", fontSize: "16px", fontWeight: 500, color: "#F2F0F3" }}>
                    You&apos;re on the list
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#5BF29B" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                      <path d="M5 12.5l4.5 4.5L19 7.5" />
                    </svg>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => { track("notify_opened", { from: "home_empty" }); setNotifyOpen(true); }}
                    style={{ marginTop: "6px", height: "52px", border: 0, borderRadius: "2px", background: "#F2F0F3", color: "#0A090C", fontFamily: "var(--font-dm-sans)", fontSize: "16px", fontWeight: 600, display: "flex", alignItems: "center", justifyContent: "space-between", padding: "0 20px", cursor: "pointer" }}
                  >
                    Notify me
                    <span style={{ fontSize: "18px" }} aria-hidden>→</span>
                  </button>
                )}
              </div>
            )}
          </div>

          {/* ── Loading skeletons for past events ── */}
          {loading && <PastEventsSkeleton />}

          {/* ── Past events ── */}
          {!loading && past.length > 0 && (
            <div style={{ padding: "0 20px", marginTop: "48px" }}>
              {/* Header row */}
              <div
                style={{
                  display: "flex",
                  alignItems: "baseline",
                  justifyContent: "space-between",
                  paddingBottom: "12px",
                  borderBottom: "1px solid rgba(255,255,255,.12)",
                }}
              >
                <h2
                  style={{
                    fontFamily: "var(--font-dm-sans)",
                    fontSize: "40px",
                    fontWeight: 700,
                    lineHeight: ".9",
                    letterSpacing: "-.02em",
                    textTransform: "uppercase",
                    color: "#F2F0F3",
                    margin: 0,
                  }}
                >
                  Past Events
                </h2>
                <span
                  style={{
                    fontFamily: "var(--font-dm-sans)",
                    fontSize: "11px",
                    fontWeight: 500,
                    color: "#A29FA8",
                    letterSpacing: ".14em",
                    textTransform: "uppercase",
                  }}
                >
                  Sets
                </span>
              </div>

              {/* Past event rows */}
              <div style={{ display: "flex", flexDirection: "column" }}>
                {past.map((set) => (
                  <PastEventRow key={set.id} set={set} onPlay={setPlayingEvent} />
                ))}
              </div>

              {/* All sets on YouTube link */}
              <button
                onClick={() => {
                  track("all_sets_youtube_clicked");
                  window.open("https://www.youtube.com/@hearmeoutcollective", "_blank");
                }}
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: "6px",
                  background: "none",
                  border: "none",
                  padding: "16px 0 0",
                  cursor: "pointer",
                  fontFamily: "var(--font-dm-sans)",
                  fontSize: "14px",
                  fontWeight: 500,
                  color: "#C8C5CD",
                }}
              >
                All sets on YouTube
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                  <path d="M7 17L17 7M8 7h9v9" />
                </svg>
              </button>
            </div>
          )}

          {/* ── Footer ── */}
          <footer
            style={{
              marginTop: "48px",
              padding: "24px 20px calc(40px + env(safe-area-inset-bottom))",
              borderTop: "1px solid rgba(255,255,255,.12)",
            }}
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/hmo-logo.png"
              alt="HMO"
              style={{ height: "28px", objectFit: "contain", display: "block", marginBottom: "16px" }}
            />

            <div
              style={{
                display: "flex",
                gap: "22px",
                fontFamily: "var(--font-dm-sans)",
                fontSize: "13px",
                fontWeight: 400,
                color: "#C8C5CD",
                marginBottom: "32px",
                flexWrap: "wrap",
              }}
            >
              <a
                href="https://www.instagram.com/hearmeout.collective/"
                target="_blank"
                rel="noopener noreferrer"
                style={{ color: "inherit", textDecoration: "none" }}
              >
                Instagram
              </a>
              <a href="mailto:hearmeout.work@gmail.com" style={{ color: "inherit", textDecoration: "none" }}>
                Contact
              </a>
            </div>

            <p
              style={{
                fontFamily: "var(--font-dm-sans)",
                fontSize: "11px",
                fontWeight: 400,
                color: "#A29FA8",
                margin: 0,
              }}
            >
              &copy; {new Date().getFullYear()} Hear Me Out Collective LLP. All rights reserved.
            </p>
          </footer>
        </>
      )}
      {/* ── YouTube video modal ── */}
      {playingEvent && (
        <VideoModal
          youtubeUrl={playingEvent.youtubeUrl}
          title={playingEvent.title}
          subtitle={playingEvent.subtitle ?? ""}
          onClose={() => setPlayingEvent(null)}
        />
      )}

      <NotifySheet open={notifyOpen} onClose={() => setNotifyOpen(false)} onJoined={() => setOnNotifyList(true)} />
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
          load({ silent: true });
        }}
      />
    </main>
  );
}
