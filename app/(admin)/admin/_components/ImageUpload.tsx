"use client";

import { useRef, useState } from "react";
import { fieldInput } from "./form";
import { errorText, ghostButton, muted } from "./ui";

/** Uploads to /api/admin/upload (Cloudinary; JPEG/PNG/WebP/GIF/AVIF, max 8 MB). */
export function ImageUpload({ value, onChange, label, disabled }: { value: string | null; onChange: (url: string | null) => void; label: string; disabled?: boolean }) {
  const ref = useRef<HTMLInputElement>(null);
  const [state, setState] = useState<"idle" | "uploading" | "error">("idle");
  const [error, setError] = useState("");

  async function upload(file: File) {
    setState("uploading");
    setError("");
    try {
      const fd = new FormData();
      fd.append("file", file);
      const res = await fetch("/api/admin/upload", { method: "POST", body: fd });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error ?? "Upload failed");
      onChange(data.url);
      setState("idle");
    } catch (e) {
      setState("error");
      setError(e instanceof Error ? e.message : "Upload failed");
    } finally {
      if (ref.current) ref.current.value = "";
    }
  }

  return (
    <div>
      <input
        ref={ref}
        type="file"
        accept="image/jpeg,image/png,image/webp,image/gif,image/avif"
        style={{ display: "none" }}
        onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])}
      />
      {value ? (
        <div style={{ display: "flex", alignItems: "center", gap: "10px", flexWrap: "wrap" }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={value} alt={label} style={{ width: "96px", height: "96px", objectFit: "cover", borderRadius: "10px", border: "1px solid rgba(255,255,255,0.1)" }} />
          {!disabled && (
            <>
              <button type="button" onClick={() => ref.current?.click()} style={ghostButton} disabled={state === "uploading"}>
                {state === "uploading" ? "Uploading…" : "Replace"}
              </button>
              <button type="button" onClick={() => onChange(null)} style={{ ...ghostButton, color: "#f87171" }}>
                Remove
              </button>
            </>
          )}
        </div>
      ) : (
        <button
          type="button"
          disabled={disabled || state === "uploading"}
          onClick={() => ref.current?.click()}
          style={{ ...fieldInput, borderStyle: "dashed", cursor: "pointer", color: "rgba(255,255,255,0.6)", textAlign: "center" }}
        >
          {state === "uploading" ? "Uploading…" : "Upload image"}
        </button>
      )}
      {error && <p style={{ ...errorText, marginTop: "6px" }}>{error} — try again</p>}
      {!value && !error && <p style={{ ...muted, fontSize: "12px", margin: "4px 0 0" }}>JPEG, PNG, WebP, GIF or AVIF, up to 8 MB.</p>}
    </div>
  );
}
