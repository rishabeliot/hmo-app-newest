"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Gate } from "../../../_components/Gate";
import { adminFetch, errorMessage } from "../../../_components/api";
import { canPlatform } from "../../../_components/staff";
import { Field, fieldInput, Section } from "../../../_components/form";
import { errorText, h1, muted, page, primaryButton } from "../../../_components/ui";

/** Create an event as a draft, then configure it on its tabs. */
export default function NewEventPage() {
  return (
    <Gate allow={(me) => canPlatform(me, "events.create")}>
      <CreateEvent />
    </Gate>
  );
}

function CreateEvent() {
  const router = useRouter();
  const [title, setTitle] = useState("");
  const [date, setDate] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!title.trim() || !date) return setError("Title and date are required");
    setBusy(true);
    try {
      const r = await adminFetch<{ event: { id: string } }>("/api/admin/events", {
        method: "POST",
        json: { title: title.trim(), eventDate: new Date(`${date}T00:00:00`).toISOString() },
      });
      router.push(`/admin/events/${r.event.id}?tab=details`);
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  return (
    <main style={{ ...page, maxWidth: "640px", margin: "0 auto" }}>
      <h1 style={h1}>New event</h1>
      <p style={{ ...muted, marginTop: "-8px" }}>It starts as a draft, hidden from customers. You&apos;ll set up details, tickets and media next.</p>
      <form onSubmit={submit}>
        <Section title="Basics">
          <Field label="Title *">
            <input value={title} onChange={(e) => setTitle(e.target.value)} style={fieldInput} autoFocus />
          </Field>
          <Field label="Event date *">
            <input type="date" value={date} onChange={(e) => setDate(e.target.value)} style={fieldInput} />
          </Field>
          {error && <p style={errorText}>{error}</p>}
          <button type="submit" disabled={busy} style={{ ...primaryButton, width: "100%", opacity: busy ? 0.6 : 1 }}>
            {busy ? "Creating…" : "Create draft"}
          </button>
        </Section>
      </form>
    </main>
  );
}
