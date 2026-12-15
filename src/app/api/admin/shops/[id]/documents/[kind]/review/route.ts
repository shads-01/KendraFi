import { readJson, requestMeta, withAdminRoute } from "@/lib/admin/http";
import { reviewKybDocument } from "@/lib/admin/actions/kyb";

// POST /api/admin/shops/:id/documents/:kind/review {decision, note, expectedSha256}
export const dynamic = "force-dynamic";

export async function POST(req: Request, { params }: { params: Promise<{ id: string; kind: string }> }) {
  const { id, kind } = await params;
  return withAdminRoute(req, "kyb:review", async (admin, requestId) => {
    const body = await readJson(req);
    return reviewKybDocument(
      admin,
      id,
      kind,
      { decision: body.decision, note: body.note, expectedSha256: body.expectedSha256 },
      requestMeta(req, requestId),
    );
  });
}
