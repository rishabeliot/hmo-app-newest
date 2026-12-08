"use client";

/**
 * Tickets tab: the event's whole ticket setup, edited together and saved with one PUT
 * (/api/admin/events/:id/ticketing).
 *
 *   Sale stages  — name + dates ("Early bird", "Phase 2"); one is on sale at a time
 *   Tickets      — name, description, people per ticket ("Group of 3")
 *   Options      — optional variants of every ticket ("À la carte" / "Unlimited")
 *   Prices       — ₹ per ticket (× option) per stage; an empty box = not on sale in that stage
 *
 * Tickets people have bought can't be deleted or change their number of people (the API
 * enforces this too). Closing ticketing stops all sales immediately.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { formatRupees } from "@/lib/fees";
import { adminFetch, errorMessage } from "../api";
import { Col, Field, fieldInput, fromLocal, Row, SaveBar, Section, SuggestInput, toLocalDateTime, ToggleRow, useSuggestions } from "../form";
import { ConfirmDialog } from "../ConfirmDialog";
import { errorText, ghostButton, muted } from "../ui";
import { useSave } from "./save";
import type { TabProps } from "./types";

type ApiStage = { id: string; name: string; description: string | null; startsAt: string; endsAt: string };
type ApiPackage = { id: string; name: string; description: string | null; attendeeCount: number };
type ApiType = { id: string; name: string; description: string | null };
type ApiPrice = { stageId: string | null; packageId: string | null; typeId: string | null; price: number };
type Sold = { stageId: string | null; packageId: string | null; typeId: string | null; confirmed: number; pending: number };
type Setup = { stages: ApiStage[]; packages: ApiPackage[]; types: ApiType[]; prices: ApiPrice[]; sold: Sold[] };

/** Editor rows: `ref` is the row id, or a temporary key for new rows. */
type StageRow = { ref: string; isNew: boolean; name: string; description: string; startsAt: string; endsAt: string };
type TicketRow = { ref: string; isNew: boolean; name: string; description: string; people: string };
type OptionRow = { ref: string; isNew: boolean; name: string; description: string };
/** Price boxes by "stageRef|ticketRef|optionRef" (optionRef "" = no option), in rupees. */
type PriceMap = Record<string, string>;

const NONE = "";
const priceKey = (stage: string, ticket: string, option: string) => `${stage}|${ticket}|${option}`;
let keySeq = 0;
const newKey = (p: string) => `${p}-new-${Date.now()}-${keySeq++}`;

function fromApi(d: Setup) {
  const stages: StageRow[] = d.stages.map((s) => ({ ref: s.id, isNew: false, name: s.name, description: s.description ?? "", startsAt: toLocalDateTime(s.startsAt), endsAt: toLocalDateTime(s.endsAt) }));
  const tickets: TicketRow[] = d.packages.map((p) => ({ ref: p.id, isNew: false, name: p.name, description: p.description ?? "", people: String(p.attendeeCount) }));
  const options: OptionRow[] = d.types.map((t) => ({ ref: t.id, isNew: false, name: t.name, description: t.description ?? "" }));
  const prices: PriceMap = {};
  for (const p of d.prices) prices[priceKey(p.stageId ?? NONE, p.packageId ?? NONE, p.typeId ?? NONE)] = String(p.price / 100);
  return { stages, tickets, options, prices };
}

function soldPeople(sold: Sold[], field: "stageId" | "packageId" | "typeId", id: string) {
  return sold.filter((s) => s[field] === id).reduce((n, s) => n + s.confirmed + s.pending, 0);
}

