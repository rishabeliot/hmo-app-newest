"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { Gate } from "../../../../_components/Gate";
import { Scanner } from "../../../../_components/Scanner";
import { eventPermissions, scannerAssignments, useStaff } from "../../../../_components/staff";
import { muted, page } from "../../../../_components/ui";

/** Full-screen door scanner. For bouncers this page is the whole app. */
export default function ScanPage() {
  const eventId = useParams().id as string;
  const me = useStaff();
  const perms = eventPermissions(me, eventId);
  const assignment = me.assignments.find((a) => a.eventId === eventId);
  const others = scannerAssignments(me).filter((a) => a.eventId !== eventId);

  return (
    <Gate allow={(m) => eventPermissions(m, eventId).has("scanner.access")}>
      <main style={{ ...page, maxWidth: "520px", margin: "0 auto" }}>
        <div style={{ display: "flex", alignItems: "baseline", gap: "12px", marginBottom: "12px", flexWrap: "wrap" }}>
          <h1 style={{ fontFamily: "var(--font-jersey)", fontSize: "28px", color: "#fff", margin: 0, flex: 1 }}>
            {assignment?.eventTitle ?? "Scanner"}
          </h1>
          {perms.has("events.read_assigned") && (
            <Link href={`/admin/events/${eventId}`} style={{ ...muted, fontSize: "13px" }}>
              Event dashboard →
            </Link>
          )}
          {!perms.has("events.read_assigned") && others.length > 0 && (
            <Link href="/admin/scan" style={{ ...muted, fontSize: "13px" }}>
              Switch event
            </Link>
          )}
        </div>
        <Scanner eventId={eventId} showAttendeeList={perms.has("scanner.attendee_list")} />
      </main>
    </Gate>
  );
}
