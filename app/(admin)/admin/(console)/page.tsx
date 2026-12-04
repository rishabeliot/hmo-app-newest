"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { homePath, useStaff } from "../_components/staff";
import { muted } from "../_components/ui";

/** /admin — route each role to its home. */
export default function AdminHome() {
  const me = useStaff();
  const router = useRouter();
  useEffect(() => router.replace(homePath(me)), [me, router]);
  return <p style={{ ...muted, padding: "20px" }}>Loading…</p>;
}
