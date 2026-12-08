"use client";

/**
 * Event staff: list, invite, revoke. HMO admins manage partners and bouncers; partners
 * manage bouncers only. The API enforces this; the UI only hides what can't be used.
 */
import { useCallback, useEffect, useState } from "react";
import { adminFetch, errorMessage } from "./api";
import { badge, card, errorText, formatDate, formatDateTime, ghostButton, input, muted, primaryButton, table, td, th } from "./ui";

type StaffRow = {
  id: string;
  email: string;
  name: string | null;
  role: "partner" | "bouncer";
  createdAt: string;
  effectiveExpiresAt: string | null;
  active: boolean;
  invitedByEmail: string | null;
};

type Invitation = {
  id: string;
  identifier: string;
  role: "partner" | "bouncer";
  createdAt: string;
  inviteExpiresAt: string;
  accessExpiresAt: string | null;
  invitedByEmail: string | null;
};

const ROLE_LABEL = { partner: "Partner", bouncer: "Bouncer" };

export function StaffPanel({ eventId, perms, notify }: { eventId: string; perms: Set<string>; notify: (m: string) => void }) {
  const canInvite = { partner: perms.has("staff.invite_partner"), bouncer: perms.has("staff.invite_bouncer") };
  const canRevoke = (role: "partner" | "bouncer") => perms.has("staff.revoke") && canInvite[role];
  const roles = (Object.keys(canInvite) as ("partner" | "bouncer")[]).filter((r) => canInvite[r]);

  const [data, setData] = useState<{ staff: StaffRow[]; invitations: Invitation[] } | null>(null);
  const [error, setError] = useState("");
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<"partner" | "bouncer">(roles.includes("bouncer") ? "bouncer" : "partner");
  const [expires, setExpires] = useState("");
  const [formError, setFormError] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    adminFetch<{ staff: StaffRow[]; invitations: Invitation[] }>(`/api/admin/events/${eventId}/staff`)
      .then(setData)
      .catch((e) => setError(errorMessage(e)));
  }, [eventId]);

  useEffect(load, [load]);

  async function invite() {
    setFormError("");
    if (!email.trim()) return setFormError("Email is required");
    setBusy(true);
    try {
      const r = await adminFetch<{ email_sent: boolean }>(`/api/admin/events/${eventId}/staff/invitations`, {
        method: "POST",
        json: { email: email.trim(), role, access_expires_at: expires ? new Date(expires).toISOString() : undefined },
      });
      setEmail("");
      setExpires("");
      notify(r.email_sent ? "Invitation sent" : "Invitation created — the email could not be sent; ask them to log in at /admin/login");
      load();
    } catch (e) {
      setFormError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  async function revoke(path: string, what: string) {
    if (!confirm(`${what}? They lose access immediately.`)) return;
    try {
      await adminFetch(`/api/admin/events/${eventId}/staff/${path}`, { method: "DELETE" });
      notify("Access revoked");
      load();
    } catch (e) {
      notify(errorMessage(e));
    }
  }

  if (error) return <p style={errorText}>{error}</p>;
  if (!data) return <p style={muted}>Loading...</p>;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "20px" }}>
      {roles.length > 0 && (
        <div style={card}>
          <p style={{ color: "#fff", fontFamily: "var(--font-dm-sans)", fontWeight: 700, margin: "0 0 4px" }}>Give someone access</p>
          <p style={{ ...muted, fontSize: "12px", margin: "0 0 12px" }}>
            They log in at /admin/login with this email and confirm a one-time code. Bouncer access ends automatically after the event.
          </p>
          <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
            <input type="email" placeholder="Email address" value={email} onChange={(e) => setEmail(e.target.value)} style={input} />
            <select value={role} onChange={(e) => setRole(e.target.value as "partner" | "bouncer")} style={{ ...input, cursor: "pointer" }}>
              {roles.map((r) => (
                <option key={r} value={r} style={{ background: "#111" }}>
                  {ROLE_LABEL[r]}
                  {r === "partner" ? " — read-only dashboard, attendees, scanner" : " — door scanner only"}
                </option>
              ))}
            </select>
            <label style={{ ...muted, fontSize: "12px" }}>
              Access expires (optional)
              <input type="datetime-local" value={expires} onChange={(e) => setExpires(e.target.value)} style={{ ...input, marginTop: "6px" }} />
            </label>
            <p style={{ ...muted, fontSize: "12px", margin: 0 }}>Phone invitations aren&apos;t available yet — invite by email.</p>
            {formError && <p style={errorText}>{formError}</p>}
            <button onClick={invite} disabled={busy} style={{ ...primaryButton, opacity: busy ? 0.6 : 1 }}>
              {busy ? "Sending..." : "Send invitation"}
            </button>
          </div>
        </div>
      )}

      <div style={{ overflowX: "auto" }}>
        <table style={table}>
          <thead>
            <tr>
              {["Person", "Role", "Access", ""].map((h) => (
                <th key={h} style={th}>
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {data.staff.length === 0 && data.invitations.length === 0 && (
              <tr>
                <td colSpan={4} style={{ ...td, textAlign: "center", color: "rgba(255,255,255,0.4)" }}>
                  No one has been given access yet
                </td>
              </tr>
            )}
            {data.staff.map((s) => (
              <tr key={s.id} style={{ borderBottom: "1px solid rgba(255,255,255,0.05)" }}>
                <td style={{ ...td, color: "#fff" }}>
                  <div>{s.name ?? s.email}</div>
                  {s.name && <div style={{ color: "rgba(255,255,255,0.45)", fontSize: "11px" }}>{s.email}</div>}
                </td>
                <td style={td}>{ROLE_LABEL[s.role]}</td>
                <td style={td}>
                  <span style={badge(s.active)}>{s.active ? "Active" : "Expired"}</span>
                  <div style={{ color: "rgba(255,255,255,0.45)", fontSize: "11px", marginTop: "4px" }}>
                    {s.effectiveExpiresAt ? `until ${formatDateTime(s.effectiveExpiresAt)}` : "no expiry"}
                  </div>
                </td>
                <td style={td}>
                  {canRevoke(s.role) && (
                    <button onClick={() => revoke(s.id, `Revoke ${s.email}`)} style={{ ...ghostButton, minHeight: "36px", fontSize: "12px", color: "#f87171" }}>
                      Revoke
                    </button>
                  )}
                </td>
              </tr>
            ))}
            {data.invitations.map((inv) => (
              <tr key={inv.id} style={{ borderBottom: "1px solid rgba(255,255,255,0.05)" }}>
                <td style={{ ...td, color: "#fff" }}>{inv.identifier}</td>
                <td style={td}>{ROLE_LABEL[inv.role]}</td>
                <td style={td}>
                  <span style={badge(false)}>Invited</span>
                  <div style={{ color: "rgba(255,255,255,0.45)", fontSize: "11px", marginTop: "4px" }}>
                    invite expires {formatDate(inv.inviteExpiresAt)}
                  </div>
                </td>
                <td style={td}>
                  {canRevoke(inv.role) && (
                    <button onClick={() => revoke(`invitations/${inv.id}`, `Cancel invitation for ${inv.identifier}`)} style={{ ...ghostButton, minHeight: "36px", fontSize: "12px" }}>
                      Cancel
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