export function TicketsTab({ event, onSaved, notify }: TabProps) {
  const [setup, setSetup] = useState<Setup | null>(null);
  const [loadError, setLoadError] = useState("");
  const [stages, setStages] = useState<StageRow[]>([]);
  const [tickets, setTickets] = useState<TicketRow[]>([]);
  const [options, setOptions] = useState<OptionRow[]>([]);
  const [prices, setPrices] = useState<PriceMap>({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [closing, setClosing] = useState<null | boolean>(null);
  const { save: saveEvent, saving: savingEvent } = useSave(event.id, onSaved, notify);
  const sug = useSuggestions();

  const apply = useCallback((d: Setup) => {
    setSetup(d);
    const e = fromApi(d);
    setStages(e.stages);
    setTickets(e.tickets);
    setOptions(e.options);
    setPrices(e.prices);
  }, []);

  useEffect(() => {
    adminFetch<Setup>(`/api/admin/events/${event.id}/ticketing`)
      .then(apply)
      .catch((e) => setLoadError(errorMessage(e)));
  }, [event.id, apply]);

  const baseline = useMemo(() => (setup ? JSON.stringify(fromApi(setup)) : ""), [setup]);
  const dirty = setup !== null && JSON.stringify({ stages, tickets, options, prices }) !== baseline;

  // Price grid columns: one per stage; without stages, a single "price" column.
  const stageCols = stages.length ? stages.map((s) => ({ ref: s.ref, label: s.name || "New stage" })) : [{ ref: NONE, label: "Price" }];
  const optionCols = options.length ? options : [{ ref: NONE, isNew: false, name: "", description: "" }];

  function onSave() {
    setError("");
    const stageKey = (s: StageRow) => (s.isNew ? { key: s.ref } : { id: s.ref });
    const body = {
      stages: stages.map((s) => ({ ...stageKey(s), name: s.name.trim(), description: s.description.trim() || null, starts_at: fromLocal(s.startsAt), ends_at: fromLocal(s.endsAt) })),
      packages: tickets.map((t) => ({ ...(t.isNew ? { key: t.ref } : { id: t.ref }), name: t.name.trim(), description: t.description.trim() || null, attendee_count: Number(t.people) })),
      types: options.map((o) => ({ ...(o.isNew ? { key: o.ref } : { id: o.ref }), name: o.name.trim(), description: o.description.trim() || null })),
      prices: [] as { stage: string | null; package: string | null; type: string | null; price: number }[],
    };
    if (stages.some((s) => !s.name.trim() || !s.startsAt || !s.endsAt)) return setError("Every stage needs a name, a start and an end");
    if (tickets.some((t) => !t.name.trim() || !Number.isInteger(Number(t.people)) || Number(t.people) < 1)) return setError("Every ticket needs a name and at least 1 person");
    if (options.some((o) => !o.name.trim())) return setError("Every option needs a name");
    const liveStages = new Set(stageCols.map((c) => c.ref));
    const liveTickets = new Set(tickets.map((t) => t.ref));
    const liveOptions = new Set(optionCols.map((o) => o.ref));
    for (const [k, v] of Object.entries(prices)) {
      const [st, tk, op] = k.split("|");
      if (!liveStages.has(st) || !liveTickets.has(tk) || !liveOptions.has(op)) continue; // removed row
      const t = v.replace(/[,₹\s]/g, "");
      if (t === "") continue; // empty = not on sale in this stage
      const n = Number(t);
      if (!Number.isFinite(n) || n < 0) return setError("Prices must be amounts in rupees, like 799");
      body.prices.push({ stage: st || null, package: tk || null, type: op || null, price: Math.round(n * 100) });
    }
    setSaving(true);
    adminFetch<Setup>(`/api/admin/events/${event.id}/ticketing`, { method: "PUT", json: body })
      .then((d) => {
        apply(d);
        notify("Tickets saved");
      })
      .catch((e) => setError(errorMessage(e)))
      .finally(() => setSaving(false));
  }

  if (loadError) return <p style={errorText}>{loadError}</p>;
  if (!setup) return <p style={muted}>Loading…</p>;

  const small = { ...ghostButton, minHeight: "36px", minWidth: "36px", padding: "0 10px", fontSize: "12px" };
  const removeBtn = (onClick: () => void, sold: number, what: string) =>
    sold > 0 ? (
      <span style={{ ...muted, fontSize: "12px" }}>{sold} booked · can&apos;t delete</span>
    ) : (
      <button type="button" onClick={onClick} style={{ ...small, color: "#f87171" }} aria-label={`Remove ${what}`}>
        Remove
      </button>
    );

  return (
    <div>
      <Section title="Sales">
        <ToggleRow
          label="Ticket sales open"
          hint={event.isTicketingClosed ? "Closed: nobody can buy tickets." : "Open: the stage on sale right now is used."}
          value={!event.isTicketingClosed}
          onChange={(open) => setClosing(!open)}
        />
      </Section>

      <Section title="Sale stages" hint="Optional. Each stage has its own prices; the one whose dates include today is on sale. Stages can't overlap.">
        {stages.map((s, i) => {
          const sold = s.isNew ? 0 : soldPeople(setup.sold, "stageId", s.ref);
          const upd = (p: Partial<StageRow>) => setStages(stages.map((x, j) => (j === i ? { ...x, ...p } : x)));
          return (
            <div key={s.ref} style={{ border: "1px solid rgba(255,255,255,0.1)", borderRadius: "12px", padding: "12px", marginBottom: "10px" }}>
              <Row>
                <Col>
                  <Field label="Name *">
                    <SuggestInput value={s.name} onChange={(v) => upd({ name: v })} options={sug?.stageNames} placeholder="e.g. Early bird" />
                  </Field>
                </Col>
                <Col>
                  <Field label="Starts *">
                    <input type="datetime-local" value={s.startsAt} onChange={(e) => upd({ startsAt: e.target.value })} style={fieldInput} />
                  </Field>
                </Col>
                <Col>
                  <Field label="Ends *">
                    <input type="datetime-local" value={s.endsAt} onChange={(e) => upd({ endsAt: e.target.value })} style={fieldInput} />
                  </Field>
                </Col>
              </Row>
              <div style={{ display: "flex", justifyContent: "flex-end" }}>{removeBtn(() => setStages(stages.filter((_, j) => j !== i)), sold, s.name || "stage")}</div>
            </div>
          );
        })}
        <button type="button" style={ghostButton} onClick={() => setStages([...stages, { ref: newKey("stage"), isNew: true, name: "", description: "", startsAt: "", endsAt: "" }])}>
          + Add stage
        </button>
      </Section>

      <Section title="Tickets" hint="What people can buy. Order here is the order on the event page.">
        {tickets.map((t, i) => {
          const sold = t.isNew ? 0 : soldPeople(setup.sold, "packageId", t.ref);
          const upd = (p: Partial<TicketRow>) => setTickets(tickets.map((x, j) => (j === i ? { ...x, ...p } : x)));
          const move = (d: -1 | 1) => {
            const next = [...tickets];
            [next[i], next[i + d]] = [next[i + d], next[i]];
            setTickets(next);
          };
          return (
            <div key={t.ref} style={{ border: "1px solid rgba(255,255,255,0.1)", borderRadius: "12px", padding: "12px", marginBottom: "10px" }}>
              <Row>
                <Col min={200}>
                  <Field label="Name *">
                    <SuggestInput value={t.name} onChange={(v) => upd({ name: v })} options={sug?.ticketNames} placeholder="e.g. General admission" />
                  </Field>
                </Col>
                <Col min={110}>
                  <Field label="People per ticket" hint={sold > 0 ? "Fixed once sold" : "More than 1 = group pass on one QR"}>
                    <input inputMode="numeric" value={t.people} disabled={sold > 0} onChange={(e) => upd({ people: e.target.value })} style={{ ...fieldInput, opacity: sold > 0 ? 0.6 : 1 }} />
                  </Field>
                </Col>
              </Row>
              <Field label="Description" hint="Shown under the ticket, e.g. “Entry all night. No re-entry once you leave.”">
                <SuggestInput value={t.description} onChange={(v) => upd({ description: v.slice(0, 300) })} options={sug?.ticketDescriptions} />
              </Field>
              <div style={{ display: "flex", gap: "6px", justifyContent: "flex-end", alignItems: "center" }}>
                <button type="button" aria-label="Move up" disabled={i === 0} onClick={() => move(-1)} style={{ ...small, opacity: i === 0 ? 0.3 : 1 }}>
                  ↑
                </button>
                <button type="button" aria-label="Move down" disabled={i === tickets.length - 1} onClick={() => move(1)} style={{ ...small, opacity: i === tickets.length - 1 ? 0.3 : 1 }}>
                  ↓
                </button>
                {removeBtn(() => setTickets(tickets.filter((_, j) => j !== i)), sold, t.name || "ticket")}
              </div>
            </div>
          );
        })}
        <button type="button" style={ghostButton} onClick={() => setTickets([...tickets, { ref: newKey("ticket"), isNew: true, name: "", description: "", people: "1" }])}>
          + Add ticket
        </button>
      </Section>

      <Section title="Options (optional)" hint="Variants of every ticket, priced separately — e.g. À la carte / Unlimited. Leave empty to keep tickets simple (you can add “Unlimited” as its own ticket instead).">
        {options.map((o, i) => {
          const sold = o.isNew ? 0 : soldPeople(setup.sold, "typeId", o.ref);
          const upd = (p: Partial<OptionRow>) => setOptions(options.map((x, j) => (j === i ? { ...x, ...p } : x)));
          return (
            <Row key={o.ref}>
              <Col>
                <Field label={i === 0 ? "Option" : ""}>
                  <SuggestInput value={o.name} onChange={(v) => upd({ name: v })} options={sug?.optionNames} placeholder="e.g. Unlimited" />
                </Field>
              </Col>
              <Col min={240}>
                <Field label={i === 0 ? "Description" : ""}>
                  <SuggestInput value={o.description} onChange={(v) => upd({ description: v })} options={sug?.optionDescriptions} placeholder="e.g. Open bar all night" />
                </Field>
              </Col>
              <Col min={120}>
                <div style={{ paddingTop: i === 0 ? "22px" : 0 }}>{removeBtn(() => setOptions(options.filter((_, j) => j !== i)), sold, o.name || "option")}</div>
              </Col>
            </Row>
          );
        })}
        <button type="button" style={ghostButton} onClick={() => setOptions([...options, { ref: newKey("option"), isNew: true, name: "", description: "" }])}>
          + Add option
        </button>
      </Section>

      <Section title="Prices (₹)" hint="The full price of each ticket (for a group pass, the whole group). Leave a box empty if that ticket isn't sold in that stage.">
        {tickets.length === 0 ? (
          <p style={{ ...muted, fontSize: "13px", margin: 0 }}>Add a ticket first.</p>
        ) : (
          <div style={{ overflowX: "auto" }}>
            <table style={{ borderCollapse: "collapse", fontFamily: "var(--font-dm-sans)", fontSize: "13px", minWidth: "100%" }}>
              <thead>
                <tr>
                  <th style={{ textAlign: "left", padding: "6px 8px", color: "rgba(255,255,255,0.5)", fontWeight: 500 }}>Ticket</th>
                  {stageCols.map((c) => (
                    <th key={c.ref} style={{ textAlign: "left", padding: "6px 8px", color: "rgba(255,255,255,0.5)", fontWeight: 500, whiteSpace: "nowrap" }}>
                      {c.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {tickets.flatMap((t) =>
                  optionCols.map((o) => (
                    <tr key={`${t.ref}|${o.ref}`} style={{ borderTop: "1px solid rgba(255,255,255,0.06)" }}>
                      <td style={{ padding: "6px 8px", color: "#fff", whiteSpace: "nowrap" }}>
                        {t.name || "New ticket"}
                        {o.name ? <span style={{ color: "rgba(255,255,255,0.5)" }}> · {o.name}</span> : null}
                      </td>
                      {stageCols.map((c) => {
                        const k = priceKey(c.ref, t.ref, o.ref);
                        return (
                          <td key={c.ref} style={{ padding: "4px 8px" }}>
                            <input
                              inputMode="decimal"
                              aria-label={`Price of ${t.name || "ticket"}${o.name ? ` ${o.name}` : ""} in ${c.label}`}
                              value={prices[k] ?? ""}
                              onChange={(e) => setPrices({ ...prices, [k]: e.target.value })}
                              placeholder="—"
                              style={{ ...fieldInput, width: "110px" }}
                            />
                          </td>
                        );
                      })}
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}
        {setup.prices.length > 0 && (
          <p style={{ ...muted, fontSize: "12px", margin: "10px 0 0" }}>
            Cheapest price now: {formatRupees(Math.min(...setup.prices.map((p) => p.price)))}
          </p>
        )}
      </Section>

      <SaveBar dirty={dirty} saving={saving} error={error} onSave={onSave} onReset={() => { apply(setup); setError(""); }} />

      <ConfirmDialog
        open={closing !== null}
        title={closing ? "Close ticket sales?" : "Open ticket sales?"}
        body={closing ? "Nobody will be able to buy tickets until you open sales again. Existing tickets stay valid." : "People will be able to buy tickets again."}
        confirmLabel={closing ? "Close sales" : "Open sales"}
        danger={!!closing}
        busy={savingEvent}
        onConfirm={async () => {
          const ok = await saveEvent({ isTicketingClosed: !!closing }, closing ? "Ticket sales closed" : "Ticket sales open");
          if (ok) setClosing(null);
        }}
        onCancel={() => setClosing(null)}
      />
    </div>
  );
}
