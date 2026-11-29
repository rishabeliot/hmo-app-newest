"use client";

import { useState } from "react";
import { DEMO } from "./config";
import { installDemoFetch } from "./install";
import { resetState } from "./store";

// Install at module load so it is in place before any page effect runs.
installDemoFetch();

/** Demo-mode banner with a reset button. Renders nothing outside demo mode. */
export function DemoBoot() {
  const [confirming, setConfirming] = useState(false);
  if (!DEMO) return null;
  return (
    <div
      role="status"
      style={{
        position: "sticky",
        top: 0,
        zIndex: 100,
        display: "flex",
        alignItems: "center",
        gap: "10px",
        flexWrap: "wrap",
        padding: "6px 16px",
        background: "#facc15",
        color: "#000",
        fontFamily: "var(--font-dm-sans)",
        fontSize: "13px",
        fontWeight: 600,
      }}
    >
      <span style={{ flex: 1, minWidth: "200px" }}>DEMO — sample data only, saved in this browser. Nothing is real.</span>
      {confirming ? (
        <>
          <span>Reset all demo data?</span>
          <button
            type="button"
            onClick={() => {
              resetState();
              window.location.assign("/admin/login");
            }}
            style={bannerButton}
          >
            Yes, reset
          </button>
          <button type="button" onClick={() => setConfirming(false)} style={bannerButton}>
            Cancel
          </button>
        </>
      ) : (
        <button type="button" onClick={() => setConfirming(true)} style={bannerButton}>
          Reset demo
        </button>
      )}
    </div>
  );
}

const bannerButton: React.CSSProperties = {
  minHeight: "32px",
  padding: "0 12px",
  borderRadius: "8px",
  border: "1px solid rgba(0,0,0,0.4)",
  background: "rgba(0,0,0,0.08)",
  color: "#000",
  fontWeight: 600,
  cursor: "pointer",
};
