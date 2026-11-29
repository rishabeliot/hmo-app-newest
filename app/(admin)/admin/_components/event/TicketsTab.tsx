"use client";

import { useCallback, useEffect, useState } from "react";
import { formatRupees } from "@/lib/pricing";
import { adminFetch, errorMessage } from "../api";
import {
  Col,
  Field,
  fieldInput,
  fromLocal,
  intOrNull,
  paiseToRupees,
  rupeesToPaise,
  Row,
  SaveBar,
  Section,
  Select,
  toLocalDateTime,
  ToggleRow,
  useEventDraft,
} from "../form";
import { errorText, formatDateTime, ghostButton, muted, primaryButton } from "../ui";
import { useSave } from "./save";
import type { TabProps } from "./types";

type Option = {
  id: string;
  phaseId: string;
  name: string;
  description: string | null;
  peoplePerPass: number;
  pricePaise: number;
  quantity: number | null;
  entryFrom: string | null;
  entryUntil: string | null;
  minPerOrder: number | null;
  maxPerOrder: number | null;
  sortOrder: number;
  visibility: "visible" | "hidden";
  status: "open" | "closed";
  sold: number;
  remaining: number | null;
  state: "open" | "closed" | "sold_out" | "unavailable" | "hidden";
  customerPrice: { price: number; fee: number; gst: number; total: number; display: number };
};
type Phase = {
  id: string;
  name: string;
  sortOrder: number;
  startsAt: string | null;
  endsAt: string | null;
  status: "open" | "closed";
  passCap: number | null;
  autoOpenNext: boolean;
  sold: number;
  state: "open" | "closed" | "not_started" | "ended" | "sold_out";
  options: Option[];
};
type Ticketing = {
  state: string;
  peopleSold: number;
  capacity: number | null;
  capacityRemaining: number | null;
  fewLeft: boolean;
  startingPrice: number | null;
  phases: Phase[];
};

const EVENT_STATE: Record<string, [string, string]> = {
  on_sale: ["On sale", "#4ade80"],
  draft: ["Draft — not visible to customers", "rgba(255,255,255,0.6)"],
  closed: ["Sales closed (manual switch)", "#f87171"],
  not_started: ["Sales not open yet", "#facc15"],
  sales_ended: ["Sales window has closed", "#f87171"],
  sold_out: ["Sold out", "#f87171"],
  ended: ["Event has ended", "rgba(255,255,255,0.6)"],
};
const PHASE_STATE: Record<Phase["state"], [string, string]> = {
  open: ["Selling", "#4ade80"],
  closed: ["Sales closed", "#f87171"],
  not_started: ["Not started", "#facc15"],
  ended: ["Ended", "rgba(255,255,255,0.6)"],
  sold_out: ["Sold out", "#f87171"],
};
const OPTION_STATE: Record<Option["state"], [string, string]> = {
  open: ["On sale", "#4ade80"],
  closed: ["Closed", "rgba(255,255,255,0.6)"],
  sold_out: ["Sold out", "#f87171"],
  unavailable: ["Phase not open", "#facc15"],
  hidden: ["Hidden", "rgba(255,255,255,0.6)"],
};

function Badge({ label, color }: { label: string; color: string }) {
  return (
    <span style={{ fontSize: "11px", padding: "2px 8px", borderRadius: "99px", border: `1px solid ${color}`, color, whiteSpace: "nowrap", fontFamily: "var(--font-dm-sans)" }}>
      {label}
    </span>
  );
}

const small = { ...ghostButton, minHeight: "36px", padding: "0 10px", fontSize: "12px" };

