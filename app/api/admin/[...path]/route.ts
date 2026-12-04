/**
 * Single pass-through proxy for /api/admin/* → Express /admin/*.
 * It only attaches the staff cookie as a Bearer token; every authorisation decision is
 * made by Express (requireStaff + requirePermission). /api/admin/upload is a separate
 * route (static segments take precedence over this catch-all).
 */
import { NextRequest, NextResponse } from "next/server";
import { apiUrl, STAFF_COOKIE } from "../../_lib/backend";

const PASS_HEADERS = ["content-type", "content-disposition", "cache-control"];

async function proxy(req: NextRequest, ctx: { params: Promise<{ path: string[] }> }) {
  const token = req.cookies.get(STAFF_COOKIE)?.value;
  if (!token) return NextResponse.json({ error: "Staff session required", code: "unauthenticated" }, { status: 401 });

  const { path } = await ctx.params;
  if (path.some((seg) => seg === ".." || seg === "." || seg.includes("/"))) {
    return NextResponse.json({ error: "Bad path" }, { status: 400 });
  }
  const target = `${apiUrl()}/admin/${path.map(encodeURIComponent).join("/")}${req.nextUrl.search}`;
  const hasBody = !["GET", "HEAD"].includes(req.method);

  const upstream = await fetch(target, {
    method: req.method,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(hasBody ? { "Content-Type": req.headers.get("content-type") ?? "application/json" } : {}),
    },
    body: hasBody ? await req.text() : undefined,
    cache: "no-store",
  });

  const headers = new Headers();
  for (const h of PASS_HEADERS) {
    const v = upstream.headers.get(h);
    if (v) headers.set(h, v);
  }
  if (upstream.status === 204) return new NextResponse(null, { status: 204, headers });
  return new NextResponse(await upstream.arrayBuffer(), { status: upstream.status, headers });
}

export const GET = proxy;
export const POST = proxy;
export const PATCH = proxy;
export const DELETE = proxy;
export const PUT = proxy;
