"use client";

import type { ReactNode } from "react";
import { Col, Field, fieldInput, Row, SaveBar, Section, SuggestInput, useEventDraft, useSuggestions } from "../form";
import { ghostButton, muted } from "../ui";
import { useSave } from "./save";
import type { FaqItem, LineupItem, TabProps } from "./types";

/** Generic ordered-list editor: move up/down, remove, add. Order is the display order. */
function ListEditor<T>({
  items,
  onChange,
  blank,
  render,
  addLabel,
  empty,
}: {
  items: T[];
  onChange: (items: T[]) => void;
  blank: T;
  render: (item: T, update: (patch: Partial<T>) => void, index: number) => ReactNode;
  addLabel: string;
  empty: string;
}) {
  const move = (i: number, d: -1 | 1) => {
    const next = [...items];
    [next[i], next[i + d]] = [next[i + d], next[i]];
    onChange(next);
  };
  const small = { ...ghostButton, minHeight: "36px", minWidth: "36px", padding: "0 8px" };
  return (
    <div>
      {items.length === 0 && <p style={{ ...muted, fontSize: "13px", margin: "0 0 12px" }}>{empty}</p>}
      {items.map((item, i) => (
        <div key={i} style={{ border: "1px solid rgba(255,255,255,0.1)", borderRadius: "12px", padding: "12px", marginBottom: "10px" }}>
          {render(item, (patch) => onChange(items.map((x, j) => (j === i ? { ...x, ...patch } : x))), i)}
          <div style={{ display: "flex", gap: "6px", justifyContent: "flex-end" }}>
            <button type="button" aria-label="Move up" disabled={i === 0} onClick={() => move(i, -1)} style={{ ...small, opacity: i === 0 ? 0.3 : 1 }}>
              ↑
            </button>
            <button type="button" aria-label="Move down" disabled={i === items.length - 1} onClick={() => move(i, 1)} style={{ ...small, opacity: i === items.length - 1 ? 0.3 : 1 }}>
              ↓
            </button>
            <button type="button" onClick={() => onChange(items.filter((_, j) => j !== i))} style={{ ...small, color: "#f87171" }}>
              Remove
            </button>
          </div>
        </div>
      ))}
      <button type="button" onClick={() => onChange([...items, blank])} style={ghostButton}>
        + {addLabel}
      </button>
    </div>
  );
}

export function ContentTab({ event, onSaved, notify }: TabProps) {
  const { draft, set, changed, dirty, reset } = useEventDraft({
    lineup: event.lineup ?? [],
    faqs: event.faqs ?? [],
    ageLimit: event.ageLimit ?? "",
    terms: event.terms ?? "",
  });
  const { save, saving, error, setError } = useSave(event.id, onSaved, notify);
  const sug = useSuggestions();

  function onSave() {
    const patch: Record<string, unknown> = {};
    for (const k of changed) {
      if (k === "lineup")
        patch.lineup = draft.lineup
          .filter((l) => l.name?.trim())
          .map((l) => ({ name: l.name.trim(), setTime: l.setTime?.trim() || null }));
      else if (k === "faqs") patch.faqs = draft.faqs.filter((f) => f.question.trim() || f.answer.trim());
      else patch[k] = (draft[k as keyof typeof draft] as string) || null;
    }
    save(patch);
  }

  return (
    <div>
      <p style={{ ...muted, fontSize: "13px", marginTop: 0 }}>Everything here is optional. A section is hidden on the event page when it&apos;s empty.</p>
      <Section title="Lineup">
        <ListEditor<LineupItem>
          items={draft.lineup}
          onChange={(v) => set("lineup", v)}
          blank={{ name: "", setTime: "" }}
          addLabel="Add artist"
          empty="No artists yet."
          render={(a, update) => (
            <Row>
              <Col>
                <Field label="Name *">
                  <SuggestInput value={a.name} onChange={(v) => update({ name: v })} options={sug?.artists} placeholder="Pick or type an artist" />
                </Field>
              </Col>
              <Col min={120}>
                <Field label="Set time">
                  <SuggestInput value={a.setTime ?? ""} onChange={(v) => update({ setTime: v })} options={sug?.setTimes} placeholder="e.g. 10:00 – 11:30" />
                </Field>
              </Col>
            </Row>
          )}
        />
      </Section>

      <Section title="Entry details">
        <Row>
          <Col>
            <Field label="Age limit">
              <SuggestInput value={draft.ageLimit} onChange={(v) => set("ageLimit", v)} options={sug?.ageLimits} placeholder="e.g. 21+" />
            </Field>
          </Col>
        </Row>
      </Section>

      <Section title="FAQs">
        <ListEditor<FaqItem>
          items={draft.faqs}
          onChange={(v) => set("faqs", v)}
          blank={{ question: "", answer: "" }}
          addLabel="Add FAQ"
          empty="No FAQs yet."
          render={(f, update) => (
            <>
              <Field label="Question">
                <SuggestInput
                  value={f.question}
                  onChange={(v) => {
                    // Picking a past question fills its answer (only if the answer is still empty)
                    const past = sug?.faqAnswers?.[v.trim()];
                    update(past && !f.answer.trim() ? { question: v, answer: past } : { question: v });
                  }}
                  options={sug?.faqQuestions}
                  placeholder="Pick a past question or type a new one"
                />
              </Field>
              <Field label="Answer">
                <textarea value={f.answer} onChange={(e) => update({ answer: e.target.value })} rows={2} style={{ ...fieldInput, resize: "vertical" }} />
              </Field>
            </>
          )}
        />
      </Section>

      <Section title="Event terms" hint="Shown in the Event terms sheet. Leave empty to use the standard HMO terms. Separate paragraphs with a blank line.">
        <textarea value={draft.terms} onChange={(e) => set("terms", e.target.value)} rows={8} style={{ ...fieldInput, resize: "vertical" }} />
      </Section>

      <SaveBar dirty={dirty} saving={saving} error={error} onSave={onSave} onReset={() => { reset(); setError(""); }} />
    </div>
  );
}