export function TicketsTab({ event, onSaved, notify }: TabProps) {
  const [data, setData] = useState<Ticketing | null>(null);
  const [loadError, setLoadError] = useState("");
  const [editing, setEditing] = useState<string | null>(null); // "phase:<id>", "option:<id>", "new-option:<phaseId>", "new-phase"

  const load = useCallback(
    () =>
      adminFetch<Ticketing>(`/api/admin/events/${event.id}/ticketing`)
        .then((d) => {
          setData(d);
          setLoadError("");
        })
        .catch((e) => setLoadError(errorMessage(e))),
    [event.id]
  );
  useEffect(() => {
    load();
  }, [load]);

  async function mutate(path: string, method: string, json: unknown, ok: string) {
    try {
      await adminFetch(path, { method, json });
      if (ok) notify(ok);
      setEditing(null);
      await load();
      return true;
    } catch (e) {
      notify(errorMessage(e));
      return false;
    }
  }

  return (
    <div>
      <SalesSettings event={event} onSaved={(e) => { onSaved(e); load(); }} notify={notify} />

      {loadError && <p style={errorText}>{loadError}</p>}
      {data && (
        <Section title="Right now">
          <div style={{ display: "flex", flexWrap: "wrap", gap: "16px", alignItems: "center", fontFamily: "var(--font-dm-sans)", fontSize: "14px", color: "#fff" }}>
            <Badge label={EVENT_STATE[data.state]?.[0] ?? data.state} color={EVENT_STATE[data.state]?.[1] ?? "#fff"} />
            <span>
              {data.peopleSold} people booked{data.capacity != null ? ` of ${data.capacity}` : ""}
            </span>
            {data.fewLeft && <Badge label="Few left" color="#facc15" />}
            <span style={muted}>Price shown to customers: {data.startingPrice != null ? `${formatRupees(data.startingPrice)} onwards` : "nothing on sale"}</span>
          </div>
        </Section>
      )}

      {data?.phases.map((p, i) => (
        <PhaseCard
          key={p.id}
          phase={p}
          first={i === 0}
          last={i === data.phases.length - 1}
          neighbours={data.phases}
          editing={editing}
          setEditing={setEditing}
          mutate={mutate}
          eventId={event.id}
        />
      ))}

      {editing === "new-phase" ? (
        <PhaseForm
          onCancel={() => setEditing(null)}
          onSubmit={(body) => mutate(`/api/admin/events/${event.id}/phases`, "POST", body, "Phase added")}
        />
      ) : (
        <button type="button" onClick={() => setEditing("new-phase")} style={{ ...ghostButton, marginBottom: "16px" }}>
          + Add phase
        </button>
      )}
      {data && data.phases.length === 0 && (
        <p style={{ ...muted, fontSize: "13px" }}>Add a phase (e.g. &quot;Early bird&quot;), then add ticket options to it.</p>
      )}
    </div>
  );
}

function SalesSettings({ event, onSaved, notify }: TabProps) {
  const { draft, set, changed, dirty, reset } = useEventDraft({
    salesOpenAt: toLocalDateTime(event.salesOpenAt),
    salesCloseAt: toLocalDateTime(event.salesCloseAt),
    isTicketingClosed: event.isTicketingClosed,
    capacity: event.capacity == null ? "" : String(event.capacity),
    fewLeftThreshold: event.fewLeftThreshold == null ? "" : String(event.fewLeftThreshold),
  });
  const { save, saving, error, setError } = useSave(event.id, onSaved, notify);

  function onSave() {
    const patch: Record<string, unknown> = {};
    for (const k of changed) {
      const v = draft[k as keyof typeof draft];
      if (k === "salesOpenAt" || k === "salesCloseAt") patch[k] = fromLocal(v as string);
      else if (k === "capacity" || k === "fewLeftThreshold") {
        const n = intOrNull(v as string);
        if (Number.isNaN(n)) return setError("Capacity and the few-left threshold must be whole numbers");
        patch[k] = n;
      } else patch[k] = v;
    }
    save(patch, "Sales settings saved");
  }

  return (
    <Section title="Sales settings">
      <ToggleRow
        label="Close all ticket sales"
        hint="Overrides everything below while on."
        value={draft.isTicketingClosed}
        onChange={(v) => set("isTicketingClosed", v)}
      />
      <Row>
        <Col>
          <Field label="Sales open at" hint="Empty = open now.">
            <input type="datetime-local" value={draft.salesOpenAt} onChange={(e) => set("salesOpenAt", e.target.value)} style={fieldInput} />
          </Field>
        </Col>
        <Col>
          <Field label="Sales close at" hint="Empty = until the event.">
            <input type="datetime-local" value={draft.salesCloseAt} onChange={(e) => set("salesCloseAt", e.target.value)} style={fieldInput} />
          </Field>
        </Col>
      </Row>
      <Row>
        <Col>
          <Field label="Total capacity (people)" hint="Sales stop when reached. Empty = no limit.">
            <input inputMode="numeric" value={draft.capacity} onChange={(e) => set("capacity", e.target.value)} style={fieldInput} />
          </Field>
        </Col>
        <Col>
          <Field label='"Few left" when this many places or fewer remain'>
            <input inputMode="numeric" value={draft.fewLeftThreshold} onChange={(e) => set("fewLeftThreshold", e.target.value)} style={fieldInput} />
          </Field>
        </Col>
      </Row>
      <SaveBar dirty={dirty} saving={saving} error={error} onSave={onSave} onReset={() => { reset(); setError(""); }} />
    </Section>
  );
}

