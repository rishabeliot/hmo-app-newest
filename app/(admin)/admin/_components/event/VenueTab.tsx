"use client";

import { Col, Field, fieldInput, Row, SaveBar, Section, SuggestInput, useEventDraft, useSuggestions } from "../form";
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
  const sug = useSuggestions();
  const onSave = () => save(Object.fromEntries(changed.map((k) => [k, draft[k as keyof typeof draft] || null])));

  return (
    <div>
      <Section title="Venue" hint="Every field is optional. Empty fields are hidden from customers.">
        <Field label="Venue name">
          <SuggestInput value={draft.venue} onChange={(v) => set("venue", v)} options={sug?.venues} placeholder="e.g. Concept01" />
        </Field>
        <Row>
          <Col>
            <Field label="Area / location">
              <SuggestInput value={draft.location} onChange={(v) => set("location", v)} options={sug?.locations} placeholder="e.g. Koramangala, Bengaluru" />
            </Field>
          </Col>
          <Col>
            <Field label="City">
              <SuggestInput value={draft.city} onChange={(v) => set("city", v)} options={sug?.cities} placeholder="e.g. Bengaluru" />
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
