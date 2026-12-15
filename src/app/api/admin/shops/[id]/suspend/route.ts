import { readJson, requestMeta, withAdminRoute } from "@/lib/admin/http";
import { suspendShop } from "@/lib/admin/actions/shops";

// POST /api/admin/shops/:id/suspend {reason, reasonBn?} — APPROVED → SUSPENDED (SUPER_ADMIN, SUPPORT).
export const dynamic = "force-dynamic";

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return withAdminRoute(req, "shop:suspend", async (admin, requestId) => {
    const body = await readJson(req);
    return suspendShop(admin, id, body.reason, body.reasonBn, requestMeta(req, requestId));
  });
}
