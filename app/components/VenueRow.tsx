"use client";

import { track } from "@/lib/analytics";

const LABEL: React.CSSProperties = {
  fontFamily: "var(--font-dm-sans)",
  fontSize: "11px",
  fontWeight: 400,
  color: "#A29FA8",
  letterSpacing: "0.14em",
  textTransform: "uppercase",
};

/** Copies text, falling back to execCommand where navigator.clipboard isn't available (http on a LAN IP). */
async function copyText(text: string) {
  if (navigator.clipboard && window.isSecureContext) {
    await navigator.clipboard.writeText(text);
    return;
  }
  const ta = document.createElement("textarea");
  ta.value = text;
  ta.style.position = "fixed";
  ta.style.opacity = "0";
  document.body.appendChild(ta);
  ta.select();
  document.execCommand("copy");
  document.body.removeChild(ta);
}

/**
 * Venue line used on the event page and the ticket page: venue + city, the street address,
 * a copy button (address, or the map link without one) and "Map ↗".
 */
export default function VenueRow({
  venue,
  address,
  mapsUrl,
  eventId,
  onMessage,
}: {
  venue: string;
  address?: string | null;
  mapsUrl?: string | null;
  eventId: string;
  /** Shows short feedback ("Address copied"), e.g. a toast. */
  onMessage: (m: string) => void;
}) {
  async function copy() {
    const what = address ? "address" : "map link";
    track(address ? "venue_address_copied" : "venue_map_link_copied", { event_id: eventId });
    try {
      await copyText((address || mapsUrl)!);
      onMessage(address ? "Address copied" : "Map link copied");
    } catch {
      onMessage(`Couldn't copy the ${what}`);
    }
  }

  return (
    <div
      style={{
        padding: "12px 0",
        display: "flex",
        alignItems: "flex-end",
        justifyContent: "space-between",
        gap: "12px",
        borderBottom: "1px solid rgba(255,255,255,.12)",
        fontFamily: "var(--font-dm-sans)",
      }}
    >
      <div style={{ display: "flex", flexDirection: "column", gap: "5px", minWidth: 0 }}>
        <span style={LABEL}>Venue</span>
        <span style={{ fontSize: "15px", fontWeight: 500, color: "#F2F0F3" }}>{venue || "\u2014"}</span>
        {address && <span style={{ fontSize: "13px", lineHeight: 1.45, color: "#A29FA8" }}>{address}</span>}
      </div>
      {(mapsUrl || address) && (
        <div style={{ display: "flex", alignItems: "center", flexShrink: 0, marginBottom: "-12px" }}>
          <button
            onClick={copy}
            aria-label={address ? "Copy address" : "Copy map link"}
            style={{
              width: "44px",
              height: "44px",
              background: "none",
              border: "none",
              color: "rgba(242,240,243,.7)",
              cursor: "pointer",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <rect x="9" y="9" width="13" height="13" rx="2" />
              <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
            </svg>
          </button>
          {mapsUrl && (
            <a
              href={mapsUrl}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => track("venue_map_opened", { event_id: eventId })}
              style={{
                minHeight: "44px",
                display: "flex",
                alignItems: "center",
                gap: "4px",
                fontSize: "14px",
                fontWeight: 500,
                color: "#F2F0F3",
                textDecoration: "underline",
                textUnderlineOffset: "3px",
                textDecorationColor: "rgba(242,240,243,.35)",
              }}
            >
              Map
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                <path d="M7 17 17 7" />
                <path d="M8 7h9v9" />
              </svg>
            </a>
          )}
        </div>
      )}
    </div>
  );
}
