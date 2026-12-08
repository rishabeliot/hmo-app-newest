import { NextRequest, NextResponse } from "next/server";
import { apiUrl, clearStaffCookie, STAFF_COOKIE } from "../../../_lib/backend";

/**
 * POST { all?: boolean } — log out this browser; with all=true also invalidate every
 * session for the account (bumps token_version server-side).
 */
export async function POST(req: NextRequest) {
  const token = req.cookies.get(STAFF_COOKIE)?.value;
  const { all } = (await req.json().catch(() => ({}))) as { all?: boolean };
  if (token && all) {
    await fetch(`${apiUrl()}/admin/me/logout-all`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
    }).catch(() => undefined);
  }
  return clearStaffCookie(NextResponse.json({ ok: true }));
}

/**
 * GET — used when the console finds the session expired/revoked: clears the stale
 * cookie and returns to the login page (avoids a redirect loop on a dead cookie).
 */
export async function GET(req: NextRequest) {
  const reason = req.nextUrl.searchParams.get("reason");
  const url = new URL("/admin/login", req.url);
  if (reason) url.searchParams.set("reason", reason);
  return clearStaffCookie(NextResponse.redirect(url));
}
