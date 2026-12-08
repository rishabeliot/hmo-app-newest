"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Toast, useToast } from "@/app/components/Toast";
import { Gate } from "../../_components/Gate";
import { adminFetch, errorMessage } from "../../_components/api";
import { canPlatform } from "../../_components/staff";
import { badge, errorText, formatDate, formatDateTime, ghostButton, h1, muted, page, table, td, th } from "../../_components/ui";

type Row = {
  id: string;
  userId: string;
  email: string;
  name: string | null;
  role: "partner" | "bouncer";
  eventId: string;
  eventTitle: string;
  effectiveExpiresAt: string | null;
  active: boolean;
};
type Invite = { id: string; identifier: string; role: "partner" | "bouncer"; eventId: string; eventTitle: string; inviteExpiresAt: string };

const ROLE = { partner: "Partner", bouncer: "Bouncer" };

/** HMO admin overview of all staff across events. Invite/revoke per event on the event's Staff tab. */
export default function StaffOverview() {
  return (
    <Gate allow={(me) => canPlatform(me, "platform.manage")}>
      <Overview />
    </Gate>
  );
}

function Overview() {
  const { message, visible, showToast } = useToast();
  const [data, setData] = useState<{ staff: Row[]; invitations: Invite[] } | null>(null);
  const [error, setError] = useState("");

  const load = useCallback(() => {
    adminFetch<{ staff: Row[]; invitations: Invite[] }>("/api/admin/staff")
      .then(setData)
      .catch((e) => setError(errorMessage(e)));
  }, []);
  useEffect(load, [load]);

  async function forceLogout(r: Row) {
    if (!confirm(`Sign ${r.email} out of every device (team and customer sessions)?`)) return;
    try {
      await adminFetch(`/api/admin/users/${r.userId}/force-logout`, { method: "POST" });
      showToast("Signed out everywhere");
    } catch (e) {
      showToast(errorMessage(e));
    }
  }

  return (
    <main style={page}>
      <h1 style={h1}>Role Access</h1>
      <p style={{ ...muted, fontSize: "13px", marginTop: "-8px" }}>
        To invite or revoke, open an event and use its Role Access tab. Revoking takes effect on the person&apos;s next request.
      </p>
      {error && <p style={errorText}>{error}</p>}
      {!data && !error && <p style={muted}>Loading…</p>}
      {data && (
        <>
          <div style={{ overflowX: "auto", marginBottom: "28px" }}>
            <table style={table}>
              <thead>
                <tr>
                  {["Person", "Event", "Role", "Access", ""].map((h) => (
                    <th key={h} style={th}>
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {data.staff.length === 0 && (
                  <tr>
                    <td colSpan={5} style={{ ...td, textAlign: "center", color: "rgba(255,255,255,0.4)" }}>
                      No one has been given access yet
                    </td>
                  </tr>
                )}
                {data.staff.map((r) => (
                  <tr key={r.id} style={{ borderBottom: "1px solid rgba(255,255,255,0.05)" }}>
                    <td style={{ ...td, color: "#fff" }}>
                      {r.name ?? r.email}
                      {r.name && <div style={{ color: "rgba(255,255,255,0.45)", fontSize: "11px" }}>{r.email}</div>}
                    </td>
                    <td style={td}>
                      <Link href={`/admin/events/${r.eventId}`} style={{ color: "#fff" }}>
                        {r.eventTitle}
                      </Link>
                    </td>
                    <td style={td}>{ROLE[r.role]}</td>
                    <td style={td}>
                      <span style={badge(r.active)}>{r.active ? "Active" : "Expired"}</span>
                      <div style={{ color: "rgba(255,255,255,0.45)", fontSize: "11px", marginTop: "4px" }}>
                        {r.effectiveExpiresAt ? `until ${formatDateTime(r.effectiveExpiresAt)}` : "no expiry"}
                      </div>
                    </td>
                    <td style={td}>
                      <button onClick={() => forceLogout(r)} style={{ ...ghostButton, minHeight: "36px", fontSize: "12px" }}>
                        Force logout
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <h2 style={{ fontFamily: "var(--font-jersey)", fontSize: "22px", color: "#fff", margin: "0 0 12px" }}>Pending invitations</h2>
          {data.invitations.length === 0 ? (
            <p style={muted}>None</p>
          ) : (
            <div style={{ overflowX: "auto" }}>
              <table style={table}>
                <tbody>
                  {data.invitations.map((i) => (
                    <tr key={i.id} style={{ borderBottom: "1px solid rgba(255,255,255,0.05)" }}>
                      <td style={{ ...td, color: "#fff" }}>{i.identifier}</td>
                      <td style={td}>
                        <Link href={`/admin/events/${i.eventId}`} style={{ color: "#fff" }}>
                          {i.eventTitle}
                        </Link>
                      </td>
                      <td style={td}>{ROLE[i.role]}</td>
                      <td style={td}>expires {formatDate(i.inviteExpiresAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
      <Toast message={message} visible={visible} />
    </main>
  );
}
