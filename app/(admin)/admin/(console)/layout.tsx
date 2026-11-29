/**
 * Admin console layout (every /admin page except /admin/login).
 * Verifies the staff session server-side on each navigation by calling Express
 * GET /admin/me (signature, expiry, token_version, live role and assignments).
 */
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { apiUrl, STAFF_COOKIE } from "@/app/api/_lib/backend";
import { StaffProvider, type Me } from "../_components/staff";
import { AdminHeader } from "../_components/AdminHeader";
import { DEMO } from "../_demo/config";
import { DemoConsole } from "../_demo/DemoConsole";

export const dynamic = "force-dynamic";

export default async function ConsoleLayout({ children }: { children: React.ReactNode }) {
  if (DEMO) return <DemoConsole>{children}</DemoConsole>; // sample data in the browser; no API

  const token = (await cookies()).get(STAFF_COOKIE)?.value;
  if (!token) redirect("/admin/login");

  const res = await fetch(`${apiUrl()}/admin/me`, {
    headers: { Authorization: `Bearer ${token}` },
    cache: "no-store",
  });
  if (res.status === 401) redirect("/api/auth/staff/logout?reason=expired");
  if (res.status === 403) redirect("/api/auth/staff/logout?reason=no_access");
  if (!res.ok) throw new Error(`Could not load staff session (${res.status})`);
  const me = (await res.json()) as Me;

  return (
    <StaffProvider me={me}>
      <AdminHeader />
      {children}
    </StaffProvider>
  );
}
