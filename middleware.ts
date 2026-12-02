import { NextRequest, NextResponse } from "next/server";

export function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;

  // Landing page → events redirect (before auth checks)
  if (pathname === "/") {
    return NextResponse.redirect(new URL("/events", req.url));
  }

  const token = req.cookies.get("hmo_jwt")?.value;
  const isAuthenticated = !!token;

  if (!isAuthenticated) {
    if (pathname.startsWith("/admin") && pathname !== "/admin/login") {
      return NextResponse.redirect(new URL("/admin/login", req.url));
    }
    if (pathname.startsWith("/tickets") || pathname.startsWith("/bookings") || pathname.startsWith("/profile")) {
      return NextResponse.redirect(new URL("/login", req.url));
    }
  }

  if (isAuthenticated) {
    if (pathname === "/login") {
      return NextResponse.redirect(new URL("/events", req.url));
    }
    if (pathname === "/admin" || pathname === "/admin/login") {
      return NextResponse.redirect(new URL("/admin/events", req.url));
    }
  }

  return NextResponse.next();
}

export const config = {
  matcher: ["/", "/login", "/complete-profile", "/events/:path*", "/admin", "/admin/:path*", "/tickets/:path*", "/bookings", "/bookings/:path*", "/profile"],
};
