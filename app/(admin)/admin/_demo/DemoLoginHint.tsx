"use client";

import { DEMO, DEMO_ACCOUNTS, DEMO_OTP } from "./config";

/** Shown on the login page in demo mode only. */
export function DemoLoginHint({ onPick }: { onPick: (email: string) => void }) {
  if (!DEMO) return null;
  return (
    <div style={{ position: "absolute", left: "50%", bottom: "24px", transform: "translateX(-50%)", width: "min(360px, calc(100% - 32px))", fontFamily: "var(--font-dm-sans)", color: "rgba(255,255,255,0.75)", fontSize: "13px", textAlign: "center" }}>
      <p style={{ margin: "0 0 8px" }}>
        Demo logins — tap one, then use code <strong style={{ color: "#facc15" }}>{DEMO_OTP}</strong>
      </p>
      <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
        {DEMO_ACCOUNTS.map((a) => (
          <button
            key={a.email}
            type="button"
            onClick={() => onPick(a.email)}
            style={{ minHeight: "40px", borderRadius: "10px", border: "1px solid rgba(255,255,255,0.15)", background: "rgba(255,255,255,0.05)", color: "#fff", cursor: "pointer", fontSize: "13px" }}
          >
            {a.label} · {a.email}
          </button>
        ))}
      </div>
    </div>
  );
}
