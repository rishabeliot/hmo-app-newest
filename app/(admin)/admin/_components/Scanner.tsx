"use client";

/**
 * Door scanner (HMO admin, partner, bouncer).
 *
 * Flow: scan → server lookup (signature, expiry, event, status, counts) → quantity
 * picker → admit N → remaining shown. Scanning never admits by itself, and the client
 * never trusts the QR payload: it sends the raw token to the server.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { adminFetch, ApiError, errorMessage } from "./api";
import { errorText, ghostButton, input, muted, primaryButton } from "./ui";

type Lookup = {
  ticket_id: string;
  attendee_name: string | null;
  pass_name?: string | null;
  method: "qr" | "manual";
  quantity: number;
  admitted_count: number;
  remaining: number;
};

type EntryStats = { confirmed_tickets: number; total_entries: number; admitted_entries: number; remaining_entries: number };

type Banner = { kind: "success" | "error"; title: string; detail?: string } | null;

const ERROR_TEXT: Record<string, string> = {
  qr_invalid: "Invalid QR code",
  qr_expired: "QR code expired",
  qr_superseded: "Old QR code — ask for the latest ticket",
  ticket_not_found: "Ticket not found",
  wrong_event: "Ticket is for a different event",
  not_confirmed: "Ticket not paid / confirmed",
  fully_admitted: "Already fully admitted",
  exceeds_remaining: "Too many — fewer people remain on this ticket",
  forbidden: "You can't scan for this event",
  no_staff_access: "Your access has been revoked",
};

function deviceId(): string {
  const KEY = "hmo_scanner_device";
  let id = localStorage.getItem(KEY);
  if (!id) {
    id = crypto.randomUUID();
    localStorage.setItem(KEY, id);
  }
  return id;
}

/** Turns a getUserMedia / html5-qrcode start error into a specific, actionable message. */
function cameraErrorMessage(err: unknown): string {
  const text = String((err as { name?: string; message?: string })?.name ?? "") + " " + String((err as { message?: string })?.message ?? err ?? "");
  const tail = " Or enter the ticket ID below.";
  if (typeof window !== "undefined" && !window.isSecureContext) {
    return `Camera needs a secure address. Open this page on https:// or http://localhost (not a network IP like ${window.location.host}).${tail}`;
  }
  if (/NotAllowed|Permission|denied/i.test(text)) return `Camera access is blocked. Allow the camera for this site in the browser's address bar, then reload.${tail}`;
  if (/NotFound|Requested device not found|no camera/i.test(text)) return `No camera found on this device.${tail}`;
  if (/NotReadable|Could not start|in use|TrackStart/i.test(text)) return `The camera is busy — close other tabs or apps using it (another scanner tab, Zoom, FaceTime), then reload.${tail}`;
  if (/Overconstrained/i.test(text)) return `This camera doesn't support scanning settings. Try another browser or device.${tail}`;
  return `Camera unavailable (${text.trim().slice(0, 80) || "unknown error"}). Reload to try again.${tail}`;
}

