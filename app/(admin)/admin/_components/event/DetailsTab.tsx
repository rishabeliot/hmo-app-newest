"use client";

import { CharCount, Col, Field, fieldInput, fromLocal, Row, SaveBar, Section, Select, toLocalDate, toLocalDateTime, ToggleRow, useEventDraft } from "../form";
import { useSave } from "./save";
import type { TabProps } from "./types";

const slugify = (t: string) =>
  t.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 100) || "event";

export function DetailsTab({ event, onSaved, notify }: TabProps) {
  const { draft, set, changed, dirty, reset } = useEventDraft({
    title: event.title,
    slug: event.slug,
    status: event.status,
    isFeatured: event.isFeatured,
    shortDescription: event.shortDescription ?? "",
    description: event.description ?? "",
    eventDate: toLocalDate(event.eventDate),
    doorsOpenAt: toLocalDateTime(event.doorsOpenAt),
    startsAt: toLocalDateTime(event.startsAt),
    endsAt: toLocalDateTime(event.endsAt),
  });
  const { save, saving, error, setError } = useSave(event.id, onSaved, notify);

  function onSave() {
    if (!draft.title.trim()) return setError("Title is required");
    if (draft.shortDescription.length > 140) return setError("Short description: keep it to 140 characters");
    const patch: Record<string, unknown> = {};
    for (const k of changed) {
      const v = draft[k as keyof typeof draft];
      if (k === "eventDate") patch.eventDate = new Date(`${v}T00:00:00`).toISOString();
      else if (["doorsOpenAt", "startsAt", "endsAt"].includes(k)) patch[k] = fromLocal(v as string);
      else patch[k] = v;
    }
    save(patch);
  }

  return (
    <div>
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
        <Row>
          <Col>
            <Field label="Status" hint="Only Published events are shown to customers. Past events are shown as Ended automatically.">
              <Select
                value={draft.status}
                onChange={(v) => set("status", v)}
                options={[
                  { value: "draft", label: "Draft (hidden)" },
                  { value: "published", label: "Published" },
                  { value: "ended", label: "Ended" },
                ]}
              />
            </Field>
          </Col>
        </Row>
        <ToggleRow
          label="Feature on home page"
          hint="Only one event can be featured. Turning this on un-features the current one."
          value={draft.isFeatured}
          onChange={(v) => set("isFeatured", v)}
        />
      </Section>

      <Section title="Descriptions">
        <Field label="Short description" hint="Shown on the event card and the home hero.">
          <input value={draft.shortDescription} onChange={(e) => set("shortDescription", e.target.value)} style={fieldInput} maxLength={160} />
          <div style={{ textAlign: "right", marginTop: "4px" }}>
            <CharCount value={draft.shortDescription} max={140} />
          </div>
        </Field>
        <Field label="About" hint="The long description on the event page.">
          <textarea value={draft.description} onChange={(e) => set("description", e.target.value)} rows={6} style={{ ...fieldInput, resize: "vertical" }} />
        </Field>
      </Section>

      <Section title="Date and time">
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
            <Field label="Starts">
              <input type="datetime-local" value={draft.startsAt} onChange={(e) => set("startsAt", e.target.value)} style={fieldInput} />
            </Field>
          </Col>
          <Col>
            <Field label="Ends at" hint="Bouncer access expires 6 hours after this.">
              <input type="datetime-local" value={draft.endsAt} onChange={(e) => set("endsAt", e.target.value)} style={fieldInput} />
            </Field>
          </Col>
        </Row>
      </Section>

      <SaveBar dirty={dirty} saving={saving} error={error} onSave={onSave} onReset={() => { reset(); setError(""); }} />
    </div>
  );
}
