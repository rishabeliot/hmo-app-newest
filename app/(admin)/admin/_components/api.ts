"use client";

/**
 * fetch() wrapper for the admin console. A 401 means the staff session expired or was
 * revoked: send the browser through the logout route (clears the cookie) to the login page.
 */
export class ApiError extends Error {
  constructor(public status: number, public code: string | undefined, message: string, public data: Record<string, unknown>) {
    super(message);
  }
}

export async function adminFetch<T = Record<string, unknown>>(path: string, init: RequestInit & { json?: unknown } = {}): Promise<T> {
  const { json, ...rest } = init;
  const res = await fetch(path, {
    ...rest,
    headers: { ...(json !== undefined ? { "Content-Type": "application/json" } : {}), ...(rest.headers ?? {}) },
    body: json !== undefined ? JSON.stringify(json) : rest.body,
  });
  if (res.status === 401) {
    window.location.assign("/api/auth/staff/logout?reason=expired");
    throw new ApiError(401, "session_expired", "Your session has expired", {});
  }
  if (res.status === 204) return {} as T;
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    throw new ApiError(res.status, data.code as string | undefined, (data.error as string) ?? `Request failed (${res.status})`, data);
  }
  return data as T;
}

export const errorMessage = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong");

/** Downloads a file response (CSV export). Checks res.ok before saving anything. */
export async function adminDownload(path: string, fallbackName: string): Promise<void> {
  const res = await fetch(path);
  if (res.status === 401) {
    window.location.assign("/api/auth/staff/logout?reason=expired");
    return;
  }
  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(data.error ?? `Export failed (${res.status})`);
  }
  const disposition = res.headers.get("content-disposition") ?? "";
  const name = /filename="([^"]+)"/.exec(disposition)?.[1] ?? fallbackName;
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}
