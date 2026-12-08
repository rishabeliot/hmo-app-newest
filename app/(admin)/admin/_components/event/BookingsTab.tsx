"use client";

/**
 * Bookings (orders). HMO admin: full detail, manual/complimentary bookings, force-confirm
 * for stuck pending tickets. Partner: names and pass quantities only (the API decides).
 */
import { Fragment, useCallback, useEffect, useState } from "react";
import { formatRupees } from "@/lib/fees";
import { adminDownload, adminFetch, errorMessage } from "../api";
import { Col, Field, fieldInput, Row, Section, Select } from "../form";
import { badge, errorText, formatDateTime, ghostButton, input, muted, primaryButton, table, td, th } from "../ui";

type Line = { optionName: string; passes: number; people: number; admitted: number; amountPaise?: number };
/** One order (everything bought together); people = ticket rows. Detail fields: HMO admin only. */
type Booking = {
  id: string;
  name: string;
  lines: Line[];
  people: number;
  admitted: number;
  /** The booking's primary ticket (carries the QR). */
  ticketId?: string;
  email?: string;
  phone?: string | null;
  status?: string;
  source?: string;
  paymentMode?: string;
  totalPaise?: number;
  createdAt?: string;
};
/** A ticket the admin can book manually: package × type at the current stage's price. */
type TicketChoice = { value: string; packageId: string | null; typeId: string | null; label: string };

