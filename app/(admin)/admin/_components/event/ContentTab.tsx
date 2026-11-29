"use client";

import type { ReactNode } from "react";
import { Col, Field, fieldInput, Row, SaveBar, Section, useEventDraft } from "../form";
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

type ThingItem = { text: string };

export function ContentTab({ event, onSaved, notify }: TabProps) {
  const { draft, set, changed, dirty, reset } = useEventDraft({
    lineup: event.lineup ?? [],
    thingsToKnow: (event.thingsToKnow ?? []).map((text) => ({ text })) as ThingItem[],
    faqs: event.faqs ?? [],
    ageLimit: event.ageLimit ?? "",
    dressCode: event.dressCode ?? "",
    terms: event.terms ?? "",
  });
  const { save, saving, error, setError } = useSave(event.id, onSaved, notify);

  function onSave() {
    const patch: Record<string, unknown> = {};
    for (const k of changed) {
      if (k === "thingsToKnow") patch.thingsToKnow = draft.thingsToKnow.map((t) => t.text.trim()).filter(Boolean);
      else if (k === "lineup")
        patch.lineup = draft.lineup
          .filter((l) => l.name?.trim())
          .map((l) => ({ name: l.name.trim(), role: l.role || null, setTime: l.setTime || null, link: l.link || null }));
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
          blank={{ name: "", role: "", setTime: "", link: "" }}
          addLabel="Add artist"
          empty="No artists yet."
          render={(a, update) => (
            <Row>
              <Col>
                <Field label="Name *">
                  <input value={a.name} onChange={(e) => update({ name: e.target.value })} style={fieldInput} />
                </Field>
              </Col>
              <Col>
                <Field label="Role / set label">
                  <input value={a.role ?? ""} onChange={(e) => update({ role: e.target.value })} style={fieldInput} placeholder="e.g. Closing set" />
                </Field>
              </Col>
              <Col min={120}>
                <Field label="Set time">
                  <input value={a.setTime ?? ""} onChange={(e) => update({ setTime: e.target.value })} style={fieldInput} placeholder="e.g. 10 PM" />
                </Field>
              </Col>
              <Col>
                <Field label="Link">
                  <input type="url" value={a.link ?? ""} onChange={(e) => update({ link: e.target.value })} style={fieldInput} placeholder="https://…" />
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
              <input value={draft.ageLimit} onChange={(e) => set("ageLimit", e.target.value)} style={fieldInput} placeholder="e.g. 18+" />
            </Field>
          </Col>
          <Col>
            <Field label="Dress code">
              <input value={draft.dressCode} onChange={(e) => set("dressCode", e.target.value)} style={fieldInput} />
            </Field>
          </Col>
        </Row>
      </Section>

      <Section title="Things to know">
        <ListEditor<ThingItem>
          items={draft.thingsToKnow}
          onChange={(v) => set("thingsToKnow", v)}
          blank={{ text: "" }}
          addLabel="Add point"
          empty="No points yet."
          render={(t, update) => <input value={t.text} onChange={(e) => update({ text: e.target.value })} style={{ ...fieldInput, marginBottom: "8px" }} placeholder="e.g. Government ID required" />}
        />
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
                <input value={f.question} onChange={(e) => update({ question: e.target.value })} style={fieldInput} />
              </Field>
              <Field label="Answer">
                <textarea value={f.answer} onChange={(e) => update({ answer: e.target.value })} rows={2} style={{ ...fieldInput, resize: "vertical" }} />
              </Field>
            </>
          )}
        />
      </Section>

      <Section title="Event terms" hint="Leave empty to use the standard HMO terms.">
        <textarea value={draft.terms} onChange={(e) => set("terms", e.target.value)} rows={5} style={{ ...fieldInput, resize: "vertical" }} />
      </Section>

      <SaveBar dirty={dirty} saving={saving} error={error} onSave={onSave} onReset={() => { reset(); setError(""); }} />
    </div>
  );
}
