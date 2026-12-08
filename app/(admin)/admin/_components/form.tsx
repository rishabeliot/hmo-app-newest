"use client";

/** Small form kit for the event configuration tabs (inline styles, mobile-first, 44px targets). */
import { useEffect, useId, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { errorText, ghostButton, muted, primaryButton } from "./ui";

export const fieldInput: CSSProperties = {
  width: "100%",
  minHeight: "44px",
  background: "rgba(255,255,255,0.06)",
  border: "1px solid rgba(255,255,255,0.15)",
  borderRadius: "10px",
  padding: "10px 12px",
  color: "#fff",
  fontFamily: "var(--font-dm-sans)",
  fontSize: "15px",
  outline: "none",
  boxSizing: "border-box",
};

export function Section({ title, hint, children, actions }: { title: string; hint?: string; children: ReactNode; actions?: ReactNode }) {
  return (
    <section
      style={{
        background: "rgba(255,255,255,0.04)",
        border: "1px solid rgba(255,255,255,0.08)",
        borderRadius: "16px",
        padding: "20px",
        marginBottom: "16px",
      }}
    >
      <div style={{ display: "flex", alignItems: "baseline", gap: "12px", marginBottom: hint ? "4px" : "14px" }}>
        <h2 style={{ fontFamily: "var(--font-dm-sans)", fontSize: "12px", fontWeight: 700, color: "rgba(255,255,255,0.45)", letterSpacing: "0.08em", textTransform: "uppercase", margin: 0, flex: 1 }}>
          {title}
        </h2>
        {actions}
      </div>
      {hint && <p style={{ ...muted, fontSize: "12px", margin: "0 0 14px" }}>{hint}</p>}
      {children}
    </section>
  );
}

export function Field({ label, hint, children, error }: { label: string; hint?: string; children: ReactNode; error?: string }) {
  return (
    <label style={{ display: "block", marginBottom: "14px" }}>
      <span style={{ display: "block", fontFamily: "var(--font-dm-sans)", fontSize: "13px", color: "rgba(255,255,255,0.65)", marginBottom: "6px" }}>{label}</span>
      {children}
      {hint && <span style={{ ...muted, display: "block", fontSize: "12px", marginTop: "4px" }}>{hint}</span>}
      {error && <span style={{ ...errorText, display: "block", marginTop: "4px" }}>{error}</span>}
    </label>
  );
}

export function Row({ children }: { children: ReactNode }) {
  return <div style={{ display: "flex", gap: "12px", flexWrap: "wrap" }}>{children}</div>;
}

export function Col({ children, min = 180 }: { children: ReactNode; min?: number }) {
  return <div style={{ flex: `1 1 ${min}px`, minWidth: 0 }}>{children}</div>;
}

export function Toggle({ value, onChange, disabled, label }: { value: boolean; onChange: (v: boolean) => void; disabled?: boolean; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={value}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!value)}
      style={{
        width: "52px",
        height: "32px",
        borderRadius: "16px",
        flexShrink: 0,
        background: value ? "rgba(74,222,128,0.3)" : "rgba(255,255,255,0.1)",
        border: `1px solid ${value ? "rgba(74,222,128,0.5)" : "rgba(255,255,255,0.2)"}`,
        cursor: disabled ? "not-allowed" : "pointer",
        position: "relative",
        opacity: disabled ? 0.5 : 1,
      }}
    >
      <span style={{ position: "absolute", top: "5px", left: value ? "25px" : "5px", width: "20px", height: "20px", borderRadius: "50%", background: value ? "#4ade80" : "rgba(255,255,255,0.6)", transition: "left 0.15s" }} />
    </button>
  );
}

export function ToggleRow({ label, hint, value, onChange }: { label: string; hint?: string; value: boolean; onChange: (v: boolean) => void }) {
  return (
    <div style={{ display: "flex", alignItems: "center", gap: "12px", marginBottom: "14px" }}>
      <div style={{ flex: 1 }}>
        <div style={{ fontFamily: "var(--font-dm-sans)", fontSize: "14px", color: "#fff" }}>{label}</div>
        {hint && <div style={{ ...muted, fontSize: "12px", marginTop: "2px" }}>{hint}</div>}
      </div>
      <Toggle value={value} onChange={onChange} label={label} />
    </div>
  );
}

export function Select<T extends string>({ value, onChange, options, ariaLabel }: { value: T; onChange: (v: T) => void; options: { value: T; label: string }[]; ariaLabel?: string }) {
  return (
    <select value={value} onChange={(e) => onChange(e.target.value as T)} aria-label={ariaLabel} style={{ ...fieldInput, cursor: "pointer" }}>
      {options.map((o) => (
        <option key={o.value} value={o.value} style={{ background: "#111" }}>
          {o.label}
        </option>
      ))}
    </select>
  );
}

export function CharCount({ value, max }: { value: string; max: number }) {
  return (
    <span style={{ ...muted, fontSize: "12px", color: value.length > max ? "#f87171" : "rgba(255,255,255,0.45)" }}>
      {value.length}/{max}
    </span>
  );
}

