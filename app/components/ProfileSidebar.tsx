"use client";

import { useEffect, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import Link from "next/link";
import { track } from "@/lib/analytics";
import { HOME_CACHE_KEY } from "@/app/components/homeCache";

interface User {
  id: string;
  email: string;
  name: string | null;
  phoneNumber: string | null;
  dateOfBirth: string | null;
}

interface Booking {
  id: string;
  eventId: string;
  bookingStatus: string;
  entryStatus: string;
  createdAt: string;
  event: {
    slug?: string;
    title: string;
    eventDate: string;
    venue: string | null;
    backgroundImageUrl: string | null;
  };
}

export interface ProfileSidebarProps {
  open: boolean;
  onClose: () => void;
  onLoginClick: () => void;
  /** Bump after a login/logout to refetch the user and bookings while the sidebar stays open. */
  refreshKey?: number;
}

function formatDate(dateStr: string) {
  return new Date(dateStr).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", year: "numeric" });
}

function formatDob(dateStr: string) {
  return new Date(dateStr).toLocaleDateString("en-IN", { day: "2-digit", month: "2-digit", year: "numeric" });
}

export default function ProfileSidebar({ open, onClose, onLoginClick, refreshKey = 0 }: ProfileSidebarProps) {
  const [user, setUser] = useState<User | null>(null);
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<"upcoming" | "past">("upcoming");
  const [isLoggedOut, setIsLoggedOut] = useState(false);
  /** When the bookings were loaded; splits them into Upcoming / Past. */
  const [now, setNow] = useState(0);

  useEffect(() => {
    if (!open) return;
    setLoading(true);
    setIsLoggedOut(false);

    Promise.all([
      fetch("/api/auth/me").then((r) => r.ok ? r.json() : null).catch(() => null),
      fetch("/api/tickets").then((r) => r.ok ? r.json() : []).catch(() => []),
    ]).then(([userData, ticketsData]) => {
      if (!userData) {
        setIsLoggedOut(true);
        setUser(null);
        setBookings([]);
      } else {
        setUser(userData);
        setBookings(Array.isArray(ticketsData) ? ticketsData : []);
        setNow(Date.now());
      }
      setLoading(false);
    });
  }, [open, refreshKey]);

  // Same rule as the API's home page: a booking moves to Past 36 h after the event starts,
  // so it stays under Upcoming (with its QR) through the night of the event.
  const isOver = (b: Booking) => +new Date(b.event.eventDate) + 36 * 3600 * 1000 < now;
  const upcoming = bookings.filter((b) => !isOver(b));
  const past = bookings.filter(isOver);
  const activeBookings = tab === "upcoming" ? upcoming : past;

  async function handleSignOut() {
    track("signed_out");
    await fetch("/api/auth/logout", { method: "POST" });
    try {
      localStorage.removeItem(HOME_CACHE_KEY);
    } catch {}
    onClose();
    window.location.reload();
  }

  return (
    <AnimatePresence>
      {open && (
        <>
          {/* Backdrop */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
            style={{
              position: "fixed",
              inset: 0,
              background: "rgba(0,0,0,0.7)",
              zIndex: 50,
            }}
          />

          {/* Panel */}
          <motion.div
            initial={{ x: "100%" }}
            animate={{ x: 0 }}
            exit={{ x: "100%" }}
            transition={{ type: "spring", damping: 30, stiffness: 300 }}
            style={{
              position: "fixed",
              top: 0,
              right: 0,
              bottom: 0,
              width: "min(85vw, 360px)",
              background: "#0A090C",
              borderLeft: "1px solid rgba(255,255,255,.1)",
              zIndex: 51,
              overflowY: "auto",
              WebkitOverflowScrolling: "touch",
              display: "flex",
              flexDirection: "column",
            }}
          >
            {/* Top bar */}
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                padding: "16px 20px",
                flexShrink: 0,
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
                Profile
              </span>
              <button
                onClick={onClose}
                aria-label="Close"
                style={{
                  width: "44px",
                  height: "44px",
                  borderRadius: "50%",
                  border: "1px solid rgba(255,255,255,.2)",
                  background: "transparent",
                  color: "#F2F0F3",
                  fontSize: "18px",
                  cursor: "pointer",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                &times;
              </button>
            </div>

            {/* Content */}
            <div style={{ flex: 1, padding: "0 20px 40px" }}>
              {loading ? (
                <div style={{ padding: "40px 0", textAlign: "center" }}>
                  <p style={{ fontFamily: "var(--font-dm-sans)", color: "#A29FA8", fontSize: "14px" }}>
                    Loading...
                  </p>
                </div>
              ) : isLoggedOut ? (
                /* ── Logged-out state ── */
                <div style={{ paddingTop: "32px" }}>
                  <button
                    onClick={onLoginClick}
                    style={{
                      width: "100%",
                      height: "52px",
                      borderRadius: "2px",
                      border: "1px solid rgba(255,255,255,.24)",
                      background: "transparent",
                      color: "#F2F0F3",
                      fontFamily: "var(--font-dm-sans)",
                      fontSize: "15px",
                      fontWeight: 500,
                      cursor: "pointer",
                    }}
                  >
                    Login / Signup
                  </button>
                </div>
              ) : (
                /* ── Logged-in state ── */
                <>
                  {/* User name */}
                  <h2
                    style={{
                      fontFamily: "var(--font-dm-sans)",
                      fontSize: "32px",
                      fontWeight: 700,
                      color: "#F2F0F3",
                      margin: "0 0 24px",
                      lineHeight: 0.92,
                      letterSpacing: "-0.02em",
                      textTransform: "uppercase",
                    }}
                  >
                    {user?.name ?? "\u2014"}
                  </h2>

                  {/* Profile fields */}
                  <ProfileField label="Email" value={user?.email ?? "\u2014"} />
                  <ProfileField label="Phone" value={user?.phoneNumber ?? "\u2014"} tabularNums />
                  <ProfileField label="Date of birth" value={user?.dateOfBirth ? formatDob(user.dateOfBirth) : "\u2014"} tabularNums />

                  {/* My Bookings */}
                  <h3
                    style={{
                      fontFamily: "var(--font-dm-sans)",
                      fontSize: "11px",
                      fontWeight: 400,
                      color: "#A29FA8",
                      letterSpacing: "0.14em",
                      textTransform: "uppercase",
                      margin: "32px 0 12px",
                    }}
                  >
                    My Bookings
                  </h3>

                  {/* Tab buttons */}
                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "1fr 1fr",
                      border: "1px solid rgba(255,255,255,.24)",
                      overflow: "hidden",
                      marginBottom: "16px",
                    }}
                  >
                    <button
                      onClick={() => setTab("upcoming")}
                      style={{
                        height: "40px",
                        background: tab === "upcoming" ? "#F2F0F3" : "transparent",
                        border: "none",
                        color: tab === "upcoming" ? "#0A090C" : "#C8C5CD",
                        fontFamily: "var(--font-dm-sans)",
                        fontSize: "13px",
                        fontWeight: 600,
                        cursor: "pointer",
                      }}
                    >
                      Upcoming &middot; {upcoming.length}
                    </button>
                    <button
                      onClick={() => setTab("past")}
                      style={{
                        height: "40px",
                        background: tab === "past" ? "#F2F0F3" : "transparent",
                        border: "none",
                        borderLeft: "1px solid rgba(255,255,255,.24)",
                        color: tab === "past" ? "#0A090C" : "#C8C5CD",
                        fontFamily: "var(--font-dm-sans)",
                        fontSize: "13px",
                        fontWeight: 600,
                        cursor: "pointer",
                      }}
                    >
                      Past &middot; {past.length}
                    </button>
                  </div>

                  {/* Booking cards */}
                  {activeBookings.length === 0 ? (
                    <p
                      style={{
                        fontFamily: "var(--font-dm-sans)",
                        fontSize: "14px",
                        fontWeight: 400,
                        color: "#A29FA8",
                        margin: "16px 0",
                        textAlign: "center",
                      }}
                    >
                      No {tab} bookings
                    </p>
                  ) : (
                    activeBookings.map((booking) => (
                      <div
                        key={booking.id}
                        style={{
                          display: "grid",
                          gridTemplateColumns: "56px minmax(0,1fr)",
                          gap: "12px",
                          padding: "12px 0",
                          borderBottom: "1px solid rgba(255,255,255,.12)",
                        }}
                      >
                        {/* Thumbnail */}
                        {booking.event.backgroundImageUrl ? (
                          <div
                            style={{
                              width: "56px",
                              height: "56px",
                              borderRadius: "2px",
                              overflow: "hidden",
                            }}
                          >
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img
                              src={booking.event.backgroundImageUrl}
                              alt={booking.event.title}
                              style={{
                                width: "100%",
                                height: "100%",
                                objectFit: "cover",
                                display: "block",
                              }}
                            />
                          </div>
                        ) : (
                          <div
                            style={{
                              width: "56px",
                              height: "56px",
                              borderRadius: "2px",
                              background: "#141217",
                            }}
                          />
                        )}

                        {/* Details */}
                        <div style={{ minWidth: 0, display: "flex", flexDirection: "column", justifyContent: "center" }}>
                          <p
                            style={{
                              fontFamily: "var(--font-dm-sans)",
                              fontSize: "14px",
                              fontWeight: 500,
                              color: "#F2F0F3",
                              margin: 0,
                              whiteSpace: "nowrap",
                              overflow: "hidden",
                              textOverflow: "ellipsis",
                            }}
                          >
                            {booking.event.title}
                          </p>
                          <p
                            style={{
                              fontFamily: "var(--font-dm-sans)",
                              fontSize: "12px",
                              fontWeight: 400,
                              color: "#A29FA8",
                              margin: "2px 0 0",
                            }}
                          >
                            {formatDate(booking.event.eventDate)}
                          </p>
                          <div style={{ display: "flex", gap: "8px", marginTop: "8px" }}>
                            {tab === "upcoming" ? (
                              <Link
                                href={`/tickets/${booking.id}`}
                                onClick={onClose}
                                style={{
                                  padding: "6px 12px",
                                  borderRadius: "2px",
                                  background: "#F2F0F3",
                                  color: "#0A090C",
                                  fontFamily: "var(--font-dm-sans)",
                                  fontSize: "12px",
                                  fontWeight: 600,
                                  textDecoration: "none",
                                  display: "inline-flex",
                                  alignItems: "center",
                                  gap: "4px",
                                }}
                              >
                                Ticket &rarr;
                              </Link>
                            ) : (
                              <Link
                                href={`/tickets/${booking.id}`}
                                onClick={onClose}
                                style={{
                                  padding: "6px 12px",
                                  borderRadius: "2px",
                                  background: "transparent",
                                  border: "1px solid rgba(255,255,255,.12)",
                                  color: "#F2F0F3",
                                  fontFamily: "var(--font-dm-sans)",
                                  fontSize: "12px",
                                  fontWeight: 500,
                                  textDecoration: "none",
                                  display: "inline-flex",
                                  alignItems: "center",
                                }}
                              >
                                View ticket
                              </Link>
                            )}
                          </div>
                        </div>
                      </div>
                    ))
                  )}

                  {/* Sign out */}
                  <div style={{ paddingTop: "32px" }}>
                    <button
                      onClick={handleSignOut}
                      style={{
                        background: "none",
                        border: "none",
                        color: "#C8C5CD",
                        fontFamily: "var(--font-dm-sans)",
                        fontSize: "15px",
                        fontWeight: 400,
                        cursor: "pointer",
                        textDecoration: "underline",
                        padding: 0,
                      }}
                    >
                      Sign out
                    </button>
                  </div>
                </>
              )}
            </div>
          </motion.div>
        </>
      )}
    </AnimatePresence>
  );
}

function ProfileField({ label, value, tabularNums }: { label: string; value: string; tabularNums?: boolean }) {
  return (
    <div
      style={{
        padding: "10px 0",
        borderBottom: "1px solid rgba(255,255,255,.12)",
      }}
    >
      <p
        style={{
          fontFamily: "var(--font-dm-sans)",
          fontSize: "11px",
          fontWeight: 400,
          color: "#A29FA8",
          letterSpacing: "0.14em",
          textTransform: "uppercase",
          margin: "0 0 4px",
        }}
      >
        {label}
      </p>
      <p
        style={{
          fontFamily: "var(--font-dm-sans)",
          fontSize: "15px",
          fontWeight: 500,
          color: "#F2F0F3",
          margin: 0,
          wordBreak: "break-all",
          ...(tabularNums ? { fontVariantNumeric: "tabular-nums" } : {}),
        }}
      >
        {value}
      </p>
    </div>
  );
}
