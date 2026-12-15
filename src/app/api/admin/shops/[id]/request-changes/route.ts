import { readJson, requestMeta, withAdminRoute } from "@/lib/admin/http";
import { requestShopChanges } from "@/lib/admin/actions/kyb";

// POST /api/admin/shops/:id/request-changes {reason, reasonBn?} — notifies only the currently rejected kinds.
export const dynamic = "force-dynamic";

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return withAdminRoute(req, "kyb:decide", async (admin, requestId) => {
    const body = await readJson(req);
    return requestShopChanges(admin, id, body.reason, body.reasonBn, requestMeta(req, requestId));
  });
}
