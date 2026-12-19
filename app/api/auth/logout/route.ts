import { NextRequest, NextResponse } from "next/server";

const CUSTOMER_COOKIE = "hmo_jwt";

function apiUrl(): string {
  return process.env.API_URL ?? process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";
}

export async function POST(req: NextRequest) {
  // Bump tokenVersion server-side so the JWT is invalidated, not just the cookie.
  const token = req.cookies.get(CUSTOMER_COOKIE)?.value;
  if (token) {
    await fetch(`${apiUrl()}/auth/logout`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
    }).catch(() => undefined);
  }

  const response = NextResponse.json({ ok: true });
  response.cookies.set(CUSTOMER_COOKIE, "", {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    secure: process.env.NODE_ENV === "production",
    maxAge: 0,
  });
  return response;
}
