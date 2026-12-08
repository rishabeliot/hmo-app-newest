import type { CSSProperties } from "react";

export const page: CSSProperties = {
  background: "#000000",
  minHeight: "100dvh",
  padding: "20px 20px 48px",
};

export const muted: CSSProperties = {
  color: "rgba(255,255,255,0.5)",
  fontFamily: "var(--font-dm-sans)",
  fontSize: "14px",
};

export const errorText: CSSProperties = { color: "#f87171", fontFamily: "var(--font-dm-sans)", fontSize: "13px", margin: 0 };

export const input: CSSProperties = {
  height: "44px",
  background: "rgba(255,255,255,0.05)",
  border: "1px solid rgba(255,255,255,0.1)",
  borderRadius: "8px",
  color: "#fff",
  padding: "0 12px",
  fontSize: "14px",
  fontFamily: "var(--font-dm-sans)",
  outline: "none",
  boxSizing: "border-box",
  width: "100%",
};

export const primaryButton: CSSProperties = {
  background: "#ffffff",
  color: "#000",
  border: "none",
  borderRadius: "8px",
  padding: "0 16px",
  minHeight: "44px",
  fontSize: "14px",
  fontFamily: "var(--font-dm-sans)",
  fontWeight: 700,
  cursor: "pointer",
};

export const ghostButton: CSSProperties = {
  background: "rgba(255,255,255,0.07)",
  border: "1px solid rgba(255,255,255,0.15)",
  borderRadius: "8px",
  color: "#fff",
  padding: "0 14px",
  minHeight: "44px",
  fontSize: "14px",
  fontFamily: "var(--font-dm-sans)",
  cursor: "pointer",
};

export const pillButton: CSSProperties = {
  borderRadius: "99px",
  padding: "0 14px",
  minHeight: "44px",
  fontSize: "13px",
  fontFamily: "var(--font-dm-sans)",
  cursor: "pointer",
  color: "rgba(255,255,255,0.8)",
  background: "transparent",
  border: "1px solid rgba(255,255,255,0.15)",
  whiteSpace: "nowrap",
};

export const th: CSSProperties = {
  textAlign: "left",
  padding: "8px 12px",
  color: "rgba(255,255,255,0.5)",
  fontWeight: 400,
  whiteSpace: "nowrap",
  borderBottom: "1px solid rgba(255,255,255,0.08)",
};

export const td: CSSProperties = { padding: "10px 12px", color: "rgba(255,255,255,0.85)", verticalAlign: "top" };

export const table: CSSProperties = { width: "100%", borderCollapse: "collapse", fontSize: "13px", fontFamily: "var(--font-dm-sans)" };

export const card: CSSProperties = {
  background: "rgba(255,255,255,0.04)",
  border: "1px solid rgba(255,255,255,0.1)",
  borderRadius: "12px",
  padding: "16px",
};

export function badge(good: boolean): CSSProperties {
  return {
    fontSize: "11px",
    padding: "2px 8px",
    borderRadius: "99px",
    whiteSpace: "nowrap",
    background: good ? "rgba(34,197,94,0.15)" : "rgba(255,255,255,0.08)",
    color: good ? "#4ade80" : "rgba(255,255,255,0.6)",
  };
}

export const h1: CSSProperties = { fontFamily: "var(--font-jersey)", fontSize: "32px", color: "#fff", margin: "0 0 16px" };

export function formatDate(d: string | Date) {
  return new Date(d).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
}

export function formatDateTime(d: string | Date) {
  return new Date(d).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

export const rupees = (paise: number) => `₹${(paise / 100).toLocaleString("en-IN")}`;
