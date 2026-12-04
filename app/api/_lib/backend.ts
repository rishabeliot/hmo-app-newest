/** Server-only helpers shared by the Next.js route handlers that proxy to Express. */
import { NextResponse } from "next/server";

/** httpOnly cookie holding the staff (admin portal) session. Separate from the customer `hmo_jwt`. */
export const STAFF_COOKIE = "hmo_staff_jwt";

export function apiUrl(): string {
  return process.env.API_URL ?? process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";
}

export function staffCookieOptions(maxAgeSeconds: number) {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    path: "/",
    secure: process.env.NODE_ENV === "production",
    maxAge: maxAgeSeconds,
  };
}

export function clearStaffCookie(res: NextResponse): NextResponse {
  res.cookies.set(STAFF_COOKIE, "", staffCookieOptions(0));
  return res;
}

/** Relays an Express JSON response, tolerating empty or non-JSON bodies. */
export async function relayJson(res: Response): Promise<NextResponse> {
  const text = await res.text();
  let data: unknown = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { error: "Unexpected response from API" };
  }
  return NextResponse.json(data, { status: res.status });
}
