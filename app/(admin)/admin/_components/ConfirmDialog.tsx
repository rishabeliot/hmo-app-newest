"use client";

import { useEffect, useRef } from "react";
import { ghostButton, primaryButton } from "./ui";

/** Modal "Are you sure?" dialog. Escape or the backdrop cancels; focus starts on Cancel. */
export function ConfirmDialog({
  open,
  title,
  body,
  confirmLabel,
  cancelLabel = "Cancel",
  danger = false,
  busy = false,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  body: React.ReactNode;
  confirmLabel: string;
  cancelLabel?: string;
  danger?: boolean;
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const cancelRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    cancelRef.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onCancel();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onCancel]);

  if (!open) return null;
  return (
    <div
      onClick={onCancel}
      style={{ position: "fixed", inset: 0, zIndex: 100, background: "rgba(0,0,0,0.7)", display: "flex", alignItems: "center", justifyContent: "center", padding: "20px" }}
    >
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="confirm-title"
        onClick={(e) => e.stopPropagation()}
        style={{ width: "min(420px, 100%)", background: "#141217", border: "1px solid rgba(255,255,255,0.14)", borderRadius: "12px", padding: "20px", fontFamily: "var(--font-dm-sans)" }}
      >
        <h2 id="confirm-title" style={{ margin: "0 0 8px", fontSize: "18px", fontWeight: 700, color: "#fff" }}>
          {title}
        </h2>
        <div style={{ margin: "0 0 20px", fontSize: "14px", lineHeight: 1.5, color: "rgba(255,255,255,0.7)" }}>{body}</div>
        <div style={{ display: "flex", gap: "8px", justifyContent: "flex-end", flexWrap: "wrap" }}>
          <button ref={cancelRef} type="button" onClick={onCancel} disabled={busy} style={ghostButton}>
            {cancelLabel}
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={busy}
            style={{ ...primaryButton, ...(danger ? { background: "#f87171", color: "#0A090C" } : {}), opacity: busy ? 0.6 : 1 }}
          >
            {busy ? "Saving…" : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
