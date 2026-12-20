"use client";

import { Col, Field, fieldInput, fromLocal, Row, SaveBar, Section, toLocalDate, toLocalDateTime, ToggleRow, useEventDraft } from "../form";
import { muted } from "../ui";
import { useSave } from "./save";
import type { TabProps } from "./types";

const slugify = (t: string) =>
  t.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 100) || "event";

/**
 * Details tab: title, slug, about, dates, and "Feature on home page". Publishing is the
 * master switch in the console header (PublishControl); events start as drafts.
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


  return (
    <div>
      <Section title="Home page">
        <ToggleRow
          label="Feature on home page"
          hint="Only matters when more than one event is coming up: the featured one gets the big card on the home page (otherwise it's the soonest). Turning this on un-features the current one. Publishing is the switch at the top."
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

    </div>
  );
}