/** Sticky save bar shown while a tab has unsaved changes. */
export function SaveBar({ dirty, saving, error, onSave, onReset }: { dirty: boolean; saving: boolean; error: string; onSave: () => void; onReset: () => void }) {
  if (!dirty && !error) return null;
  return (
    <div
      style={{
        position: "sticky",
        bottom: "12px",
        zIndex: 30,
        display: "flex",
        gap: "8px",
        alignItems: "center",
        flexWrap: "wrap",
        background: "rgba(20,20,20,0.95)",
        border: "1px solid rgba(255,255,255,0.15)",
        borderRadius: "14px",
        padding: "10px 12px",
        marginTop: "8px",
      }}
    >
      <span style={{ flex: 1, minWidth: "140px", ...(error ? errorText : muted), fontSize: "13px" }}>{error || "Unsaved changes"}</span>
      {dirty && (
        <button type="button" onClick={onReset} disabled={saving} style={ghostButton}>
          Discard
        </button>
      )}
      {dirty && (
        <button type="button" onClick={onSave} disabled={saving} style={{ ...primaryButton, opacity: saving ? 0.6 : 1 }}>
          {saving ? "Saving…" : "Save changes"}
        </button>
      )}
    </div>
  );
}

// ─── Value helpers ───────────────────────────────────────────────────────────

const pad = (n: number) => String(n).padStart(2, "0");

/** ISO → value for <input type="datetime-local"> (browser time zone). */
export function toLocalDateTime(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
/** ISO → value for <input type="date"> (browser time zone). */
export function toLocalDate(iso: string | null | undefined): string {
  return toLocalDateTime(iso).slice(0, 10);
}
export const fromLocal = (v: string): string | null => (v ? new Date(v).toISOString() : null);

/** "1800" / "1,800.50" → paise; "" → null. */
export function rupeesToPaise(v: string): number | null {
  const t = v.replace(/[,₹\s]/g, "");
  if (t === "") return null;
  const n = Number(t);
  return Number.isFinite(n) ? Math.round(n * 100) : NaN;
}
export const paiseToRupees = (p: number | null | undefined) => (p == null ? "" : String(p / 100));

export const intOrNull = (v: string): number | null => {
  if (v.trim() === "") return null;
  const n = Number(v);
  return Number.isInteger(n) ? n : NaN;
};

/**
 * Local edit state for one tab of the event: tracks the draft, what changed, and saves
 * only the changed fields with PATCH /api/admin/events/:id.
 */
export function useEventDraft<T extends Record<string, unknown>>(initial: T) {
  const [draft, setDraft] = useState<T>(initial);
  const base = useRef(initial);
  useEffect(() => {
    base.current = initial;
    setDraft(initial);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [JSON.stringify(initial)]);
  const set = <K extends keyof T>(k: K, v: T[K]) => setDraft((d) => ({ ...d, [k]: v }));
  const changed = Object.keys(draft).filter((k) => JSON.stringify(draft[k]) !== JSON.stringify(base.current[k]));
  return { draft, set, changed, dirty: changed.length > 0, reset: () => setDraft(base.current) };
}

// ─── "Type or pick" fields ───────────────────────────────────────────────────

export type Suggestions = {
  artists: string[];
  setTimes: string[];
  ticketDescriptions: string[];
  optionDescriptions: string[];
  /** Past question → its most recent answer. */
  faqAnswers: Record<string, string>;
  venues: string[];
  locations: string[];
  cities: string[];
  ageLimits: string[];
  faqQuestions: string[];
  stageNames: string[];
  ticketNames: string[];
  optionNames: string[];
};

let suggestionsPromise: Promise<Suggestions | null> | null = null;

/** Suggestions for SuggestInput (defaults + values used on other events), loaded once per page. */
export function useSuggestions(): Suggestions | null {
  const [s, setS] = useState<Suggestions | null>(null);
  useEffect(() => {
    if (!suggestionsPromise) {
      suggestionsPromise = fetch("/api/admin/suggestions", { cache: "no-store" })
        .then((r) => (r.ok ? (r.json() as Promise<Suggestions>) : null))
        .catch(() => null);
    }
    let alive = true;
    suggestionsPromise.then((v) => alive && setS(v));
    return () => {
      alive = false;
    };
  }, []);
  return s;
}

/** Text input with a dropdown of suggestions (A–Z); anything can still be typed. */
export function SuggestInput({
  value,
  onChange,
  options,
  placeholder,
  style,
  ariaLabel,
}: {
  value: string;
  onChange: (v: string) => void;
  options: string[] | undefined;
  placeholder?: string;
  style?: CSSProperties;
  ariaLabel?: string;
}) {
  const id = useId();
  return (
    <>
      <input
        list={options?.length ? id : undefined}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        aria-label={ariaLabel}
        autoComplete="off"
        style={{ ...fieldInput, ...style }}
      />
      {options?.length ? (
        <datalist id={id}>
          {options.map((o) => (
            <option key={o} value={o} />
          ))}
        </datalist>
      ) : null}
    </>
  );
}
