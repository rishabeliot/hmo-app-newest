"use client";

import { useCallback, useEffect, useState } from "react";
import { adminFetch, errorMessage } from "../api";
import { Col, Field, fieldInput, Row, Section, Select, ToggleRow } from "../form";
import { errorText, ghostButton, muted, primaryButton } from "../ui";
import { TREATMENTS } from "./MediaTab";
import type { AdminEvent } from "./types";

type EventSet = {
  id: string;
  title: string;
  artist: string | null;
  youtubeUrl: string | null;
  audioUrl: string | null;
  durationSeconds: number | null;
  thumbnailTreatment: AdminEvent["artworkTreatment"];
  sortOrder: number;
  isPublished: boolean;
};

const toMmSs = (s: number | null) => (s == null ? "" : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`);
function fromMmSs(v: string): number | null | typeof NaN {
  if (!v.trim()) return null;
  const parts = v.split(":").map((x) => Number(x));
  if (parts.some((n) => !Number.isInteger(n) || n < 0)) return NaN;
  return parts.reduce((acc, n) => acc * 60 + n, 0);
}

/** Past Events sets: several per event; only published ones are shown to customers. */
export function SetsTab({ eventId, notify }: { eventId: string; notify: (m: string) => void }) {
  const [sets, setSets] = useState<EventSet[] | null>(null);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState<string | null>(null);

  const load = useCallback(() => {
    adminFetch<{ sets: EventSet[] }>(`/api/admin/events/${eventId}/sets`)
      .then((d) => setSets(d.sets))
      .catch((e) => setError(errorMessage(e)));
  }, [eventId]);
  useEffect(load, [load]);

  async function run(path: string, method: string, json: unknown, ok: string) {
    try {
      await adminFetch(path, { method, json });
      if (ok) notify(ok);
      setEditing(null);
      load();
      return true;
    } catch (e) {
      notify(errorMessage(e));
      return false;
    }
  }

  async function move(i: number, d: -1 | 1) {
    if (!sets) return;
    const order = [...sets];
    [order[i], order[i + d]] = [order[i + d], order[i]];
    for (const [k, s] of order.entries()) if (s.sortOrder !== k) await adminFetch(`/api/admin/sets/${s.id}`, { method: "PATCH", json: { sortOrder: k } });
    load();
  }

  if (error) return <p style={errorText}>{error}</p>;
  if (!sets) return <p style={muted}>Loading…</p>;
  const small = { ...ghostButton, minHeight: "36px", padding: "0 10px", fontSize: "12px" };

  return (
    <div>
      <p style={{ ...muted, fontSize: "13px", marginTop: 0 }}>Recordings shown under Past Events. Only published sets are visible to customers.</p>
      {sets.map((s, i) =>
        editing === s.id ? (
          <SetForm key={s.id} initial={s} onCancel={() => setEditing(null)} onSubmit={(b) => run(`/api/admin/sets/${s.id}`, "PATCH", b, "Set saved")} />
        ) : (
          <Section key={s.id} title={s.title} actions={<span style={{ ...muted, fontSize: "12px" }}>{s.isPublished ? "Published" : "Not published"}</span>}>
            <p style={{ ...muted, fontSize: "13px", margin: "0 0 10px" }}>
              {[s.artist, toMmSs(s.durationSeconds), s.youtubeUrl ? "Watch" : null, s.audioUrl ? "Listen" : null].filter(Boolean).join(" · ") || "No details yet"}
            </p>
            <div style={{ display: "flex", gap: "6px", flexWrap: "wrap" }}>
              <button type="button" style={small} onClick={() => setEditing(s.id)}>
                Edit
              </button>
              <button type="button" style={small} onClick={() => run(`/api/admin/sets/${s.id}`, "PATCH", { isPublished: !s.isPublished }, s.isPublished ? "Unpublished" : "Published")}>
                {s.isPublished ? "Unpublish" : "Publish"}
              </button>
              <button type="button" style={{ ...small, opacity: i === 0 ? 0.3 : 1 }} disabled={i === 0} onClick={() => move(i, -1)} aria-label="Move up">
                ↑
              </button>
              <button type="button" style={{ ...small, opacity: i === sets.length - 1 ? 0.3 : 1 }} disabled={i === sets.length - 1} onClick={() => move(i, 1)} aria-label="Move down">
                ↓
              </button>
              <button type="button" style={{ ...small, color: "#f87171" }} onClick={() => confirm(`Delete "${s.title}"?`) && run(`/api/admin/sets/${s.id}`, "DELETE", undefined, "Deleted")}>
                Delete
              </button>
            </div>
          </Section>
        )
      )}
      {editing === "new" ? (
        <SetForm onCancel={() => setEditing(null)} onSubmit={(b) => run(`/api/admin/events/${eventId}/sets`, "POST", b, "Set added")} />
      ) : (
        <button type="button" style={ghostButton} onClick={() => setEditing("new")}>
          + Add set
        </button>
      )}
    </div>
  );
}

function SetForm({ initial, onSubmit, onCancel }: { initial?: EventSet; onSubmit: (b: Record<string, unknown>) => Promise<boolean>; onCancel: () => void }) {
  const [f, setF] = useState({
    title: initial?.title ?? "",
    artist: initial?.artist ?? "",
    youtubeUrl: initial?.youtubeUrl ?? "",
    audioUrl: initial?.audioUrl ?? "",
    duration: toMmSs(initial?.durationSeconds ?? null),
    thumbnailTreatment: initial?.thumbnailTreatment ?? "original",
    isPublished: initial?.isPublished ?? false,
  });
  const [error, setError] = useState("");
  async function submit() {
    const d = fromMmSs(f.duration);
    if (!f.title.trim()) return setError("Title is required");
    if (Number.isNaN(d)) return setError("Duration: use minutes:seconds, e.g. 62:30");
    await onSubmit({
      title: f.title,
      artist: f.artist || null,
      youtubeUrl: f.youtubeUrl || null,
      audioUrl: f.audioUrl || null,
      durationSeconds: d,
      thumbnailTreatment: f.thumbnailTreatment,
      isPublished: f.isPublished,
    });
  }
  return (
    <Section title={initial ? "Edit set" : "New set"}>
      <Row>
        <Col>
          <Field label="Set title *">
            <input value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} style={fieldInput} />
          </Field>
        </Col>
        <Col>
          <Field label="Artist">
            <input value={f.artist} onChange={(e) => setF({ ...f, artist: e.target.value })} style={fieldInput} />
          </Field>
        </Col>
      </Row>
      <Field label="YouTube URL (Watch)">
        <input type="url" value={f.youtubeUrl} onChange={(e) => setF({ ...f, youtubeUrl: e.target.value })} style={fieldInput} />
      </Field>
      <Field label="Audio URL (Listen, optional)">
        <input type="url" value={f.audioUrl} onChange={(e) => setF({ ...f, audioUrl: e.target.value })} style={fieldInput} />
      </Field>
      <Row>
        <Col>
          <Field label="Duration (mm:ss)">
            <input value={f.duration} onChange={(e) => setF({ ...f, duration: e.target.value })} style={fieldInput} placeholder="62:30" />
          </Field>
        </Col>
        <Col>
          <Field label="Thumbnail treatment">
            <Select value={f.thumbnailTreatment} onChange={(v) => setF({ ...f, thumbnailTreatment: v })} options={TREATMENTS} />
          </Field>
        </Col>
      </Row>
      <ToggleRow label="Published" value={f.isPublished} onChange={(v) => setF({ ...f, isPublished: v })} />
      {error && <p style={errorText}>{error}</p>}
      <div style={{ display: "flex", gap: "8px" }}>
        <button type="button" onClick={submit} style={primaryButton}>
          {initial ? "Save set" : "Add set"}
        </button>
        <button type="button" onClick={onCancel} style={ghostButton}>
          Cancel
        </button>
      </div>
    </Section>
  );
}
