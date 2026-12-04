import { NextRequest, NextResponse } from "next/server";

/**
 * UX redirects only — NOT an authorisation boundary.
 * It checks whether a session cookie exists so people land on the right login page.
 * Staff sessions are verified (signature, expiry, token_version, role, event assignment)
 * by the admin console layout via GET /admin/me and by Express on every API request.
 *
 * Customer pages use `hmo_jwt`; the admin portal uses the separate `hmo_staff_jwt`.
 */
export function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;

  // Landing page → events (before auth checks)
  if (pathname === "/") {
    return NextResponse.redirect(new URL("/events", req.url));
  }

  if (pathname.startsWith("/admin")) {
    const staff = !!req.cookies.get("hmo_staff_jwt")?.value;
    // /admin/login decides for itself (it checks /admin/me), which avoids loops on stale cookies.
    if (!staff && pathname !== "/admin/login") {
      return NextResponse.redirect(new URL("/admin/login", req.url));
    }
    return NextResponse.next();
  }

  const customer = !!req.cookies.get("hmo_jwt")?.value;
  if (!customer && (pathname.startsWith("/tickets") || pathname.startsWith("/bookings") || pathname.startsWith("/profile"))) {
    return NextResponse.redirect(new URL("/login", req.url));
  }
  if (customer && pathname === "/login") {
    return NextResponse.redirect(new URL("/events", req.url));
  }

  return NextResponse.next();
}

export const config = {
  matcher: ["/", "/login", "/complete-profile", "/events/:path*", "/admin", "/admin/:path*", "/tickets/:path*", "/bookings", "/bookings/:path*", "/profile"],
};
