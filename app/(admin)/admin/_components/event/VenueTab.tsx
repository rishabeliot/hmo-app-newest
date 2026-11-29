"use client";

import { Col, Field, fieldInput, Row, SaveBar, Section, useEventDraft } from "../form";
import { useSave } from "./save";
import type { TabProps } from "./types";

export function VenueTab({ event, onSaved, notify }: TabProps) {
  const { draft, set, changed, dirty, reset } = useEventDraft({
    venue: event.venue ?? "",
    location: event.location ?? "",
    address: event.address ?? "",
    city: event.city ?? "",
    mapsUrl: event.mapsUrl ?? "",
  });
  const { save, saving, error, setError } = useSave(event.id, onSaved, notify);
  const onSave = () => save(Object.fromEntries(changed.map((k) => [k, draft[k as keyof typeof draft] || null])));

  return (
    <div>
      <Section title="Venue" hint="Every field is optional. Empty fields are hidden from customers.">
        <Field label="Venue name">
          <input value={draft.venue} onChange={(e) => set("venue", e.target.value)} style={fieldInput} placeholder="e.g. Concept01" />
        </Field>
        <Row>
          <Col>
            <Field label="Area / location">
              <input value={draft.location} onChange={(e) => set("location", e.target.value)} style={fieldInput} placeholder="e.g. Koramangala, Bengaluru" />
            </Field>
          </Col>
          <Col>
            <Field label="City">
              <input value={draft.city} onChange={(e) => set("city", e.target.value)} style={fieldInput} placeholder="e.g. Bengaluru" />
            </Field>
          </Col>
        </Row>
        <Field label="Full address">
          <textarea value={draft.address} onChange={(e) => set("address", e.target.value)} rows={2} style={{ ...fieldInput, resize: "vertical" }} />
        </Field>
        <Field label="Maps URL">
          <input type="url" value={draft.mapsUrl} onChange={(e) => set("mapsUrl", e.target.value)} style={fieldInput} placeholder="https://maps.google.com/…" />
        </Field>
      </Section>
      <SaveBar dirty={dirty} saving={saving} error={error} onSave={onSave} onReset={() => { reset(); setError(""); }} />
    </div>
  );
}
