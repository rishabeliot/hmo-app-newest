"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { canPlatform, hasDashboard, isHmoAdmin, scannerAssignments, useStaff } from "./staff";

/** Shared header: role-based navigation, current account, logout. */
export function AdminHeader() {
  const me = useStaff();
  const pathname = usePathname();
  const [busy, setBusy] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);

  const links: { href: string; label: string }[] = [];
  if (hasDashboard(me)) links.push({ href: "/admin/events", label: isHmoAdmin(me) ? "Events" : "My events" });
  if (!hasDashboard(me) && scannerAssignments(me).length > 1) links.push({ href: "/admin/scan", label: "Choose event" });
  if (canPlatform(me, "platform.manage")) links.push({ href: "/admin/staff", label: "Role Access" });
  if (canPlatform(me, "sets.manage")) links.push({ href: "/admin/sets", label: "Past sets" });
  if (canPlatform(me, "notify.read")) links.push({ href: "/admin/notify", label: "Notify list" });
  if (canPlatform(me, "audit.read")) links.push({ href: "/admin/audit", label: "Audit log" });

  const roleLabel = isHmoAdmin(me)
    ? "HMO Admin"
    : hasDashboard(me)
      ? "Partner"
      : "Bouncer";

  async function logout(all: boolean) {
    setBusy(true);
    await fetch("/api/auth/staff/logout", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ all }),
    }).catch(() => undefined);
    window.location.assign("/admin/login");
  }

  return (
    <header
      style={{
        position: "sticky",
        top: 0,
        zIndex: 40,
        background: "rgba(0,0,0,0.85)",
        backdropFilter: "blur(12px)",
        WebkitBackdropFilter: "blur(12px)",
        borderBottom: "1px solid rgba(255,255,255,0.08)",
        padding: "8px 16px",
        display: "flex",
        alignItems: "center",
        gap: "12px",
        fontFamily: "var(--font-dm-sans)",
      }}
    >
      <span style={{ fontFamily: "var(--font-jersey)", fontSize: "22px", color: "#fff", marginRight: "4px" }}>HMO</span>
      <nav style={{ display: "flex", gap: "4px", flex: 1, overflowX: "auto" }}>
        {links.map((l) => {
          const active = pathname === l.href || pathname.startsWith(l.href + "/");
          return (
            <Link
              key={l.href}
              href={l.href}
              style={{
                display: "inline-flex",
                alignItems: "center",
                minHeight: "44px",
                padding: "0 12px",
                borderRadius: "99px",
                fontSize: "14px",
                whiteSpace: "nowrap",
                textDecoration: "none",
                color: active ? "#000" : "rgba(255,255,255,0.7)",
                background: active ? "#fff" : "transparent",
              }}
            >
              {l.label}
            </Link>
          );
        })}
      </nav>
      <div style={{ position: "relative" }}>
        <button
          onClick={() => setMenuOpen((v) => !v)}
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          style={{
            minHeight: "44px",
            minWidth: "44px",
            borderRadius: "99px",
            border: "1px solid rgba(255,255,255,0.15)",
            background: "transparent",
            color: "rgba(255,255,255,0.8)",
            fontSize: "13px",
            padding: "0 12px",
            cursor: "pointer",
          }}
        >
          {roleLabel} ▾
        </button>
        {menuOpen && (
          <div
            role="menu"
            style={{
              position: "absolute",
              right: 0,
              top: "52px",
              width: "240px",
              background: "#111",
              border: "1px solid rgba(255,255,255,0.15)",
              borderRadius: "12px",
              padding: "12px",
              display: "flex",
              flexDirection: "column",
              gap: "8px",
            }}
          >
            <span style={{ color: "rgba(255,255,255,0.5)", fontSize: "12px", wordBreak: "break-all" }}>{me.user.email}</span>
            <button disabled={busy} onClick={() => logout(false)} style={menuItem}>
              Log out
            </button>
            <button disabled={busy} onClick={() => logout(true)} style={{ ...menuItem, color: "#f87171" }}>
              Log out on all devices
            </button>
          </div>
        )}
      </div>
    </header>
  );
}

const menuItem: React.CSSProperties = {
  minHeight: "44px",
  textAlign: "left",
  background: "rgba(255,255,255,0.06)",
  border: "none",
  borderRadius: "8px",
  color: "#fff",
  fontSize: "14px",
  padding: "0 12px",
  cursor: "pointer",
  fontFamily: "var(--font-dm-sans)",
};
