import { NextRequest, NextResponse } from "next/server";

/** POST { email, event_id? } → Express /notify. Forwards the caller's IP (rate limit) and session. */
export async function POST(req: NextRequest) {
  const apiUrl = process.env.API_URL ?? process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";
  const token = req.cookies.get("hmo_jwt")?.value;
  try {
    const res = await fetch(`${apiUrl}/notify`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Forwarded-For": req.headers.get("x-forwarded-for") ?? req.headers.get("x-real-ip") ?? "",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: await req.text(),
    });
    const data = await res.json().catch(() => ({}));
    return NextResponse.json(data, { status: res.status });
  } catch {
    return NextResponse.json({ error: "Couldn't reach the server. Try again." }, { status: 502 });
  }
}
