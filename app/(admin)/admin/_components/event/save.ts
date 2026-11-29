"use client";

import { useState } from "react";
import { adminFetch, errorMessage } from "../api";
import type { AdminEvent } from "./types";

/** PATCH only the changed fields; surfaces the API's error message. */
export function useSave(eventId: string, onSaved: (e: AdminEvent) => void, notify: (m: string) => void) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  async function save(patch: Record<string, unknown>, message = "Saved") {
    setSaving(true);
    setError("");
    try {
      const r = await adminFetch<{ event: AdminEvent }>(`/api/admin/events/${eventId}`, { method: "PATCH", json: patch });
      onSaved(r.event);
      notify(message);
      return true;
    } catch (e) {
      setError(errorMessage(e));
      return false;
    } finally {
      setSaving(false);
    }
  }
  return { save, saving, error, setError };
}
