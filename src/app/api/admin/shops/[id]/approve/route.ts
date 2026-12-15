import { readJson, requestMeta, withAdminRoute } from "@/lib/admin/http";
import { decideShop } from "@/lib/admin/actions/kyb";

// POST /api/admin/shops/:id/approve {reason, reasonBn?, confirmReview?}
// confirmReview: true confirms an already-APPROVED legacy-backlog shop without a status transition.
export const dynamic = "force-dynamic";

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return withAdminRoute(req, "kyb:decide", async (admin, requestId) => {
    const body = await readJson(req);
    const decision = body.confirmReview === true ? "CONFIRM_REVIEW" : "APPROVE";
    return decideShop(admin, id, decision, body.reason, body.reasonBn, requestMeta(req, requestId));
  });
}
