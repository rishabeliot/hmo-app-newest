"use client";

import { useCallback, useEffect, useState } from "react";
import { Gate } from "../../_components/Gate";
import { adminFetch, errorMessage } from "../../_components/api";
import { canPlatform } from "../../_components/staff";
import { errorText, formatDateTime, ghostButton, h1, input, muted, page, table, td, th } from "../../_components/ui";

type Entry = {
  id: string;
  action: string;
  eventId: string | null;
  eventTitle: string | null;
  targetType: string | null;
  targetId: string | null;
  details: Record<string, unknown>;
  createdAt: string;
  actorEmail: string | null;
};

const ACTIONS = [
  "ticket.admit", "ticket.force_confirm", "attendee.add", "attendee.price_changed", "attendee.payment_mode_changed",
  "attendees.export", "waitlist.promote", "event.create", "event.update",
  "event.delete", "event.ticketing_changed", "event.waitlisting_changed", "ticketing.settings_changed", "fees.changed", "booking.manual_create", "staff.invite", "staff.invitation_accepted",
  "staff.invitation_revoked", "staff.revoke", "user.force_logout",
];

/** Read-only audit trail (HMO admin). Newest first, paginated by time. */
export default function AuditPage() {
  return (
    <Gate allow={(me) => canPlatform(me, "audit.read")}>
      <AuditLog />
    </Gate>
  );
}

function AuditLog() {
  const [entries, setEntries] = useState<Entry[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [action, setAction] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  const load = useCallback(
    async (before?: string) => {
      setLoading(true);
      try {
        const qs = new URLSearchParams({ limit: "50" });
        if (action) qs.set("action", action);
        if (before) qs.set("before", before);
        const d = await adminFetch<{ entries: Entry[]; next_before: string | null }>(`/api/admin/audit?${qs}`);
        setEntries((prev) => (before ? [...prev, ...d.entries] : d.entries));
        setNext(d.next_before);
        setError("");
      } catch (e) {
        setError(errorMessage(e));
      } finally {
        setLoading(false);
      }
    },
    [action]
  );

  useEffect(() => {
    load();
  }, [load]);

  return (
    <main style={page}>
      <h1 style={h1}>Audit log</h1>
      <select value={action} onChange={(e) => setAction(e.target.value)} style={{ ...input, maxWidth: "320px", marginBottom: "16px", cursor: "pointer" }} aria-label="Filter by action">
        <option value="" style={{ background: "#111" }}>
          All actions
        </option>
        {ACTIONS.map((a) => (
          <option key={a} value={a} style={{ background: "#111" }}>
            {a}
          </option>
        ))}
      </select>
      {error && <p style={errorText}>{error}</p>}
      <div style={{ overflowX: "auto" }}>
        <table style={table}>
          <thead>
            <tr>
              {["When", "Who", "Action", "Event", "Details"].map((h) => (
                <th key={h} style={th}>
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {entries.map((e) => (
              <tr key={e.id} style={{ borderBottom: "1px solid rgba(255,255,255,0.05)" }}>
                <td style={{ ...td, whiteSpace: "nowrap" }}>{formatDateTime(e.createdAt)}</td>
                <td style={td}>{e.actorEmail ?? "—"}</td>
                <td style={{ ...td, color: "#fff", whiteSpace: "nowrap" }}>{e.action}</td>
                <td style={td}>{e.eventTitle ?? "—"}</td>
                <td style={{ ...td, fontFamily: "ui-monospace, monospace", fontSize: "11px", maxWidth: "420px", wordBreak: "break-word" }}>
                  {e.targetType ? `${e.targetType} ${e.targetId?.slice(0, 8) ?? ""} · ` : ""}
                  {JSON.stringify(e.details)}
                </td>
              </tr>
            ))}
            {!loading && entries.length === 0 && (
              <tr>
                <td colSpan={5} style={{ ...td, textAlign: "center", color: "rgba(255,255,255,0.4)" }}>
                  No entries
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {loading && <p style={muted}>Loading…</p>}
      {next && !loading && (
        <button onClick={() => load(next)} style={{ ...ghostButton, marginTop: "16px" }}>
          Load older
        </button>
      )}
    </main>
  );
}
