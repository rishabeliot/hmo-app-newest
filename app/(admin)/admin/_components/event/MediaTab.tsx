"use client";

import { Field, SaveBar, Section, Select, useEventDraft } from "../form";
import { ImageUpload } from "../ImageUpload";
import { useSave } from "./save";
import type { AdminEvent, TabProps } from "./types";

export const TREATMENTS: { value: AdminEvent["artworkTreatment"]; label: string }[] = [
  { value: "original", label: "Original image" },
  { value: "grain", label: "Grain" },
  { value: "halftone", label: "Halftone" },
  { value: "heatmap", label: "Heatmap" },
  { value: "dithering", label: "Dithering" },
];

export function MediaTab({ event, onSaved, notify }: TabProps) {
  const { draft, set, changed, dirty, reset } = useEventDraft({
    backgroundImageUrl: event.backgroundImageUrl,
    heroMobileImageUrl: event.heroMobileImageUrl,
    artworkTreatment: event.artworkTreatment,
    ticketVisualUrl: event.ticketVisualUrl,
  });
  const { save, saving, error, setError } = useSave(event.id, onSaved, notify);
  const onSave = () => save(Object.fromEntries(changed.map((k) => [k, draft[k as keyof typeof draft]])));

  return (
    <div>
      <Section title="Hero artwork" hint="Used on the home hero and the event page header.">
        <Field label="Hero artwork">
          <ImageUpload label="Hero artwork" value={draft.backgroundImageUrl} onChange={(v) => set("backgroundImageUrl", v)} />
        </Field>
        <Field label="Mobile crop (optional)" hint="Used on phones instead of the hero artwork, if set.">
          <ImageUpload label="Mobile hero" value={draft.heroMobileImageUrl} onChange={(v) => set("heroMobileImageUrl", v)} />
        </Field>
        <Field label="Artwork treatment">
          <Select value={draft.artworkTreatment} onChange={(v) => set("artworkTreatment", v)} options={TREATMENTS} />
        </Field>
      </Section>
      <Section title="Ticket / confirmation visual" hint="Optional image on the ticket and confirmation.">
        <ImageUpload label="Ticket visual" value={draft.ticketVisualUrl} onChange={(v) => set("ticketVisualUrl", v)} />
      </Section>
      <SaveBar dirty={dirty} saving={saving} error={error} onSave={onSave} onReset={() => { reset(); setError(""); }} />
    </div>
  );
}
