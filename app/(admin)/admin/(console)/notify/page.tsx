"use client";

import { useEffect, useState } from "react";
import { Gate } from "../../_components/Gate";
import { adminDownload, adminFetch, errorMessage } from "../../_components/api";
import { canPlatform } from "../../_components/staff";
import { errorText, formatDateTime, ghostButton, h1, muted, page, table, td, th } from "../../_components/ui";

type Signup = { id: string; email: string; eventTitle: string | null; createdAt: string };

/**
 * Everyone who tapped "Notify me" (HMO admin only — contains email addresses).
 * "Next event" = the general list from the home page when nothing is on sale.
 * Nothing is sent automatically: export the list and email people when tickets go live.
 */
export default function NotifyPage() {
  return (
    <Gate allow={(me) => canPlatform(me, "notify.read")}>
      <NotifyList />
    </Gate>
  );
}

function NotifyList() {
  const [rows, setRows] = useState<Signup[] | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    adminFetch<{ signups: Signup[] }>("/api/admin/notify")
      .then((d) => setRows(d.signups))
      .catch((e) => setError(errorMessage(e)));
  }, []);

  return (
    <div style={page}>
      <div style={{ display: "flex", alignItems: "center", gap: "8px", marginBottom: "8px" }}>
        <h1 style={{ ...h1, margin: 0, flex: 1 }}>Notify list</h1>
        <button
          type="button"
          style={ghostButton}
          onClick={() => adminDownload("/api/admin/notify/export", "notify-list.csv").catch((e) => setError(errorMessage(e)))}
        >
          Export CSV
        </button>
      </div>
      <p style={{ ...muted, margin: "0 0 16px" }}>
        People who tapped &ldquo;Notify me&rdquo;. Nothing is sent automatically — export the list and email them when tickets go live.
      </p>
      {error && <p style={errorText}>{error}</p>}
      {!rows && !error && <p style={muted}>Loading…</p>}
      {rows && (
        <div style={{ overflowX: "auto" }}>
          <table style={table}>
            <thead>
              <tr>
                {["Email", "List", "Signed up"].map((h) => (
                  <th key={h} style={th}>
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 && (
                <tr>
                  <td colSpan={3} style={{ ...td, textAlign: "center", color: "rgba(255,255,255,0.4)" }}>
                    No signups yet
                  </td>
                </tr>
              )}
              {rows.map((r) => (
                <tr key={r.id} style={{ borderBottom: "1px solid rgba(255,255,255,0.05)" }}>
                  <td style={{ ...td, color: "#fff" }}>{r.email}</td>
                  <td style={td}>{r.eventTitle ?? "Next event"}</td>
                  <td style={td}>{formatDateTime(r.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