export function Scanner({ eventId, showAttendeeList }: { eventId: string; showAttendeeList: boolean }) {
  const [lookup, setLookup] = useState<Lookup | null>(null);
  const [selected, setSelected] = useState<number | null>(null);
  const [banner, setBanner] = useState<Banner>(null);
  const [busy, setBusy] = useState(false);
  const [manualId, setManualId] = useState("");
  const [cameraError, setCameraError] = useState("");
  const [stats, setStats] = useState<EntryStats | null>(null);
  const [listOpen, setListOpen] = useState(false);

  const mountedRef = useRef(true);
  /** True while a scan is being looked up, confirmed or shown: further decodes are ignored. */
  const lockedRef = useRef(false);
  /** Ignore the same QR for a moment after finishing with it (the camera keeps seeing it). */
  const lastScanRef = useRef<{ text: string; at: number }>({ text: "", at: 0 });
  const bannerTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const refreshStats = useCallback(async () => {
    try {
      const data = await adminFetch<{ stats: EntryStats }>(`/api/admin/events/${eventId}/entry-stats`);
      if (mountedRef.current) setStats(data.stats);
    } catch {
      /* counter is best-effort */
    }
  }, [eventId]);

  useEffect(() => {
    refreshStats();
    const t = setInterval(refreshStats, 30_000);
    return () => clearInterval(t);
  }, [refreshStats]);

  const release = useCallback((delayMs: number) => {
    if (bannerTimer.current) clearTimeout(bannerTimer.current);
    bannerTimer.current = setTimeout(() => {
      if (!mountedRef.current) return;
      setBanner(null);
      lockedRef.current = false;
    }, delayMs);
  }, []);

  const showError = useCallback(
    (e: unknown, extra?: Record<string, unknown>) => {
      const code = e instanceof ApiError ? e.code : undefined;
      const data = (e instanceof ApiError ? e.data : extra) ?? {};
      let detail: string | undefined;
      if (code === "fully_admitted" && typeof data.quantity === "number") {
        detail = `${data.admitted_count} of ${data.quantity} already entered${data.attendee_name ? ` · ${data.attendee_name}` : ""}`;
      }
      if (code === "exceeds_remaining" && typeof data.remaining === "number") detail = `${data.remaining} remaining`;
      setBanner({ kind: "error", title: (code && ERROR_TEXT[code]) || errorMessage(e), detail });
      release(3500);
    },
    [release]
  );

  /** Admits `quantity` people of a looked-up booking and shows the result banner. */
  const admit = useCallback(
    async (l: Lookup, quantity: number) => {
      setBusy(true);
      try {
        const r = await adminFetch<{ admitted_now: number; remaining: number; quantity: number; admitted_count: number }>(
          `/api/admin/events/${eventId}/scan/admit`,
          { method: "POST", json: { ticket_id: l.ticket_id, quantity, method: l.method, device_id: deviceId() } }
        );
        if (!mountedRef.current) return;
        setLookup(null);
        setSelected(null);
        setBanner({
          kind: "success",
          title: r.quantity === 1 ? `Admitted · ${l.attendee_name ?? "Guest"}` : `Admitted ${r.admitted_now}`,
          detail:
            r.remaining > 0
              ? `${r.remaining} of ${r.quantity} still to enter on this ticket`
              : r.quantity === 1
                ? [l.pass_name, "1 of 1 entered"].filter(Boolean).join(" · ")
                : `All ${r.quantity} entered`,
        });
        lastScanRef.current.at = Date.now();
        release(2500);
        refreshStats();
      } catch (e) {
        if (!mountedRef.current) return;
        setLookup(null);
        setSelected(null);
        showError(e);
        refreshStats();
      } finally {
        if (mountedRef.current) setBusy(false);
      }
    },
    [eventId, release, refreshStats, showError]
  );

  const doLookup = useCallback(
    async (body: { qr_token: string } | { ticket_id: string }) => {
      lockedRef.current = true;
      setBusy(true);
      setBanner(null);
      try {
        const data = await adminFetch<Lookup>(`/api/admin/events/${eventId}/scan/lookup`, { method: "POST", json: body });
        if (!mountedRef.current) return;
        if (data.remaining === 1) {
          // One person left (a single ticket, or the last of a group): admit straight away.
          await admit(data, 1);
          return;
        }
        // Several people on this booking (group pass or several tickets): choose how many.
        setLookup(data);
        setSelected(null);
      } catch (e) {
        if (mountedRef.current) showError(e);
      } finally {
        if (mountedRef.current) setBusy(false);
      }
    },
    [eventId, showError, admit]
  );

  // Latest lookup handler, so the camera doesn't restart when it changes identity.
  const doLookupRef = useRef(doLookup);
  useEffect(() => {
    doLookupRef.current = doLookup;
  }, [doLookup]);

  // Camera. Exactly one html5-qrcode instance per mount: each run has its own `cancelled`
  // flag (React dev mounts → unmounts → remounts), a start that finishes after cleanup is
  // stopped at once, and cleanup always stops and clears the video element.
  useEffect(() => {
    mountedRef.current = true;
    let cancelled = false;
    let qr: { start: (...a: never[]) => Promise<unknown>; stop: () => Promise<void>; clear: () => void } | null = null;
    let started: Promise<unknown> | null = null;

    import("html5-qrcode").then(({ Html5Qrcode }) => {
      if (cancelled) return;
      const instance = new Html5Qrcode("qr-scanner-region");
      qr = instance as unknown as typeof qr;
      started = instance
        .start(
          { facingMode: "environment" },
          { fps: 10, qrbox: 250 },
          (text: string) => {
            if (lockedRef.current) return;
            const now = Date.now();
            if (text === lastScanRef.current.text && now - lastScanRef.current.at < 4000) return;
            lastScanRef.current = { text, at: now };
            doLookupRef.current({ qr_token: text });
          },
          undefined
        )
        .then(() => {
          // Unmounted while the camera was starting: shut it down now.
          if (cancelled) return instance.stop().then(() => instance.clear()).catch(() => {});
        })
        .catch((err: unknown) => {
          if (!cancelled) setCameraError(cameraErrorMessage(err));
        });
    });

    return () => {
      cancelled = true;
      mountedRef.current = false;
      if (bannerTimer.current) clearTimeout(bannerTimer.current);
      const instance = qr;
      if (instance && started) {
        // Wait for any in-flight start, then stop the stream and remove the <video>.
        started.then(() => instance.stop()).then(() => instance.clear()).catch(() => {});
      }
    };
  }, []);

  function cancelLookup() {
    setLookup(null);
    setSelected(null);
    lastScanRef.current.at = Date.now();
    lockedRef.current = false;
  }

  function confirmAdmit() {
    if (lookup && selected) admit(lookup, selected);
  }


  function submitManual() {
    const id = manualId.trim();
    if (!id || lockedRef.current) return;
    setManualId("");
    doLookup({ ticket_id: id });
  }

  return (
    <div>
      {/* Entry counter + attendee list button */}
      <div style={{ display: "flex", alignItems: "center", gap: "12px", marginBottom: "16px" }}>
        <div className="glass" style={{ flex: 1, borderRadius: "12px", padding: "12px 16px" }}>
          <p style={{ ...muted, fontSize: "12px", margin: "0 0 2px" }}>Entered</p>
          <p style={{ margin: 0, color: "#fff", fontFamily: "var(--font-jersey)", fontSize: "28px", lineHeight: 1 }}>
            {stats ? `${stats.admitted_entries} / ${stats.total_entries}` : "—"}
          </p>
        </div>
        {showAttendeeList && (
          <button
            onClick={() => setListOpen(true)}
            aria-label="Attendee list"
            title="Attendee list"
            style={{ ...ghostButton, width: "56px", height: "56px", padding: 0, fontSize: "22px", borderRadius: "12px" }}
          >
            ☰
          </button>
        )}
      </div>

      {cameraError && (
        <div role="alert" style={{ ...errorText, fontSize: "14px", marginBottom: "16px", padding: "12px", background: "rgba(248,113,113,0.1)", borderRadius: "8px" }}>
          {cameraError}
        </div>
      )}

      {banner && (
        <div
          role="status"
          aria-live="assertive"
          style={{
            marginBottom: "12px",
            padding: "14px 16px",
            borderRadius: "12px",
            textAlign: "center",
            fontFamily: "var(--font-dm-sans)",
            background: banner.kind === "success" ? "rgba(34,197,94,0.15)" : "rgba(248,113,113,0.15)",
            border: `1px solid ${banner.kind === "success" ? "rgba(34,197,94,0.4)" : "rgba(248,113,113,0.4)"}`,
          }}
        >
          <div style={{ color: banner.kind === "success" ? "#4ade80" : "#f87171", fontSize: "18px", fontWeight: 700 }}>
            {banner.kind === "success" ? "✓ " : "✕ "}
            {banner.title}
          </div>
          {banner.detail && <div style={{ color: "rgba(255,255,255,0.75)", fontSize: "14px", marginTop: "4px" }}>{banner.detail}</div>}
        </div>
      )}

      {busy && !lookup && <p style={{ ...muted, textAlign: "center" }}>Checking…</p>}

      <div id="qr-scanner-region" style={{ width: "100%", borderRadius: "12px", overflow: "hidden" }} />

      <div style={{ marginTop: "24px" }}>
        <p style={{ ...muted, fontSize: "12px", marginBottom: "8px" }}>QR won&apos;t scan? Enter the booking reference from their ticket</p>
        <div style={{ display: "flex", gap: "8px" }}>
          <input
            type="text"
            value={manualId}
            onChange={(e) => setManualId(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && submitManual()}
            placeholder="e.g. HMO-37BF3C29"
            autoCapitalize="characters"
            autoCorrect="off"
            spellCheck={false}
            style={{ ...input, flex: 1, width: "auto" }}
          />
          <button onClick={submitManual} style={{ ...ghostButton, flexShrink: 0 }}>
            Check
          </button>
        </div>
      </div>

      {lookup && (
        <QuantityPicker
          lookup={lookup}
          selected={selected}
          onSelect={setSelected}
          onConfirm={confirmAdmit}
          onCancel={cancelLookup}
          busy={busy}
        />
      )}

      {listOpen && <AttendeeSheet eventId={eventId} onClose={() => setListOpen(false)} />}
    </div>
  );
}

function QuantityPicker(props: {
  lookup: Lookup;
  selected: number | null;
  onSelect: (n: number) => void;
  onConfirm: () => void;
  onCancel: () => void;
  busy: boolean;
}) {
  const { lookup, selected, onSelect, onConfirm, onCancel, busy } = props;
  const options = Array.from({ length: lookup.remaining }, (_, i) => i + 1);
  return (
    <div role="dialog" aria-modal="true" aria-label="Admit attendees" style={overlay}>
      <div className="glass" style={{ ...sheet, maxWidth: "360px" }}>
        <p style={{ ...muted, margin: "0 0 4px" }}>Ticket for</p>
        <h2 style={{ fontFamily: "var(--font-jersey)", fontSize: "26px", color: "#fff", margin: "0 0 8px" }}>
          {lookup.attendee_name ?? "Guest"}
        </h2>
        {lookup.pass_name && <p style={{ ...muted, fontSize: "13px", margin: "0 0 4px" }}>{lookup.pass_name}</p>}
        <p style={{ color: "rgba(255,255,255,0.8)", fontFamily: "var(--font-dm-sans)", fontSize: "15px", margin: "0 0 16px" }}>
          {lookup.quantity === 1
            ? "Single entry"
            : `Group of ${lookup.quantity} · ${lookup.admitted_count} entered · ${lookup.remaining} remaining`}
        </p>
        {lookup.remaining > 1 && (
          <p style={{ ...muted, fontSize: "13px", margin: "0 0 8px" }}>How many people are entering now?</p>
        )}
        <div style={{ display: "flex", flexWrap: "wrap", gap: "8px", marginBottom: "20px" }}>
          {options.map((n) => (
            <button
              key={n}
              onClick={() => onSelect(n)}
              aria-pressed={selected === n}
              style={{
                minWidth: "56px",
                minHeight: "56px",
                borderRadius: "12px",
                fontSize: "20px",
                fontFamily: "var(--font-dm-sans)",
                fontWeight: 700,
                cursor: "pointer",
                border: selected === n ? "2px solid #fff" : "1px solid rgba(255,255,255,0.2)",
                background: selected === n ? "#fff" : "rgba(255,255,255,0.06)",
                color: selected === n ? "#000" : "#fff",
              }}
            >
              {n}
            </button>
          ))}
        </div>
        <div style={{ display: "flex", gap: "8px" }}>
          <button
            onClick={onConfirm}
            disabled={!selected || busy}
            style={{ ...primaryButton, flex: 1, minHeight: "52px", opacity: !selected || busy ? 0.5 : 1 }}
          >
            {busy ? "Admitting…" : selected ? `Admit ${selected}` : "Choose how many"}
          </button>
          <button onClick={onCancel} disabled={busy} style={{ ...ghostButton, minHeight: "52px" }}>
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}

/** Small utility for door staff: names and quantities only. */
function AttendeeSheet({ eventId, onClose }: { eventId: string; onClose: () => void }) {
  const [rows, setRows] = useState<{ name: string; quantity: number; admitted_count: number }[] | null>(null);
  const [error, setError] = useState("");
  const [q, setQ] = useState("");

  useEffect(() => {
    adminFetch<{ attendees: { name: string; quantity: number; admitted_count: number }[] }>(
      `/api/admin/events/${eventId}/scan/attendees`
    )
      .then((d) => setRows(d.attendees))
      .catch((e) => setError(errorMessage(e)));
  }, [eventId]);

  const shown = (rows ?? []).filter((r) => !q || r.name.toLowerCase().includes(q.toLowerCase()));

  return (
    <div role="dialog" aria-modal="true" aria-label="Attendee list" style={overlay} onClick={onClose}>
      <div className="glass" style={{ ...sheet, maxWidth: "420px", maxHeight: "80dvh", display: "flex", flexDirection: "column" }} onClick={(e) => e.stopPropagation()}>
        <div style={{ display: "flex", alignItems: "center", marginBottom: "12px" }}>
          <h2 style={{ fontFamily: "var(--font-jersey)", fontSize: "22px", color: "#fff", margin: 0, flex: 1 }}>Attendees</h2>
          <button onClick={onClose} aria-label="Close" style={{ ...ghostButton, width: "44px", padding: 0 }}>
            ✕
          </button>
        </div>
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name" style={{ ...input, marginBottom: "12px" }} />
        {error && <p style={errorText}>{error}</p>}
        {!rows && !error && <p style={muted}>Loading…</p>}
        <ul style={{ listStyle: "none", margin: 0, padding: 0, overflowY: "auto" }}>
          {shown.map((r, i) => (
            <li
              key={`${r.name}-${i}`}
              style={{
                display: "flex",
                justifyContent: "space-between",
                padding: "10px 4px",
                borderBottom: "1px solid rgba(255,255,255,0.06)",
                fontFamily: "var(--font-dm-sans)",
                fontSize: "14px",
                color: "#fff",
              }}
            >
              <span>{r.name}</span>
              <span style={{ color: r.admitted_count >= r.quantity ? "#4ade80" : "rgba(255,255,255,0.6)" }}>
                {r.admitted_count}/{r.quantity}
              </span>
            </li>
          ))}
          {rows && shown.length === 0 && <li style={{ ...muted, padding: "10px 4px" }}>No matches</li>}
        </ul>
      </div>
    </div>
  );
}

const overlay: React.CSSProperties = {
  position: "fixed",
  inset: 0,
  background: "rgba(0,0,0,0.85)",
  zIndex: 60,
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  padding: "16px",
};

const sheet: React.CSSProperties = { width: "100%", borderRadius: "16px", padding: "20px" };
