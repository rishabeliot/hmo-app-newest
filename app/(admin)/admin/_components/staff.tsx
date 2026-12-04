"use client";

/**
 * Staff session context for the admin console. Populated server-side by the console
 * layout from GET /admin/me. Used ONLY to shape the UI (navigation, which buttons
 * appear). Every action is still authorised by Express.
 */
import { createContext, useContext } from "react";

export type StaffRole = "partner" | "bouncer";

export type Assignment = {
  assignmentId: string;
  eventId: string;
  eventTitle: string;
  eventDate: string;
  role: StaffRole;
  expiresAt: string | null;
  permissions: string[];
};

export type Me = {
  user: { id: string; email: string; name: string | null };
  platformRole: "user" | "hmo_admin";
  platformPermissions: string[];
  assignments: Assignment[];
};

const StaffContext = createContext<Me | null>(null);

export function StaffProvider({ me, children }: { me: Me; children: React.ReactNode }) {
  return <StaffContext.Provider value={me}>{children}</StaffContext.Provider>;
}

export function useStaff(): Me {
  const me = useContext(StaffContext);
  if (!me) throw new Error("useStaff must be used inside the admin console layout");
  return me;
}

export const isHmoAdmin = (me: Me) => me.platformRole === "hmo_admin";

/** Permissions the user holds on an event (HMO admins hold everything everywhere). */
export function eventPermissions(me: Me, eventId: string): Set<string> {
  if (isHmoAdmin(me)) return new Set(me.platformPermissions);
  return new Set(me.assignments.find((a) => a.eventId === eventId)?.permissions ?? []);
}

export function canPlatform(me: Me, permission: string): boolean {
  return me.platformPermissions.includes(permission);
}

/** Whether the user has any dashboard (HMO admin, or partner on some event). */
export function hasDashboard(me: Me): boolean {
  return isHmoAdmin(me) || me.assignments.some((a) => a.permissions.includes("events.read_assigned"));
}

export function scannerAssignments(me: Me): Assignment[] {
  return me.assignments.filter((a) => a.permissions.includes("scanner.access"));
}

/** Where a user lands after login. Bouncer-only staff go straight to a scanner. */
export function homePath(me: Me): string {
  if (hasDashboard(me)) return "/admin/events";
  const scans = scannerAssignments(me);
  if (scans.length === 1) return `/admin/events/${scans[0].eventId}/scan`;
  return "/admin/scan";
}
