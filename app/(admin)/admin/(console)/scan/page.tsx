"use client";

import Link from "next/link";
import { Gate } from "../../_components/Gate";
import { scannerAssignments, useStaff } from "../../_components/staff";
import { card, formatDate, h1, muted, page } from "../../_components/ui";

/** Event picker for door staff assigned to several events. */
export default function ScanPicker() {
  const me = useStaff();
  const events = scannerAssignments(me);
  return (
    <Gate allow={(m) => scannerAssignments(m).length > 0}>
      <main style={page}>
        <h1 style={h1}>Choose an event</h1>
        <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
          {events.map((a) => (
            <Link key={a.eventId} href={`/admin/events/${a.eventId}/scan`} style={{ ...card, textDecoration: "none", display: "block" }}>
              <span style={{ color: "#fff", fontFamily: "var(--font-dm-sans)", fontWeight: 700, fontSize: "17px" }}>{a.eventTitle}</span>
              <p style={{ ...muted, fontSize: "13px", margin: "4px 0 0" }}>
                {formatDate(a.eventDate)} · {a.role === "bouncer" ? "Bouncer" : "Partner"}
                {a.expiresAt ? ` · access until ${formatDate(a.expiresAt)}` : ""}
              </p>
            </Link>
          ))}
        </div>
      </main>
    </Gate>
  );
}