type Mutate = (path: string, method: string, json: unknown, ok: string) => Promise<boolean>;

function PhaseCard(props: {
  phase: Phase;
  first: boolean;
  last: boolean;
  neighbours: Phase[];
  editing: string | null;
  setEditing: (v: string | null) => void;
  mutate: Mutate;
  eventId: string;
}) {
  const { phase: p, first, last, neighbours, editing, setEditing, mutate } = props;
  const idx = neighbours.findIndex((x) => x.id === p.id);
  /** Renumber 0..n in the new order and save only the phases whose number changed. */
  const swap = async (d: -1 | 1) => {
    const order = [...neighbours];
    [order[idx], order[idx + d]] = [order[idx + d], order[idx]];
    const changedPhases = order.map((ph, i) => ({ ph, i })).filter(({ ph, i }) => ph.sortOrder !== i);
    for (let k = 0; k < changedPhases.length; k++) {
      const { ph, i } = changedPhases[k];
      const ok = await mutate(`/api/admin/phases/${ph.id}`, "PATCH", { sortOrder: i }, k === changedPhases.length - 1 ? "Phases reordered" : "");
      if (!ok) break;
    }
  };
  const [label, color] = PHASE_STATE[p.state];

  return (
    <Section
      title={p.name}
      actions={
        <div style={{ display: "flex", gap: "6px", flexWrap: "wrap", justifyContent: "flex-end" }}>
          <Badge label={label} color={color} />
        </div>
      }
    >
      {editing === `phase:${p.id}` ? (
        <PhaseForm
          initial={p}
          onCancel={() => setEditing(null)}
          onSubmit={(body) => mutate(`/api/admin/phases/${p.id}`, "PATCH", body, "Phase saved")}
        />
      ) : (
        <>
          <p style={{ ...muted, fontSize: "13px", margin: "0 0 12px" }}>
            {p.sold} passes sold{p.passCap != null ? ` of ${p.passCap}` : ""}
            {p.startsAt ? ` · from ${formatDateTime(p.startsAt)}` : ""}
            {p.endsAt ? ` · until ${formatDateTime(p.endsAt)}` : ""}
            {p.autoOpenNext ? " · opens the next phase when it sells out or ends" : ""}
          </p>
          <div style={{ display: "flex", gap: "6px", flexWrap: "wrap", marginBottom: "12px" }}>
            <button type="button" style={small} onClick={() => setEditing(`phase:${p.id}`)}>
              Edit phase
            </button>
            <button
              type="button"
              onClick={() =>
                (p.status === "closed" || confirm(`Stop selling every ticket in "${p.name}"?`)) &&
                mutate(`/api/admin/phases/${p.id}`, "PATCH", { status: p.status === "open" ? "closed" : "open" }, p.status === "open" ? "Phase sales closed" : "Phase sales opened")
              }
              style={{ ...small, color: p.status === "open" ? "#f87171" : "#4ade80" }}
            >
              {p.status === "open" ? "Close sales" : "Open sales"}
            </button>
            <button type="button" style={{ ...small, opacity: first ? 0.3 : 1 }} disabled={first} onClick={() => swap(-1)} aria-label="Move phase up">
              ↑
            </button>
            <button type="button" style={{ ...small, opacity: last ? 0.3 : 1 }} disabled={last} onClick={() => swap(1)} aria-label="Move phase down">
              ↓
            </button>
            <button
              type="button"
              style={{ ...small, color: "#f87171" }}
              onClick={() => confirm(`Delete phase "${p.name}" and its unsold options?`) && mutate(`/api/admin/phases/${p.id}`, "DELETE", undefined, "Phase deleted")}
            >
              Delete
            </button>
          </div>
        </>
      )}

      {p.options.map((o) =>
        editing === `option:${o.id}` ? (
          <OptionForm
            key={o.id}
            initial={o}
            onCancel={() => setEditing(null)}
            onSubmit={(body) => mutate(`/api/admin/options/${o.id}`, "PATCH", body, "Ticket option saved")}
          />
        ) : (
          <OptionRow key={o.id} option={o} phaseState={p.state} setEditing={setEditing} mutate={mutate} />
        )
      )}
      {p.options.length === 0 && <p style={{ ...muted, fontSize: "13px" }}>No ticket options in this phase yet.</p>}

      {editing === `new-option:${p.id}` ? (
        <OptionForm onCancel={() => setEditing(null)} onSubmit={(body) => mutate(`/api/admin/phases/${p.id}/options`, "POST", body, "Ticket option added")} />
      ) : (
        <button type="button" style={{ ...ghostButton, marginTop: "4px" }} onClick={() => setEditing(`new-option:${p.id}`)}>
          + Add ticket option
        </button>
      )}
    </Section>
  );
}

