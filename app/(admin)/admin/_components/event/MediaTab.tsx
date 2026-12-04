"use client";

import { Field, fieldInput, SaveBar, Section, useEventDraft } from "../form";
import { ImageUpload } from "../ImageUpload";
import { useSave } from "./save";
import type { TabProps } from "./types";

/** Posters ("gig creative") and the YouTube link for the full set. */
export function MediaTab({ event, onSaved, notify }: TabProps) {
  const { draft, set, changed, dirty, reset } = useEventDraft({
    backgroundImageUrl: event.backgroundImageUrl,
    ticketVisualUrl: event.ticketVisualUrl,
    youtubeUrl: event.youtubeUrl ?? "",
  });
  const { save, saving, error, setError } = useSave(event.id, onSaved, notify);

  function onSave() {
    const patch: Record<string, unknown> = {};
    for (const k of changed) {
      const v = draft[k as keyof typeof draft];
      patch[k] = k === "youtubeUrl" ? (String(v).trim() || null) : v;
    }
    save(patch);
  }

  return (
    <div>
      <Section title="Portrait poster" hint="1080 × 1351. Event page header, home page card and checkout.">
        <ImageUpload label="Portrait poster" value={draft.backgroundImageUrl} onChange={(v) => set("backgroundImageUrl", v)} />
      </Section>
      <Section title="Landscape poster" hint="3120 × 1200 (2.6 : 1). Top of the customer's ticket page.">
        <ImageUpload label="Landscape poster" value={draft.ticketVisualUrl} onChange={(v) => set("ticketVisualUrl", v)} />
      </Section>
      <Section title="Full set" hint="After the event: the YouTube video shown under Past events. The thumbnail comes from YouTube.">
        <Field label="YouTube link">
          <input
            type="url"
            value={draft.youtubeUrl}
            onChange={(e) => set("youtubeUrl", e.target.value)}
            style={fieldInput}
            placeholder="https://www.youtube.com/watch?v=…"
          />
        </Field>
      </Section>
      <SaveBar dirty={dirty} saving={saving} error={error} onSave={onSave} onReset={() => { reset(); setError(""); }} />
    </div>
  );
}
