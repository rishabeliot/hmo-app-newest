"use client";

import { useEffect, useState } from "react";
import { adminDownload, adminFetch, errorMessage } from "../api";
import { errorText, formatDateTime, ghostButton, muted, table, td, th } from "../ui";

type Signup = { id: string; name: string | null; email: string; phone: string | null; createdAt: string };

/** Per-event "notify me" signups (HMO admin only — contains contact details). */
export function NotifyTab({ eventId, notify }: { eventId: string; notify: (m: string) => void }) {
  const [rows, setRows] = useState<Signup[] | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    adminFetch<{ signups: Signup[] }>(`/api/admin/events/${eventId}/notify`)
      .then((d) => setRows(d.signups))
      .catch((e) => setError(errorMessage(e)));
  }, [eventId]);

  if (error) return <p style={errorText}>{error}</p>;
  if (!rows) return <p style={muted}>Loading…</p>;
  return (
    <div>
      <div style={{ display: "flex", alignItems: "center", gap: "8px", marginBottom: "12px" }}>
        <p style={{ ...muted, margin: 0, flex: 1 }}>{rows.length} people asked to be notified about this event.</p>
        <button
          type="button"
          style={ghostButton}
          onClick={() => adminDownload(`/api/admin/events/${eventId}/notify/export`, "notify.csv").catch((e) => notify(errorMessage(e)))}
        >
          Export CSV
        </button>
      </div>
      <div style={{ overflowX: "auto" }}>
        <table style={table}>
          <thead>
            <tr>
              {["Name", "Email", "Phone", "Signed up"].map((h) => (
                <th key={h} style={th}>
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr>
                <td colSpan={4} style={{ ...td, textAlign: "center", color: "rgba(255,255,255,0.4)" }}>
                  No signups yet
                </td>
              </tr>
            )}
            {rows.map((r) => (
              <tr key={r.id} style={{ borderBottom: "1px solid rgba(255,255,255,0.05)" }}>
                <td style={{ ...td, color: "#fff" }}>{r.name ?? "—"}</td>
                <td style={td}>{r.email}</td>
                <td style={td}>{r.phone ?? "—"}</td>
                <td style={td}>{formatDateTime(r.createdAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
