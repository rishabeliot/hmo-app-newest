import { NextRequest, NextResponse } from "next/server";
import { apiUrl, STAFF_COOKIE, staffCookieOptions } from "../../../_lib/backend";

export async function POST(req: NextRequest) {
  const body = await req.text();
  const res = await fetch(`${apiUrl()}/auth/staff/verify-otp`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body,
  });
  const data = await res.json().catch(() => ({ error: "Unexpected response from API" }));
  if (!res.ok) return NextResponse.json(data, { status: res.status });

  const { token, expires_in, platform_role } = data as { token: string; expires_in: number; platform_role: string };
  const response = NextResponse.json({ ok: true, platform_role });
  response.cookies.set(STAFF_COOKIE, token, staffCookieOptions(expires_in));
  return response;
}