const PHASE_REASON: Record<Phase["state"], string> = {
  open: "Phase open",
  closed: "Phase closed — open the phase to sell",
  not_started: "Phase hasn't started",
  ended: "Phase has ended",
  sold_out: "Phase sold out",
};

function OptionRow({ option: o, phaseState, setEditing, mutate }: { option: Option; phaseState: Phase["state"]; setEditing: (v: string) => void; mutate: Mutate }) {
  const [label, color] = o.state === "unavailable" ? [PHASE_REASON[phaseState], "#facc15"] : OPTION_STATE[o.state];
  const cp = o.customerPrice;
  return (
    <div style={{ border: "1px solid rgba(255,255,255,0.1)", borderRadius: "12px", padding: "12px", marginBottom: "10px", fontFamily: "var(--font-dm-sans)" }}>
      <div style={{ display: "flex", gap: "8px", alignItems: "baseline", flexWrap: "wrap" }}>
        <strong style={{ color: "#fff", fontSize: "15px", flex: 1, minWidth: "160px" }}>{o.name}</strong>
        <Badge label={label} color={color} />
      </div>
      {o.description && <p style={{ ...muted, fontSize: "13px", margin: "4px 0 0" }}>{o.description}</p>}
      <p style={{ color: "rgba(255,255,255,0.85)", fontSize: "13px", margin: "8px 0 0" }}>
        {formatRupees(o.pricePaise)} per pass · {o.peoplePerPass === 1 ? "1 person" : `${o.peoplePerPass} people (group pass)`} · {o.sold} sold
        {o.quantity != null ? ` of ${o.quantity}` : ""}
        {o.remaining != null ? ` · ${o.remaining} left` : ""}
      </p>
      <p style={{ ...muted, fontSize: "12px", margin: "2px 0 0" }}>
        Customer sees {formatRupees(cp.display)}
        {cp.display !== cp.total ? ` + ${formatRupees(cp.total - cp.display)} fees & GST` : ""}
        {o.entryFrom || o.entryUntil ? ` · entry ${o.entryFrom ? `from ${formatDateTime(o.entryFrom)}` : ""} ${o.entryUntil ? `until ${formatDateTime(o.entryUntil)}` : ""}` : ""}
        {o.minPerOrder || o.maxPerOrder ? ` · ${o.minPerOrder ?? 1}–${o.maxPerOrder ?? "∞"} per order` : ""}
      </p>
      <div style={{ display: "flex", gap: "6px", flexWrap: "wrap", marginTop: "10px" }}>
        <button type="button" style={small} onClick={() => setEditing(`option:${o.id}`)}>
          Edit
        </button>
        <button
          type="button"
          style={small}
          onClick={() => mutate(`/api/admin/options/${o.id}`, "PATCH", { status: o.status === "open" ? "closed" : "open" }, o.status === "open" ? "Sales closed" : "Sales opened")}
        >
          {o.status === "open" ? "Close sales" : "Open sales"}
        </button>
        <button
          type="button"
          style={small}
          onClick={() => mutate(`/api/admin/options/${o.id}`, "PATCH", { visibility: o.visibility === "visible" ? "hidden" : "visible" }, o.visibility === "visible" ? "Hidden" : "Visible")}
        >
          {o.visibility === "visible" ? "Hide" : "Show"}
        </button>
        <button
          type="button"
          style={{ ...small, color: "#f87171" }}
          onClick={() => confirm(`Delete "${o.name}"?`) && mutate(`/api/admin/options/${o.id}`, "DELETE", undefined, "Deleted")}
        >
          Delete
        </button>
      </div>
    </div>
  );
}

