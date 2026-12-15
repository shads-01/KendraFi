import type { ReactNode } from "react";
import { AdminShell } from "@/components/admin/AdminShell";
import { getAdminContext } from "@/lib/admin/guard";
import { canAdmin } from "@/lib/admin/rbac";

export const dynamic = "force-dynamic";

// The layout only decides which links to show. Every page enforces its own permission on the server
// (requireAdminPage); middleware and layout are never the gate.
export default async function AdminLayout({ children }: { children: ReactNode }) {
  const ctx = await getAdminContext("dashboard:read");
  const links = [
    { href: "/admin", en: "Overview", bn: "সারসংক্ষেপ" },
    ...(ctx && canAdmin(ctx.role, "kyb:read") ? [{ href: "/admin/kyb", en: "KYB review", bn: "KYB পর্যালোচনা" }] : []),
    ...(ctx && canAdmin(ctx.role, "shop:read") ? [{ href: "/admin/shops", en: "Shops", bn: "দোকান" }] : []),
    ...(ctx && canAdmin(ctx.role, "audit:read_own") ? [{ href: "/admin/audit", en: "Audit", bn: "অডিট" }] : []),
    { href: "/admin/mfa", en: "Security", bn: "নিরাপত্তা" },
  ];
  return <AdminShell links={links}>{children}</AdminShell>;
}
