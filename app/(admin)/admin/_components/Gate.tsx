"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { homePath, useStaff, type Me } from "./staff";
import { muted } from "./ui";

/**
 * Client-side page gate: sends users who cannot use a page to their own home.
 * This is navigation, not security — Express rejects the underlying API calls anyway.
 */
export function Gate({ allow, children }: { allow: (me: Me) => boolean; children: React.ReactNode }) {
  const me = useStaff();
  const router = useRouter();
  const ok = allow(me);
  useEffect(() => {
    if (!ok) router.replace(homePath(me));
  }, [ok, me, router]);
  if (!ok) return <p style={{ ...muted, padding: "20px" }}>Redirecting…</p>;
  return <>{children}</>;
}
