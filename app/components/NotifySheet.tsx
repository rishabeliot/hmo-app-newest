"use client";

import { useEffect, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { track } from "@/lib/analytics";

/** Remembers on this device that the visitor joined a notify list. */
export const notifyStorageKey = (eventId?: string | null) => `hmo_notify_${eventId ?? "general"}`;

/**
 * "Notify me" bottom sheet (design: shNotify). Email only. Without eventId it joins the
 * general list ("next event"); with one, that event's list.
 */
export default function NotifySheet({
  open,
  onClose,
  onJoined,
  eventId,
}: {
  open: boolean;
  onClose: () => void;
  onJoined: () => void;
  eventId?: string | null;
}) {
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);

  useEffect(() => {
    if (open) {
      setError("");
      setDone(false);
    }
  }, [open]);

  async function submit() {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) return setError("Enter a valid email address");
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/notify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: email.trim(), ...(eventId ? { event_id: eventId } : {}) }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error((data as { error?: string }).error ?? "Something went wrong. Try again.");
      try {
        localStorage.setItem(notifyStorageKey(eventId), "1");
      } catch {}
      track("notify_signup", { event_id: eventId ?? "general" });
      setDone(true);
      onJoined();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong. Try again.");
    } finally {
      setBusy(false);
    }
  }

  const label = { fontSize: "11px", letterSpacing: ".14em", textTransform: "uppercase" as const, color: "#A29FA8" };
  const big = { margin: 0, fontSize: "32px", fontWeight: 800, lineHeight: 0.9, letterSpacing: "-.02em", textTransform: "uppercase" as const, color: "#F2F0F3" };

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onClick={onClose}
          style={{ position: "fixed", inset: 0, zIndex: 70, background: "rgba(5,4,6,.62)", backdropFilter: "blur(6px)", WebkitBackdropFilter: "blur(6px)", display: "flex", alignItems: "flex-end" }}
        >
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-label="Notify me"
            initial={{ y: "100%" }}
            animate={{ y: 0 }}
            exit={{ y: "100%" }}
            transition={{ type: "spring", damping: 30, stiffness: 300 }}
            onClick={(e) => e.stopPropagation()}
            style={{
              width: "100%",
              background: "#141217",
              borderTop: "1px solid rgba(255,255,255,.14)",
              borderRadius: "12px 12px 0 0",
              padding: "10px 20px max(24px, env(safe-area-inset-bottom))",
              fontFamily: "var(--font-dm-sans)",
              display: "flex",
              flexDirection: "column",
              gap: "18px",
            }}
          >
            <div style={{ width: "36px", height: "4px", borderRadius: "2px", background: "rgba(255,255,255,.28)", margin: "0 auto" }} />
            {!done ? (
              <>
                <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
                  <h2 style={big}>Get the drop first</h2>
                  <p style={{ margin: 0, fontSize: "14px", lineHeight: 1.5, color: "#A29FA8" }}>One message when tickets go live. Nothing else.</p>
                </div>
                <label style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
                  <span style={label}>Email</span>
                  <input
                    type="email"
                    inputMode="email"
                    autoComplete="email"
                    autoCapitalize="none"
                    value={email}
                    onChange={(e) => { setEmail(e.target.value); setError(""); }}
                    onKeyDown={(e) => e.key === "Enter" && submit()}
                    placeholder="name@email.com"
                    style={{ height: "52px", borderRadius: "2px", background: "#0A090C", border: "1px solid rgba(255,255,255,.24)", padding: "0 16px", fontSize: "16px", color: "#F2F0F3", outline: "none" }}
                  />
                </label>
                {error && <p style={{ margin: "-8px 0 0", color: "#ff6b6b", fontSize: "13px" }}>{error}</p>}
                <button
                  type="button"
                  onClick={submit}
                  disabled={busy}
                  style={{ height: "56px", border: 0, borderRadius: "2px", background: "#F2F0F3", color: "#0A090C", fontSize: "16px", fontWeight: 600, display: "flex", alignItems: "center", justifyContent: "space-between", padding: "0 20px", cursor: busy ? "default" : "pointer", opacity: busy ? 0.6 : 1 }}
                >
                  {busy ? "Adding you…" : "Notify me"}
                  <span aria-hidden>→</span>
                </button>
              </>
            ) : (
              <>
                <span style={{ ...label, color: "#F2F0F3", display: "flex", alignItems: "center", gap: "8px" }}>
                  <span style={{ width: "6px", height: "6px", borderRadius: "50%", background: "#5BF29B" }} />
                  You&apos;re on the list
                </span>
                <h2 style={big}>We&apos;ll be in touch</h2>
                <button
                  type="button"
                  onClick={onClose}
                  style={{ height: "52px", borderRadius: "2px", border: "1px solid rgba(255,255,255,.32)", background: "transparent", color: "#F2F0F3", fontSize: "15px", fontWeight: 500, cursor: "pointer" }}
                >
                  Done
                </button>
              </>
            )}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
