"use client";

/**
 * Past sets (HMO admin): the home page's "Past events" list. Not tied to events.
 * Paste a YouTube link → title, venue line and thumbnail are filled in from YouTube
 * (a title like "VAULT88 | Concept01" is split into title + venue); edit, then add.
 */
import { useCallback, useEffect, useState } from "react";
import { Gate } from "../../_components/Gate";
import { adminFetch, errorMessage } from "../../_components/api";
import { canPlatform } from "../../_components/staff";
import { ConfirmDialog } from "../../_components/ConfirmDialog";
import { Field, fieldInput, Section, Toggle } from "../../_components/form";
import { errorText, ghostButton, h1, muted, page, primaryButton } from "../../_components/ui";

type PastSet = {
  id: string;
  title: string;
  subtitle: string | null;
  youtubeUrl: string;
  youtubeVideoId: string;
  thumbnailUrl: string | null;
  isVisible: boolean;
};
type Lookup = { videoId: string; url: string; title: string; subtitle: string | null; thumbnailUrl: string };

const thumb = (s: { thumbnailUrl: string | null; youtubeVideoId: string }) => s.thumbnailUrl || `https://i.ytimg.com/vi/${s.youtubeVideoId}/hqdefault.jpg`;

export default function SetsPage() {
  return (
    <Gate allow={(me) => canPlatform(me, "sets.manage")}>
      <SetsAdmin />
    </Gate>
  );
}

function SetsAdmin() {
  const [sets, setSets] = useState<PastSet[] | null>(null);
  const [error, setError] = useState("");
  const [toast, setToast] = useState("");
  const [deleting, setDeleting] = useState<PastSet | null>(null);
  const [editing, setEditing] = useState<string | null>(null);

  const load = useCallback(() => {
    adminFetch<{ sets: PastSet[] }>("/api/admin/sets")
      .then((d) => setSets(d.sets))
      .catch((e) => setError(errorMessage(e)));
  }, []);
  useEffect(load, [load]);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(""), 2500);
    return () => clearTimeout(t);
  }, [toast]);

  async function run(fn: () => Promise<unknown>, done: string) {
    setError("");
    try {
      await fn();
      setToast(done);
      load();
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  async function move(i: number, d: -1 | 1) {
    if (!sets) return;
    const next = [...sets];
    [next[i], next[i + d]] = [next[i + d], next[i]];
    setSets(next);
    await run(() => adminFetch("/api/admin/sets/order", { method: "PUT", json: { ids: next.map((s) => s.id) } }), "Order saved");
  }

  return (
    <div style={page}>
      <h1 style={{ ...h1, marginBottom: "4px" }}>Past sets</h1>
      <p style={{ ...muted, margin: "0 0 20px" }}>The &ldquo;Past events&rdquo; list on the home page, top to bottom. Hidden sets aren&apos;t shown to customers.</p>

      <AddSet onAdded={() => { setToast("Set added"); load(); }} />

      {error && <p style={{ ...errorText, margin: "12px 0" }}>{error}</p>}
      {toast && <p style={{ ...muted, color: "#4ade80", margin: "12px 0" }}>{toast}</p>}
      {!sets && !error && <p style={muted}>Loading…</p>}
      {sets && sets.length === 0 && <p style={muted}>No sets yet.</p>}

      <div style={{ display: "flex", flexDirection: "column", gap: "10px", marginTop: "16px" }}>
        {sets?.map((s, i) =>
          editing === s.id ? (
            <EditSet key={s.id} set={s} onCancel={() => setEditing(null)} onSaved={() => { setEditing(null); setToast("Saved"); load(); }} />
          ) : (
            <div key={s.id} style={{ display: "flex", alignItems: "center", gap: "12px", border: "1px solid rgba(255,255,255,0.1)", borderRadius: "12px", padding: "10px", opacity: s.isVisible ? 1 : 0.55 }}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={thumb(s)} alt="" width={112} height={63} style={{ width: "112px", height: "63px", objectFit: "cover", borderRadius: "4px", flexShrink: 0 }} />
              <div style={{ flex: 1, minWidth: 0, fontFamily: "var(--font-dm-sans)" }}>
                <div style={{ color: "#fff", fontWeight: 700, fontSize: "15px" }}>{s.title}</div>
                <div style={{ ...muted, fontSize: "12px" }}>{s.subtitle || "—"}</div>
                <a href={s.youtubeUrl} target="_blank" rel="noopener noreferrer" style={{ ...muted, fontSize: "12px" }}>
                  Watch on YouTube ↗
                </a>
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: "6px", flexWrap: "wrap", justifyContent: "flex-end" }}>
                <span style={{ ...muted, fontSize: "12px" }}>Visible</span>
                <Toggle
                  label={`Show ${s.title} on the home page`}
                  value={s.isVisible}
                  onChange={(v) => run(() => adminFetch(`/api/admin/sets/${s.id}`, { method: "PATCH", json: { is_visible: v } }), v ? "Shown on the home page" : "Hidden")}
                />
                <button type="button" aria-label="Move up" disabled={i === 0} onClick={() => move(i, -1)} style={{ ...ghostButton, minWidth: "44px", opacity: i === 0 ? 0.3 : 1 }}>
                  ↑
                </button>
                <button type="button" aria-label="Move down" disabled={i === sets.length - 1} onClick={() => move(i, 1)} style={{ ...ghostButton, minWidth: "44px", opacity: i === sets.length - 1 ? 0.3 : 1 }}>
                  ↓
                </button>
                <button type="button" onClick={() => setEditing(s.id)} style={ghostButton}>
                  Edit
                </button>
                <button type="button" onClick={() => setDeleting(s)} style={{ ...ghostButton, color: "#f87171" }}>
                  Delete
                </button>
              </div>
            </div>
          )
        )}
      </div>

      <ConfirmDialog
        open={deleting !== null}
        title={`Delete "${deleting?.title ?? ""}"?`}
        body="It disappears from the home page. The video stays on YouTube."
        confirmLabel="Delete set"
        danger
        onConfirm={() => {
          const s = deleting;
          setDeleting(null);
          if (s) run(() => adminFetch(`/api/admin/sets/${s.id}`, { method: "DELETE" }), "Set deleted");
        }}
        onCancel={() => setDeleting(null)}
      />
    </div>
  );
}

