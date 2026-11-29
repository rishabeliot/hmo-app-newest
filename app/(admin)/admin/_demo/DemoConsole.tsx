"use client";

import { useEffect, useMemo, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import { StaffProvider, type Me } from "../_components/staff";
import { AdminHeader } from "../_components/AdminHeader";
import { demoMe } from "./mockApi";

const subscribe = () => () => {};
const clientSnapshot = () => JSON.stringify(demoMe());
const serverSnapshot = () => "pending"; // the demo session lives in the browser only

/** Demo replacement for the console layout's server-side session check. */
export function DemoConsole({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const raw = useSyncExternalStore(subscribe, clientSnapshot, serverSnapshot);
  const me = useMemo(() => (raw === "pending" ? undefined : (JSON.parse(raw) as Me | null)), [raw]);
  useEffect(() => {
    if (me === null) router.replace("/admin/login");
  }, [me, router]);
  if (!me) return null;
  return (
    <StaffProvider me={me}>
      <AdminHeader />
      {children}
    </StaffProvider>
  );
}
