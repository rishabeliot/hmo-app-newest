"use client";

import { useCallback, useState } from "react";
import { Col, Field, fieldInput, fromLocal, Row, SaveBar, Section, toLocalDate, toLocalDateTime, ToggleRow, useEventDraft } from "../form";
import { ConfirmDialog } from "../ConfirmDialog";
import { muted } from "../ui";
import { useSave } from "./save";
import type { TabProps } from "./types";

const slugify = (t: string) =>
  t.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 100) || "event";

/**
 * Details tab. Publishing (decided 2026-12-01): events start as drafts customers can't see.
 * Turning "Published" on asks "Publish this event?" — Yes saves the details and publishes;
 * No leaves it a draft. Turning it off asks before hiding a live event. "Ended" is shown
 * automatically once the event is over.
 */
export function DetailsTab({ event, onSaved, notify }: TabProps) {
  const { draft, set, changed, dirty, reset } = useEventDraft({
    title: event.title,
    slug: event.slug,
    isFeatured: event.isFeatured,
    description: event.description ?? "",
    eventDate: toLocalDate(event.eventDate),
    doorsOpenAt: toLocalDateTime(event.doorsOpenAt),
    lastEntryAt: toLocalDateTime(event.lastEntryAt),
    startsAt: toLocalDateTime(event.startsAt),
    endsAt: toLocalDateTime(event.endsAt),
  });
  const { save, saving, error, setError } = useSave(event.id, onSaved, notify);
  const [confirm, setConfirm] = useState<null | "publish" | "unpublish">(null);
  const published = event.status !== "draft";

  /** The changed fields as an API patch. */
  function buildPatch(): Record<string, unknown> | null {
    if (!draft.title.trim()) {
      setError("Title is required");
      return null;
    }
    const patch: Record<string, unknown> = {};
    for (const k of changed) {
      const v = draft[k as keyof typeof draft];
      if (k === "eventDate") patch.eventDate = new Date(`${v}T00:00:00`).toISOString();
      else if (["doorsOpenAt", "lastEntryAt", "startsAt", "endsAt"].includes(k)) patch[k] = fromLocal(v as string);
      else patch[k] = v;
    }
    return patch;
  }

  function onSave() {
    const patch = buildPatch();
    if (patch) save(patch);
  }

  const onConfirm = useCallback(async () => {
    const patch = buildPatch();
    if (!patch) return setConfirm(null);
    const publishing = confirm === "publish";
    const ok = await save({ ...patch, status: publishing ? "published" : "draft" }, publishing ? "Published — the event is live" : "Unpublished — hidden from customers");
    if (ok) setConfirm(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [confirm, draft, changed]);
  const onCancel = useCallback(() => setConfirm(null), []);

  return (
    <div>
      <Section title="Publishing">
        <ToggleRow
          label="Published"
          hint={published ? "Customers can see this event." : "Draft: only the team can see this event."}
          value={published}
          onChange={(v) => setConfirm(v ? "publish" : "unpublish")}
        />
        <ToggleRow
          label="Feature on home page"
          hint="The big card on the home page. Only one event can be featured; turning this on un-features the current one."
          value={draft.isFeatured}
          onChange={(v) => set("isFeatured", v)}
        />
        {event.status === "published" && new Date(event.endsAt ?? event.eventDate) < new Date() && (
          <p style={{ ...muted, fontSize: "12px", margin: 0 }}>This event is over, so customers see it under Past events.</p>
        )}
      </Section>

      <Section title="Event">
        <Field label="Title *">
          <input value={draft.title} onChange={(e) => set("title", e.target.value)} style={fieldInput} />
        </Field>
        <Field label="URL slug" hint={`Lower-case letters, numbers and hyphens. Event link: /events/${draft.slug || "…"}`}>
          <div style={{ display: "flex", gap: "8px" }}>
            <input value={draft.slug} onChange={(e) => set("slug", e.target.value.toLowerCase())} style={fieldInput} />
            <button type="button" onClick={() => set("slug", slugify(draft.title))} style={{ ...fieldInput, width: "auto", cursor: "pointer", whiteSpace: "nowrap" }}>
              From title
            </button>
          </div>
        </Field>
        <Field label="About" hint="The description on the event page.">
          <textarea value={draft.description} onChange={(e) => set("description", e.target.value)} rows={6} style={{ ...fieldInput, resize: "vertical" }} />
        </Field>
      </Section>

      <Section title="Date and time" hint='Doors and last entry show on the event page as "Doors 10 PM · Last entry 1 AM".'>
        <Row>
          <Col>
            <Field label="Event date *">
              <input type="date" value={draft.eventDate} onChange={(e) => set("eventDate", e.target.value)} style={fieldInput} />
            </Field>
          </Col>
          <Col>
            <Field label="Doors open">
              <input type="datetime-local" value={draft.doorsOpenAt} onChange={(e) => set("doorsOpenAt", e.target.value)} style={fieldInput} />
            </Field>
          </Col>
          <Col>
            <Field label="Last entry">
              <input type="datetime-local" value={draft.lastEntryAt} onChange={(e) => set("lastEntryAt", e.target.value)} style={fieldInput} />
            </Field>
          </Col>
        </Row>
        <Row>
          <Col>
            <Field label="Starts" hint="Used when there's no last-entry time.">
              <input type="datetime-local" value={draft.startsAt} onChange={(e) => set("startsAt", e.target.value)} style={fieldInput} />
            </Field>
          </Col>
          <Col>
            <Field label="Ends at" hint="Door staff access ends 6 hours after this.">
              <input type="datetime-local" value={draft.endsAt} onChange={(e) => set("endsAt", e.target.value)} style={fieldInput} />
            </Field>
          </Col>
        </Row>
      </Section>

      <SaveBar dirty={dirty} saving={saving} error={error} onSave={onSave} onReset={() => { reset(); setError(""); }} />

      <ConfirmDialog
        open={confirm === "publish"}
        title="Publish this event?"
        body={
          <>
            Customers will be able to see <strong style={{ color: "#fff" }}>{draft.title || event.title}</strong> and buy tickets
            {dirty ? ". Your unsaved changes will be saved too." : "."}
          </>
        }
        confirmLabel="Yes, publish"
        cancelLabel="Not yet"
        busy={saving}
        onConfirm={onConfirm}
        onCancel={onCancel}
      />
      <ConfirmDialog
        open={confirm === "unpublish"}
        title="Unpublish this event?"
        body="It will be hidden from customers straight away. People who already bought tickets keep them."
        confirmLabel="Unpublish"
        danger
        busy={saving}
        onConfirm={onConfirm}
        onCancel={onCancel}
      />
    </div>
  );
}
