import { withAdminRoute } from "@/lib/admin/http";
import { shopDetail, SHOP_TABS, type ShopTab } from "@/lib/admin/queries/shops";
import { ADMIN_TAB_PERMISSIONS, type AdminAction } from "@/lib/admin/rbac";

// GET /api/admin/shops/:id?tab=profile|documents|team|wallet|loans|group|evidence|notifications|activity
// The gate is the tab's own permission; the query checks it again before reading.
export const dynamic = "force-dynamic";

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const tab = new URL(req.url).searchParams.get("tab") ?? "profile";
  const action: AdminAction = (SHOP_TABS as string[]).includes(tab)
    ? ADMIN_TAB_PERMISSIONS[tab as ShopTab]
    : "shop:read";
  return withAdminRoute(req, action, async (admin) => shopDetail(id, tab, admin));
}