export function BookingsTab(props: { eventId: string; canExport: boolean; canManualBook: boolean; canForceConfirm: boolean; canShowQr: boolean; notify: (m: string) => void; onChanged: () => void }) {
  const { eventId, canExport, canManualBook, canForceConfirm, canShowQr, notify, onChanged } = props;
  const [data, setData] = useState<{ level: "full" | "limited"; bookings: Booking[] } | null>(null);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [showAll, setShowAll] = useState(false);
  const [adding, setAdding] = useState(false);
  const [confirming, setConfirming] = useState<{ ticketId: string; reason: string; error: string } | null>(null);

  const load = useCallback(async () => {
    try {
      const qs = new URLSearchParams();
      if (search.trim()) qs.set("search", search.trim());
      if (showAll) qs.set("status", "all");
      setData(await adminFetch(`/api/admin/events/${eventId}/bookings?${qs}`));
      setError("");
    } catch (e) {
      setError(errorMessage(e));
    }
  }, [eventId, search, showAll]);
  useEffect(() => {
    const t = setTimeout(load, 250);
    return () => clearTimeout(t);
  }, [load]);

  /** Opens the ticket's QR image in a new tab (fetched, so it also works in demo mode). */
  async function openQr(ticketId: string) {
    const win = window.open("", "_blank");
    try {
      const res = await fetch(`/api/admin/tickets/${ticketId}/qr`);
      if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error ?? "Could not load the QR");
      const url = URL.createObjectURL(await res.blob());
      if (win) win.location.href = url;
      else window.location.href = url;
    } catch (e) {
      win?.close();
      notify(errorMessage(e));
    }
  }

  async function exportCsv() {
    try {
      await adminDownload(`/api/admin/events/${eventId}/bookings/export`, "bookings.csv");
    } catch (e) {
      notify(errorMessage(e));
    }
  }

  async function forceConfirm() {
    if (!confirming) return;
    if (confirming.reason.trim().length < 3) return setConfirming({ ...confirming, error: "Give a reason (at least 3 characters)" });
    try {
      await adminFetch(`/api/admin/tickets/${confirming.ticketId}/force-confirm`, { method: "POST", json: { reason: confirming.reason.trim() } });
      setConfirming(null);
      notify("Booking confirmed — confirmation email sent");
      load();
      onChanged();
    } catch (e) {
      setConfirming({ ...confirming, error: errorMessage(e) });
    }
  }

  const full = data?.level === "full";
  return (
    <div>
      <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", marginBottom: "16px" }}>
        <input placeholder={full ? "Search name or email…" : "Search name…"} value={search} onChange={(e) => setSearch(e.target.value)} style={{ ...input, flex: "1 1 220px", width: "auto" }} />
        {canExport && (
          <button type="button" onClick={exportCsv} style={ghostButton}>
            Export CSV
          </button>
        )}
        {canManualBook && (
          <button type="button" onClick={() => setAdding((v) => !v)} style={primaryButton}>
            {adding ? "Close" : "+ Manual booking"}
          </button>
        )}
      </div>
      {full && (
        <label style={{ ...muted, fontSize: "13px", display: "flex", gap: "8px", alignItems: "center", marginBottom: "12px", minHeight: "32px" }}>
          <input type="checkbox" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} />
          Include cancelled bookings
        </label>
      )}
      {adding && <ManualBooking eventId={eventId} onDone={() => { setAdding(false); load(); onChanged(); }} notify={notify} />}

      {error && <p style={errorText}>{error}</p>}
      {!data && !error && <p style={muted}>Loading…</p>}
      {data && (
        <div style={{ overflowX: "auto" }}>
          <table style={table}>
            <thead>
              <tr>
                <th style={th}>Name</th>
                <th style={th}>Tickets</th>
                <th style={th}>Entry</th>
                {full && <th style={th}>Paid</th>}
                {full && <th style={th}>Status</th>}
              </tr>
            </thead>
            <tbody>
              {data.bookings.length === 0 && (
                <tr>
                  <td colSpan={5} style={{ ...td, textAlign: "center", color: "rgba(255,255,255,0.4)" }}>
                    No bookings
                  </td>
                </tr>
              )}
              {data.bookings.map((b) => (
                <Fragment key={b.id}>
                  <tr style={{ borderBottom: "1px solid rgba(255,255,255,0.05)" }}>
                    <td style={{ ...td, color: "#fff" }}>
                      {b.name}
                      {full && <div style={{ color: "rgba(255,255,255,0.45)", fontSize: "11px" }}>{b.email}{b.phone ? ` · ${b.phone}` : ""}</div>}
                      {full && b.ticketId && (
                        <div style={{ color: "rgba(255,255,255,0.45)", fontSize: "11px", fontFamily: "monospace" }}>Ref HMO-{b.ticketId.slice(0, 8).toUpperCase()}</div>
                      )}
                      {full && b.createdAt && <div style={{ color: "rgba(255,255,255,0.35)", fontSize: "11px" }}>{formatDateTime(b.createdAt)}</div>}
                    </td>
                    <td style={td}>
                      {b.lines.map((l, i) => (
                        <div key={i}>
                          {l.passes} × {l.optionName}
                          {l.people !== l.passes ? ` (${l.people} people)` : ""}
                        </div>
                      ))}
                    </td>
                    <td style={td}>
                      {full && canShowQr && b.ticketId && b.status === "confirmed" && (
                        <span style={{ display: "inline-flex", gap: "4px", marginRight: "8px" }}>
                          <button type="button" onClick={() => openQr(b.ticketId!)} style={{ ...ghostButton, minHeight: "32px", fontSize: "11px" }}>
                            QR
                          </button>
                          <button
                            type="button"
                            onClick={() => navigator.clipboard.writeText(b.ticketId!).then(() => notify("Ticket ID copied"), () => notify(b.ticketId!))}
                            style={{ ...ghostButton, minHeight: "32px", fontSize: "11px" }}
                          >
                            Copy ID
                          </button>
                        </span>
                      )}
                      {full && canForceConfirm && b.ticketId && b.status === "pending" && (
                        <button type="button" onClick={() => setConfirming({ ticketId: b.ticketId!, reason: "", error: "" })} style={{ ...ghostButton, minHeight: "32px", fontSize: "11px", marginRight: "8px" }}>
                          Force confirm
                        </button>
                      )}
                      <span style={badge(b.admitted > 0 && b.admitted >= b.people)}>
                        {b.admitted}/{b.people}
                      </span>
                    </td>
                    {full && (
                      <td style={td}>
                        {formatRupees(b.totalPaise ?? 0)}
                        <div style={{ color: "rgba(255,255,255,0.45)", fontSize: "11px" }}>{b.paymentMode}</div>
                      </td>
                    )}
                    {full && (
                      <td style={td}>
                        <span style={badge(b.status === "confirmed")}>{b.status}</span>
                      </td>
                    )}
                  </tr>
                  {confirming && b.ticketId === confirming.ticketId && (
                    <tr>
                      <td colSpan={5} style={{ padding: "0 12px 12px" }}>
                        <div style={{ display: "flex", flexDirection: "column", gap: "8px", border: "1px solid rgba(255,255,255,0.1)", borderRadius: "10px", padding: "12px" }}>
                          <p style={{ ...muted, fontSize: "12px", margin: 0 }}>Confirms this whole pending booking, issues its QR and emails the buyer. Recorded in the audit log with your reason.</p>
                          <input placeholder="Reason (required)" value={confirming.reason} onChange={(e) => setConfirming({ ...confirming, reason: e.target.value, error: "" })} style={input} />
                          {confirming.error && <p style={errorText}>{confirming.error}</p>}
                          <div style={{ display: "flex", gap: "8px" }}>
                            <button type="button" onClick={forceConfirm} style={primaryButton}>
                              Confirm ticket
                            </button>
                            <button type="button" onClick={() => setConfirming(null)} style={ghostButton}>
                              Cancel
                            </button>
                          </div>
                        </div>
                      </td>
                    </tr>
                  )}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function ManualBooking({ eventId, onDone, notify }: { eventId: string; onDone: () => void; notify: (m: string) => void }) {
  const [choices, setChoices] = useState<TicketChoice[]>([]);
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [mode, setMode] = useState<"cash" | "upi" | "complimentary">("cash");
  const [lines, setLines] = useState<{ value: string; passes: string }[]>([{ value: "", passes: "1" }]);
  const [sendEmail, setSendEmail] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    type Setup = {
      stages: { id: string; name: string; startsAt: string; endsAt: string }[];
      packages: { id: string; name: string; attendeeCount: number }[];
      types: { id: string; name: string }[];
      prices: { stageId: string | null; packageId: string | null; typeId: string | null; price: number }[];
    };
    adminFetch<Setup>(`/api/admin/events/${eventId}/ticketing`)
      .then((d) => {
        // Price list of the stage on sale now (or prices with no stage).
        const now = Date.now();
        const current = d.stages.find((st) => +new Date(st.startsAt) <= now && +new Date(st.endsAt) > now);
        const rows = d.prices.filter((p) => p.stageId === (current?.id ?? null));
        const pkg = new Map(d.packages.map((p) => [p.id, p]));
        const typ = new Map(d.types.map((t) => [t.id, t]));
        setChoices(
          rows.map((p) => {
            const pk = p.packageId ? pkg.get(p.packageId) : undefined;
            const name = [pk?.name ?? "General admission", p.typeId ? typ.get(p.typeId)?.name : null].filter(Boolean).join(" · ");
            const people = pk?.attendeeCount ?? 1;
            return {
              value: `${p.packageId ?? ""}|${p.typeId ?? ""}`,
              packageId: p.packageId,
              typeId: p.typeId,
              label: `${name} — ${formatRupees(p.price)}${people > 1 ? ` (${people} people)` : ""}`,
            };
          })
        );
        if (rows.length === 0) setError(current ? "No prices set for the current stage" : "No stage is on sale right now — set up tickets first");
      })
      .catch((e) => setError(errorMessage(e)));
  }, [eventId]);

  async function submit() {
    setError("");
    if (!email.trim()) return setError("Email is required");
    const byValue = new Map(choices.map((c) => [c.value, c]));
    const items = lines.map((l) => ({ choice: byValue.get(l.value), passes: Number(l.passes) }));
    if (items.some((i) => !i.choice || !Number.isInteger(i.passes) || i.passes < 1)) return setError("Choose a ticket and number of passes on every line");
    setBusy(true);
    try {
      await adminFetch(`/api/admin/events/${eventId}/bookings`, {
        method: "POST",
        json: {
          email: email.trim(),
          name: name.trim() || undefined,
          payment_mode: mode,
          items: items.map((i) => ({ package_id: i.choice!.packageId, type_id: i.choice!.typeId, passes: i.passes })),
          send_email: sendEmail,
        },
      });
      notify(sendEmail ? "Booking created — ticket emailed" : "Booking created");
      onDone();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Section title="Manual booking" hint="Priced at the current stage's prices (complimentary = free). The booking is confirmed straight away with its QR.">
      <Row>
        <Col>
          <Field label="Email *" hint="An account is created if they don't have one.">
            <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} style={fieldInput} />
          </Field>
        </Col>
        <Col>
          <Field label="Name (for new accounts)">
            <input value={name} onChange={(e) => setName(e.target.value)} style={fieldInput} />
          </Field>
        </Col>
        <Col>
          <Field label="Payment">
            <Select value={mode} onChange={setMode} options={[{ value: "cash", label: "Cash" }, { value: "upi", label: "UPI" }, { value: "complimentary", label: "Complimentary (free)" }]} />
          </Field>
        </Col>
      </Row>
      {lines.map((l, i) => (
        <Row key={i}>
          <Col min={240}>
            <Field label={i === 0 ? "Ticket" : ""}>
              <select value={l.value} onChange={(e) => setLines(lines.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)))} style={{ ...fieldInput, cursor: "pointer" }}>
                <option value="" style={{ background: "#111" }}>
                  Choose…
                </option>
                {choices.map((c) => (
                  <option key={c.value} value={c.value} style={{ background: "#111" }}>
                    {c.label}
                  </option>
                ))}
              </select>
            </Field>
          </Col>
          <Col min={100}>
            <Field label={i === 0 ? "Passes" : ""}>
              <div style={{ display: "flex", gap: "6px" }}>
                <input inputMode="numeric" value={l.passes} onChange={(e) => setLines(lines.map((x, j) => (j === i ? { ...x, passes: e.target.value } : x)))} style={fieldInput} />
                {lines.length > 1 && (
                  <button type="button" aria-label="Remove line" onClick={() => setLines(lines.filter((_, j) => j !== i))} style={{ ...ghostButton, color: "#f87171" }}>
                    ✕
                  </button>
                )}
              </div>
            </Field>
          </Col>
        </Row>
      ))}
      <button type="button" onClick={() => setLines([...lines, { value: "", passes: "1" }])} style={{ ...ghostButton, marginBottom: "14px" }}>
        + Another ticket
      </button>
      <label style={{ ...muted, fontSize: "13px", display: "flex", gap: "8px", alignItems: "center", marginBottom: "12px", minHeight: "32px" }}>
        <input type="checkbox" checked={sendEmail} onChange={(e) => setSendEmail(e.target.checked)} />
        Email the ticket to them
      </label>
      {error && <p style={errorText}>{error}</p>}
      <button type="button" onClick={submit} disabled={busy} style={{ ...primaryButton, opacity: busy ? 0.6 : 1 }}>
        {busy ? "Booking…" : "Create booking"}
      </button>
    </Section>
  );
}