function PhaseForm({ initial, onSubmit, onCancel }: { initial?: Phase; onSubmit: (b: Record<string, unknown>) => Promise<boolean>; onCancel: () => void }) {
  const [f, setF] = useState({
    name: initial?.name ?? "",
    startsAt: toLocalDateTime(initial?.startsAt),
    endsAt: toLocalDateTime(initial?.endsAt),
    status: initial?.status ?? "open",
    passCap: initial?.passCap == null ? "" : String(initial.passCap),
    autoOpenNext: initial?.autoOpenNext ?? false,
  });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function submit() {
    const cap = intOrNull(f.passCap);
    if (!f.name.trim()) return setError("Name is required");
    if (Number.isNaN(cap)) return setError("Cap must be a whole number");
    setBusy(true);
    await onSubmit({ name: f.name, startsAt: fromLocal(f.startsAt), endsAt: fromLocal(f.endsAt), status: f.status, passCap: cap, autoOpenNext: f.autoOpenNext });
    setBusy(false);
  }
  return (
    <div style={{ border: "1px solid rgba(255,255,255,0.2)", borderRadius: "12px", padding: "14px", marginBottom: "12px" }}>
      <Row>
        <Col>
          <Field label="Phase name *">
            <input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} style={fieldInput} placeholder="e.g. Early bird" />
          </Field>
        </Col>
        <Col>
          <Field label="Status">
            <Select value={f.status} onChange={(v) => setF({ ...f, status: v })} options={[{ value: "open", label: "Open" }, { value: "closed", label: "Closed" }]} />
          </Field>
        </Col>
      </Row>
      <Row>
        <Col>
          <Field label="Starts at (optional)">
            <input type="datetime-local" value={f.startsAt} onChange={(e) => setF({ ...f, startsAt: e.target.value })} style={fieldInput} />
          </Field>
        </Col>
        <Col>
          <Field label="Ends at (optional)">
            <input type="datetime-local" value={f.endsAt} onChange={(e) => setF({ ...f, endsAt: e.target.value })} style={fieldInput} />
          </Field>
        </Col>
        <Col>
          <Field label="Max passes in this phase (optional)">
            <input inputMode="numeric" value={f.passCap} onChange={(e) => setF({ ...f, passCap: e.target.value })} style={fieldInput} />
          </Field>
        </Col>
      </Row>
      <ToggleRow label="Auto-open the next phase when this one sells out or ends" value={f.autoOpenNext} onChange={(v) => setF({ ...f, autoOpenNext: v })} />
      {error && <p style={errorText}>{error}</p>}
      <div style={{ display: "flex", gap: "8px", marginTop: "8px" }}>
        <button type="button" onClick={submit} disabled={busy} style={primaryButton}>
          {busy ? "Saving…" : initial ? "Save phase" : "Add phase"}
        </button>
        <button type="button" onClick={onCancel} style={ghostButton}>
          Cancel
        </button>
      </div>
    </div>
  );
}

