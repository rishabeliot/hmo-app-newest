"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { track } from "@/lib/analytics";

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

function formatDate(dateStr: string) {
  return new Date(dateStr).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", year: "numeric" });
}

function formatDob(dateStr: string) {
  return new Date(dateStr).toLocaleDateString("en-IN", { day: "2-digit", month: "2-digit", year: "numeric" });
}

export default function ProfilePage() {
  const router = useRouter();
  const [user, setUser] = useState<User | null>(null);
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<"upcoming" | "past">("upcoming");

  useEffect(() => {
    track("profile_viewed");
    Promise.all([
      fetch("/api/auth/me").then((r) => r.ok ? r.json() : null),
      fetch("/api/tickets").then((r) => r.ok ? r.json() : []).catch(() => []),
    ]).then(([userData, ticketsData]) => {
      setUser(userData);
      setBookings(Array.isArray(ticketsData) ? ticketsData : []);
      setLoading(false);
    });
  }, []);

  const now = new Date();
  const upcoming = bookings.filter((b) => new Date(b.event.eventDate) >= now);
  const past = bookings.filter((b) => new Date(b.event.eventDate) < now);
  const activeBookings = tab === "upcoming" ? upcoming : past;

  async function handleSignOut() {
    track("signed_out");
    await fetch("/api/auth/logout", { method: "POST" });
    router.push("/events");
  }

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

  return (
    <main className="min-h-dvh" style={{ backgroundColor: "#0A090C", paddingBottom: "40px" }}>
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
          Profile
        </span>
        {/* Profile icon — white filled, inner dark border */}
        <div
          style={{
            width: "44px",
            height: "44px",
            borderRadius: "50%",
            border: "1px solid rgba(255,255,255,.2)",
            background: "transparent",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <div
            style={{
              width: "12px",
              height: "12px",
              borderRadius: "50%",
              background: "#F2F0F3",
              border: "1.5px solid #0A090C",
            }}
          />
        </div>
      </div>

      {/* User name */}
      <div style={{ padding: "16px 20px 32px" }}>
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
          {user?.name ?? "\u2014"}
        </h1>
      </div>

      {/* Profile fields */}
      <div style={{ padding: "0 20px" }}>
        <ProfileField label="Email" value={user?.email ?? "\u2014"} />
        <ProfileField label="Phone" value={user?.phoneNumber ?? "\u2014"} tabularNums />
        <ProfileField label="Date of birth" value={user?.dateOfBirth ? formatDob(user.dateOfBirth) : "\u2014"} tabularNums />
      </div>

      {/* My Bookings */}
      <div style={{ padding: "40px 20px 0" }}>
        <h2
          style={{
            fontFamily: "var(--font-dm-sans)",
            fontSize: "32px",
            fontWeight: 700,
            color: "#F2F0F3",
            margin: "0 0 16px",
            textTransform: "uppercase",
            letterSpacing: "-0.02em",
          }}
        >
          My Bookings
        </h2>

        {/* Tab buttons */}
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "1fr 1fr",
            border: "1px solid rgba(255,255,255,.24)",
            borderRadius: "0px",
            overflow: "hidden",
            marginBottom: "20px",
          }}
        >
          <button
            onClick={() => setTab("upcoming")}
            style={{
              height: "44px",
              background: tab === "upcoming" ? "#F2F0F3" : "transparent",
              border: "none",
              color: tab === "upcoming" ? "#0A090C" : "#C8C5CD",
              fontFamily: "var(--font-dm-sans)",
              fontSize: "14px",
              fontWeight: 600,
              cursor: "pointer",
            }}
          >
            Upcoming &middot; {upcoming.length}
          </button>
          <button
            onClick={() => setTab("past")}
            style={{
              height: "44px",
              background: tab === "past" ? "#F2F0F3" : "transparent",
              border: "none",
              borderLeft: "1px solid rgba(255,255,255,.24)",
              color: tab === "past" ? "#0A090C" : "#C8C5CD",
              fontFamily: "var(--font-dm-sans)",
              fontSize: "14px",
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
              margin: "20px 0",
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
                gridTemplateColumns: "64px minmax(0,1fr)",
                gap: "14px",
                padding: "14px 0",
                borderBottom: "1px solid rgba(255,255,255,.12)",
              }}
            >
              {/* Thumbnail */}
              {booking.event.backgroundImageUrl ? (
                <div
                  style={{
                    width: "64px",
                    height: "64px",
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
                    width: "64px",
                    height: "64px",
                    borderRadius: "2px",
                    background: "#141217",
                  }}
                />
              )}

              {/* Details */}
              <div style={{ minWidth: 0 }}>
                <p
                  style={{
                    fontFamily: "var(--font-dm-sans)",
                    fontSize: "15px",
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
                    fontSize: "13px",
                    fontWeight: 400,
                    color: "#A29FA8",
                    margin: "2px 0 0",
                  }}
                >
                  {formatDate(booking.event.eventDate)} &middot; 1 person
                </p>
                <p
                  style={{
                    fontFamily: "monospace",
                    fontSize: "11px",
                    fontWeight: 400,
                    color: "#A29FA8",
                    margin: "2px 0 0",
                    letterSpacing: "0.05em",
                  }}
                >
                  Ref HMO-{booking.id.substring(0, 8).toUpperCase()}
                </p>

                {/* Buttons row */}
                <div style={{ display: "flex", gap: "10px", marginTop: "10px" }}>
                  <Link
                    href={`/tickets/${booking.id}`}
                    style={{
                      padding: "8px 16px",
                      borderRadius: "2px",
                      background: "#F2F0F3",
                      color: "#0A090C",
                      fontFamily: "var(--font-dm-sans)",
                      fontSize: "13px",
                      fontWeight: 600,
                      textDecoration: "none",
                      display: "inline-flex",
                      alignItems: "center",
                      gap: "4px",
                    }}
                  >
                    Ticket &rarr;
                  </Link>
                  <Link
                    href={`/events/${booking.event.slug ?? booking.eventId}`}
                    style={{
                      padding: "8px 16px",
                      borderRadius: "2px",
                      background: "transparent",
                      border: "1px solid rgba(255,255,255,.12)",
                      color: "#F2F0F3",
                      fontFamily: "var(--font-dm-sans)",
                      fontSize: "13px",
                      fontWeight: 500,
                      textDecoration: "none",
                      display: "inline-flex",
                      alignItems: "center",
                    }}
                  >
                    Buy again
                  </Link>
                </div>
              </div>
            </div>
          ))
        )}
      </div>

      {/* Sign out */}
      <div style={{ padding: "40px 20px 0" }}>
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
    </main>
  );
}

function ProfileField({ label, value, tabularNums }: { label: string; value: string; tabularNums?: boolean }) {
  return (
    <div
      style={{
        padding: "12px 0",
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
          margin: "0 0 6px",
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
