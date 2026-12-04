"use client";

import { SaveBar, Section, useEventDraft } from "../form";
import { ImageUpload } from "../ImageUpload";
import { useSave } from "./save";
import type { TabProps } from "./types";

/** Posters ("gig creative"). Past sets are managed on their own page (/admin/sets). */
export function MediaTab({ event, onSaved, notify }: TabProps) {
  const { draft, set, changed, dirty, reset } = useEventDraft({
    backgroundImageUrl: event.backgroundImageUrl,
    ticketVisualUrl: event.ticketVisualUrl,
  });
  const { save, saving, error, setError } = useSave(event.id, onSaved, notify);

  const onSave = () => save(Object.fromEntries(changed.map((k) => [k, draft[k as keyof typeof draft]])));

  return (
    <div>
      <Section title="Portrait poster" hint="1080 × 1351. Event page header, home page card and checkout.">
        <ImageUpload label="Portrait poster" value={draft.backgroundImageUrl} onChange={(v) => set("backgroundImageUrl", v)} />
      </Section>
      <Section title="Landscape poster" hint="3120 × 1200 (2.6 : 1). Top of the customer's ticket page.">
        <ImageUpload label="Landscape poster" value={draft.ticketVisualUrl} onChange={(v) => set("ticketVisualUrl", v)} />
      </Section>
      <SaveBar dirty={dirty} saving={saving} error={error} onSave={onSave} onReset={() => { reset(); setError(""); }} />
    </div>
  );
}
