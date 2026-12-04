import { NextResponse } from "next/server";

/** GET → Express /sets (the home page's Past events list). */
export async function GET() {
  const apiUrl = process.env.API_URL ?? process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";
  try {
    const res = await fetch(`${apiUrl}/sets`, { cache: "no-store" });
    const data = await res.json().catch(() => ({ sets: [] }));
    return NextResponse.json(data, { status: res.status });
  } catch {
    return NextResponse.json({ sets: [] }, { status: 502 });
  }
}
