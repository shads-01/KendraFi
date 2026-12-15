import { readJson, requestMeta, withAdminRoute } from "@/lib/admin/http";
import { reinstateShop } from "@/lib/admin/actions/shops";

// POST /api/admin/shops/:id/reinstate {reason, reasonBn?} — SUSPENDED → APPROVED (SUPER_ADMIN only).
export const dynamic = "force-dynamic";

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return withAdminRoute(req, "shop:reinstate", async (admin, requestId) => {
    const body = await readJson(req);
    return reinstateShop(admin, id, body.reason, body.reasonBn, requestMeta(req, requestId));
  });
}
