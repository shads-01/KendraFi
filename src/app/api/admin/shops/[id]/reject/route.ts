import { readJson, requestMeta, withAdminRoute } from "@/lib/admin/http";
import { decideShop } from "@/lib/admin/actions/kyb";

// POST /api/admin/shops/:id/reject {reason, reasonBn?}
export const dynamic = "force-dynamic";

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return withAdminRoute(req, "kyb:decide", async (admin, requestId) => {
    const body = await readJson(req);
    return decideShop(admin, id, "REJECT", body.reason, body.reasonBn, requestMeta(req, requestId));
  });
}
