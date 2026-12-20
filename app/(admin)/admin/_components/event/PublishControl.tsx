"use client";

import { useState } from "react";
import { ConfirmDialog } from "../ConfirmDialog";
import { Toggle } from "../form";
import { useSave } from "./save";
import type { AdminEvent, TabProps } from "./types";

/** Things customers would notice missing; listed (not enforced) before publishing. */
function missingDetails(e: AdminEvent): string[] {
  const out: string[] = [];
  if (!e.backgroundImageUrl) out.push("Portrait poster (Posters)");
  if (!e.ticketVisualUrl) out.push("Landscape poster for the ticket page (Posters)");
  if (!e.venue) out.push("Venue (Venue)");
  if (!e.mapsUrl && !e.address) out.push("Address or map link (Venue)");
  if (!e.description) out.push("About text (Details)");
  if (!e.doorsOpenAt) out.push("Doors time (Details)");
  return out;
}

/**
 * The event's master switch, in the console header: "Published" with a switch (on = customers
 * can see it and buy; off = draft, team only). The label names what the switch controls, not
 * the current state; the badge under the title shows the state. Asks before changing either way.
 */
export function PublishControl({ event, onSaved, notify }: TabProps) {
  const { save, saving, error, setError } = useSave(event.id, onSaved, notify);
  const [confirm, setConfirm] = useState<null | "publish" | "unpublish">(null);
  const published = event.status !== "draft";
  const missing = confirm === "publish" ? missingDetails(event) : [];

  async function onConfirm() {
    const publishing = confirm === "publish";
    const ok = await save({ status: publishing ? "published" : "draft" }, publishing ? "Published — the event is live" : "Unpublished — hidden from customers");
    if (ok) setConfirm(null);
  }
  function onCancel() {
    setConfirm(null);
    setError("");
  }

  return (
    <>
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: "12px",
          minHeight: "44px",
          padding: "0 6px 0 16px",
          borderRadius: "99px",
          border: `1px solid ${published ? "rgba(74,222,128,0.5)" : "rgba(255,255,255,0.2)"}`,
          fontFamily: "var(--font-dm-sans)",
        }}
      >
        <span style={{ fontSize: "13px", fontWeight: 600, color: published ? "#4ade80" : "rgba(255,255,255,0.8)", whiteSpace: "nowrap" }}>Published</span>
        <Toggle label="Published" value={published} disabled={saving} onChange={(v) => setConfirm(v ? "publish" : "unpublish")} />
      </div>

      <ConfirmDialog
        open={confirm === "publish"}
        title="Publish this event?"
        body={
          <>
            Customers will be able to see <strong style={{ color: "#fff" }}>{event.title}</strong> and buy tickets.
            {missing.length > 0 && (
              <>
                <br />
                <br />
                Still empty:
                <ul style={{ margin: "6px 0 0", paddingLeft: "18px" }}>
                  {missing.map((m) => (
                    <li key={m}>{m}</li>
                  ))}
                </ul>
              </>
            )}
            {error && <span style={{ display: "block", marginTop: "10px", color: "#f87171" }}>{error}</span>}
          </>
        }
        confirmLabel={missing.length ? "Publish anyway" : "Yes, publish"}
        cancelLabel="Not yet"
        busy={saving}
        onConfirm={onConfirm}
        onCancel={onCancel}
      />
      <ConfirmDialog
        open={confirm === "unpublish"}
        title="Unpublish this event?"
        body={
          <>
            It will be hidden from customers straight away. People who already bought tickets keep them.
            {error && <span style={{ display: "block", marginTop: "10px", color: "#f87171" }}>{error}</span>}
          </>
        }
        confirmLabel="Unpublish"
        danger
        busy={saving}
        onConfirm={onConfirm}
        onCancel={onCancel}
      />
    </>
  );
}