/** Paste a link → details filled from YouTube → check → add. */
function AddSet({ onAdded }: { onAdded: () => void }) {
  const [url, setUrl] = useState("");
  const [found, setFound] = useState<Lookup | null>(null);
  const [title, setTitle] = useState("");
  const [subtitle, setSubtitle] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  // Look the video up as soon as a link is pasted/typed.
  useEffect(() => {
    const u = url.trim();
    if (!u) {
      setFound(null);
      setError("");
      return;
    }
    const t = setTimeout(async () => {
      setBusy(true);
      setError("");
      try {
        const d = await adminFetch<Lookup>("/api/admin/sets/lookup", { method: "POST", json: { url: u } });
        setFound(d);
        setTitle(d.title);
        setSubtitle(d.subtitle ?? "");
      } catch (e) {
        setFound(null);
        setError(errorMessage(e));
      } finally {
        setBusy(false);
      }
    }, 400);
    return () => clearTimeout(t);
  }, [url]);

  async function add() {
    if (!found) return;
    if (!title.trim()) return setError("Title is required");
    setBusy(true);
    setError("");
    try {
      await adminFetch("/api/admin/sets", { method: "POST", json: { youtube_url: found.url, title: title.trim(), subtitle: subtitle.trim() || null } });
      setUrl("");
      setFound(null);
      onAdded();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Section title="Add a set" hint="Paste the YouTube link — the title, venue and thumbnail fill in from YouTube. New sets go to the top.">
      <Field label="YouTube link">
        <input type="url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://www.youtube.com/watch?v=…" style={fieldInput} />
      </Field>
      {busy && !found && <p style={{ ...muted, fontSize: "13px" }}>Looking it up…</p>}
      {found && (
        <div style={{ display: "flex", gap: "14px", alignItems: "flex-start", flexWrap: "wrap" }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={found.thumbnailUrl} alt="" width={160} height={90} style={{ width: "160px", height: "90px", objectFit: "cover", borderRadius: "6px" }} />
          <div style={{ flex: "1 1 240px" }}>
            <Field label="Title *">
              <input value={title} onChange={(e) => setTitle(e.target.value)} style={fieldInput} />
            </Field>
            <Field label="Venue line" hint="Shown under the title, e.g. Concept01">
              <input value={subtitle} onChange={(e) => setSubtitle(e.target.value)} style={fieldInput} />
            </Field>
            <button type="button" onClick={add} disabled={busy} style={{ ...primaryButton, opacity: busy ? 0.6 : 1 }}>
              {busy ? "Adding…" : "Add set"}
            </button>
          </div>
        </div>
      )}
      {error && <p style={{ ...errorText, marginTop: "8px" }}>{error}</p>}
    </Section>
  );
}

function EditSet({ set, onCancel, onSaved }: { set: PastSet; onCancel: () => void; onSaved: () => void }) {
  const [title, setTitle] = useState(set.title);
  const [subtitle, setSubtitle] = useState(set.subtitle ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function save() {
    if (!title.trim()) return setError("Title is required");
    setBusy(true);
    try {
      await adminFetch(`/api/admin/sets/${set.id}`, { method: "PATCH", json: { title: title.trim(), subtitle: subtitle.trim() || null } });
      onSaved();
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  }
  return (
    <div style={{ border: "1px solid rgba(255,255,255,0.25)", borderRadius: "12px", padding: "12px" }}>
      <Field label="Title *">
        <input value={title} onChange={(e) => setTitle(e.target.value)} style={fieldInput} />
      </Field>
      <Field label="Venue line">
        <input value={subtitle} onChange={(e) => setSubtitle(e.target.value)} style={fieldInput} />
      </Field>
      {error && <p style={errorText}>{error}</p>}
      <div style={{ display: "flex", gap: "8px" }}>
        <button type="button" onClick={save} disabled={busy} style={primaryButton}>
          {busy ? "Saving…" : "Save"}
        </button>
        <button type="button" onClick={onCancel} style={ghostButton}>
          Cancel
        </button>
      </div>
    </div>
  );
}
