"use client";

import { formatRupees, orderTotals, passBreakdown, type FeeConfig } from "@/lib/pricing";
import { Col, Field, fieldInput, Row, SaveBar, Section, Select, useEventDraft } from "../form";
import { muted } from "../ui";
import { useSave } from "./save";
import type { TabProps } from "./types";

const pctToBp = (v: string) => Math.round(Number(v) * 100);
const bpToPct = (bp: number) => String(bp / 100);

export function FeesTab({ event, onSaved, notify }: TabProps) {
  const { draft, set, changed, dirty, reset } = useEventDraft({
    feeType: event.feeType,
    feeValue: event.feeType === "flat" ? String(event.feeValue / 100) : bpToPct(event.feeValue),
    feeApplies: event.feeApplies,
    gstRate: bpToPct(event.gstRateBp),
    gstAppliesTo: event.gstAppliesTo,
    priceDisplay: event.priceDisplay,
  });
  const { save, saving, error, setError } = useSave(event.id, onSaved, notify);

  const feeValueNum = Number(draft.feeValue || 0);
  const cfg: FeeConfig = {
    feeType: draft.feeType,
    feeValue: draft.feeType === "flat" ? Math.round(feeValueNum * 100) : pctToBp(draft.feeValue || "0"),
    feeApplies: draft.feeApplies,
    gstRateBp: pctToBp(draft.gstRate || "0"),
    gstAppliesTo: draft.gstAppliesTo,
    priceDisplay: draft.priceDisplay,
  };
  const valid = Number.isFinite(feeValueNum) && feeValueNum >= 0 && Number.isFinite(Number(draft.gstRate || 0));

  function onSave() {
    if (!valid) return setError("Enter valid numbers");
    const patch: Record<string, unknown> = {};
    if (changed.some((k) => k === "feeType" || k === "feeValue")) {
      patch.feeType = cfg.feeType;
      patch.feeValue = cfg.feeType === "none" ? 0 : cfg.feeValue;
    }
    if (changed.includes("feeApplies")) patch.feeApplies = cfg.feeApplies;
    if (changed.includes("gstRate")) patch.gstRateBp = cfg.gstRateBp;
    if (changed.includes("gstAppliesTo")) patch.gstAppliesTo = cfg.gstAppliesTo;
    if (changed.includes("priceDisplay")) patch.priceDisplay = cfg.priceDisplay;
    save(patch, "Fees saved");
  }

  const examplePrice = 180000;
  const pass = passBreakdown(examplePrice, cfg);
  const order = orderTotals([{ unitPricePaise: examplePrice, passes: 2 }], cfg);

  return (
    <div>
      <Section title="Convenience fee">
        <Row>
          <Col>
            <Field label="Fee">
              <Select
                value={draft.feeType}
                onChange={(v) => set("feeType", v)}
                options={[
                  { value: "none", label: "No fee" },
                  { value: "flat", label: "Flat amount (₹)" },
                  { value: "percent", label: "Percentage of ticket price" },
                ]}
              />
            </Field>
          </Col>
          {draft.feeType !== "none" && (
            <Col>
              <Field label={draft.feeType === "flat" ? "Amount (₹)" : "Percentage (%)"}>
                <input inputMode="decimal" value={draft.feeValue} onChange={(e) => set("feeValue", e.target.value)} style={fieldInput} />
              </Field>
            </Col>
          )}
          {draft.feeType !== "none" && (
            <Col>
              <Field label="Charged">
                <Select
                  value={draft.feeApplies}
                  onChange={(v) => set("feeApplies", v)}
                  options={[
                    { value: "per_pass", label: "Per pass" },
                    { value: "per_order", label: "Once per order" },
                  ]}
                />
              </Field>
            </Col>
          )}
        </Row>
      </Section>
      <Section title="GST">
        <Row>
          <Col>
            <Field label="GST rate (%)" hint="0 for none.">
              <input inputMode="decimal" value={draft.gstRate} onChange={(e) => set("gstRate", e.target.value)} style={fieldInput} />
            </Field>
          </Col>
          <Col>
            <Field label="GST applies to">
              <Select
                value={draft.gstAppliesTo}
                onChange={(v) => set("gstAppliesTo", v)}
                options={[
                  { value: "fee", label: "The fee only" },
                  { value: "ticket_and_fee", label: "Ticket + fee" },
                ]}
              />
            </Field>
          </Col>
        </Row>
      </Section>
      <Section title="How prices are shown">
        <Select
          value={draft.priceDisplay}
          onChange={(v) => set("priceDisplay", v)}
          options={[
            { value: "separate", label: "Show fees and GST separately" },
            { value: "included", label: "Include them in the displayed price" },
          ]}
        />
        {draft.feeApplies === "per_order" && draft.feeType !== "none" && (
          <p style={{ ...muted, fontSize: "12px", margin: "8px 0 0" }}>A once-per-order fee is always shown as its own line at checkout.</p>
        )}
      </Section>
      <Section title="Example">
        <p style={{ ...muted, margin: "0 0 6px" }}>
          A {formatRupees(examplePrice)} pass is shown as <strong style={{ color: "#fff" }}>{formatRupees(pass.display)}</strong>
          {draft.priceDisplay === "separate" && (pass.fee > 0 || pass.gst > 0) ? ` + ${formatRupees(pass.fee + pass.gst)} fees & GST` : ""}.
        </p>
        <p style={{ ...muted, margin: 0 }}>
          Buying 2: tickets {formatRupees(order.subtotal)} · fees {formatRupees(order.fee)} · GST {formatRupees(order.gst)} ·{" "}
          <strong style={{ color: "#fff" }}>total {formatRupees(order.total)}</strong>
        </p>
      </Section>
      <SaveBar dirty={dirty} saving={saving} error={error} onSave={onSave} onReset={() => { reset(); setError(""); }} />
    </div>
  );
}