function OptionForm({ initial, onSubmit, onCancel }: { initial?: Option; onSubmit: (b: Record<string, unknown>) => Promise<boolean>; onCancel: () => void }) {
  const [f, setF] = useState({
    name: initial?.name ?? "",
    description: initial?.description ?? "",
    peoplePerPass: String(initial?.peoplePerPass ?? 1),
    price: paiseToRupees(initial?.pricePaise),
    quantity: initial?.quantity == null ? "" : String(initial.quantity),
    entryFrom: toLocalDateTime(initial?.entryFrom),
    entryUntil: toLocalDateTime(initial?.entryUntil),
    minPerOrder: initial?.minPerOrder == null ? "" : String(initial.minPerOrder),
    maxPerOrder: initial?.maxPerOrder == null ? "" : String(initial.maxPerOrder),
    visibility: initial?.visibility ?? "visible",
    status: initial?.status ?? "open",
  });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const upd = (patch: Partial<typeof f>) => setF({ ...f, ...patch });

  async function submit() {
    const price = rupeesToPaise(f.price);
    const ppp = intOrNull(f.peoplePerPass);
    const nums = [intOrNull(f.quantity), intOrNull(f.minPerOrder), intOrNull(f.maxPerOrder)];
    if (!f.name.trim()) return setError("Name is required");
    if (price == null || Number.isNaN(price) || price < 0) return setError("Enter a price");
    if (!ppp || Number.isNaN(ppp) || ppp < 1) return setError("People per pass must be 1 or more");
    if (nums.some((n) => Number.isNaN(n))) return setError("Quantity and per-order limits must be whole numbers");
    if (f.description.length > 120) return setError("Keep the short description to about two lines (120 characters)");
    setBusy(true);
    await onSubmit({
      name: f.name,
      description: f.description || null,
      peoplePerPass: ppp,
      pricePaise: price,
      quantity: nums[0],
      entryFrom: fromLocal(f.entryFrom),
      entryUntil: fromLocal(f.entryUntil),
      minPerOrder: nums[1],
      maxPerOrder: nums[2],
      visibility: f.visibility,
      status: f.status,
    });
    setBusy(false);
  }

  return (
    <div style={{ border: "1px solid rgba(255,255,255,0.2)", borderRadius: "12px", padding: "14px", marginBottom: "12px" }}>
      <Field label="Name *">
        <input value={f.name} onChange={(e) => upd({ name: e.target.value })} style={fieldInput} placeholder='e.g. "Entry before 6 PM", "Group of 3"' />
      </Field>
      <Field label="Short description" hint="Always shown to the customer. Max 2 lines.">
        <input value={f.description} onChange={(e) => upd({ description: e.target.value })} style={fieldInput} maxLength={200} />
      </Field>
      <Row>
        <Col min={120}>
          <Field label="People per pass" hint="1 = single, 2+ = group pass">
            <input inputMode="numeric" value={f.peoplePerPass} onChange={(e) => upd({ peoplePerPass: e.target.value })} style={fieldInput} />
          </Field>
        </Col>
        <Col min={120}>
          <Field label="Price per pass (₹) *">
            <input inputMode="decimal" value={f.price} onChange={(e) => upd({ price: e.target.value })} style={fieldInput} />
          </Field>
        </Col>
        <Col min={120}>
          <Field label="Passes available" hint="Empty = no limit">
            <input inputMode="numeric" value={f.quantity} onChange={(e) => upd({ quantity: e.target.value })} style={fieldInput} />
          </Field>
        </Col>
      </Row>
      <Row>
        <Col>
          <Field label="Entry valid from" hint="Stored now; the scanner will enforce it later.">
            <input type="datetime-local" value={f.entryFrom} onChange={(e) => upd({ entryFrom: e.target.value })} style={fieldInput} />
          </Field>
        </Col>
        <Col>
          <Field label="Entry valid until">
            <input type="datetime-local" value={f.entryUntil} onChange={(e) => upd({ entryUntil: e.target.value })} style={fieldInput} />
          </Field>
        </Col>
      </Row>
      <Row>
        <Col min={120}>
          <Field label="Min passes per order">
            <input inputMode="numeric" value={f.minPerOrder} onChange={(e) => upd({ minPerOrder: e.target.value })} style={fieldInput} placeholder="No limit" />
          </Field>
        </Col>
        <Col min={120}>
          <Field label="Max passes per order">
            <input inputMode="numeric" value={f.maxPerOrder} onChange={(e) => upd({ maxPerOrder: e.target.value })} style={fieldInput} placeholder="No limit" />
          </Field>
        </Col>
        <Col min={120}>
          <Field label="Visibility">
            <Select value={f.visibility} onChange={(v) => upd({ visibility: v })} options={[{ value: "visible", label: "Visible" }, { value: "hidden", label: "Hidden" }]} />
          </Field>
        </Col>
        <Col min={120}>
          <Field label="Status">
            <Select value={f.status} onChange={(v) => upd({ status: v })} options={[{ value: "open", label: "Open" }, { value: "closed", label: "Closed" }]} />
          </Field>
        </Col>
      </Row>
      {initial && initial.sold > 0 && (
        <p style={{ ...muted, fontSize: "12px" }}>
          {initial.sold} already sold. Changing the price or people per pass only affects new bookings.
        </p>
      )}
      {error && <p style={errorText}>{error}</p>}
      <div style={{ display: "flex", gap: "8px", marginTop: "8px" }}>
        <button type="button" onClick={submit} disabled={busy} style={primaryButton}>
          {busy ? "Saving…" : initial ? "Save option" : "Add option"}
        </button>
        <button type="button" onClick={onCancel} style={ghostButton}>
          Cancel
        </button>
      </div>
    </div>
  );
}
