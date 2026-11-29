"use client";

/**
 * Demo mode: route the admin UI's /api/admin/* and /api/auth/staff/* calls to the
 * in-browser mock API instead of the network. Installed once, before any component
 * fetches. Everything else (images, Next.js assets) goes to the real network.
 */
import { DEMO } from "./config";
import { handleDemoRequest } from "./mockApi";

let installed = false;

export function installDemoFetch() {
  if (!DEMO || installed || typeof window === "undefined") return;
  installed = true;
  const realFetch = window.fetch.bind(window);
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input), window.location.origin);
    const isApi = url.origin === window.location.origin && (url.pathname.startsWith("/api/admin") || url.pathname.startsWith("/api/auth/staff"));
    if (!isApi) return realFetch(input, init);
    const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
    let body: unknown = undefined;
    if (typeof init?.body === "string") {
      try {
        body = JSON.parse(init.body);
      } catch {
        body = undefined;
      }
    }
    // Small delay so loading states are visible, like a real network.
    await new Promise((r) => setTimeout(r, 120));
    const r = await handleDemoRequest(method, url, body);
    if (r.status === 204) return new Response(null, { status: 204 });
    if (r.blob) return new Response(r.blob, { status: r.status, headers: r.headers });
    if (r.text !== undefined) return new Response(r.text, { status: r.status, headers: r.headers });
    return new Response(JSON.stringify(r.json ?? {}), { status: r.status, headers: { "content-type": "application/json" } });
  };
}
