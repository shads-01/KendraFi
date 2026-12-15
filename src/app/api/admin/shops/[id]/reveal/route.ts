import { readJson, requestMeta, withAdminRoute } from "@/lib/admin/http";
import { revealPii } from "@/lib/admin/queries/shops";

// POST /api/admin/shops/:id/reveal {field, reason} — one unmasked field after its PII_REVEAL audit row (5/min).
export const dynamic = "force-dynamic";

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return withAdminRoute(
    req,
    "pii:reveal",
    async (admin, requestId) => {
      const body = await readJson(req);
      const value = await revealPii(admin, id, body.field, body.reason, requestMeta(req, requestId));
      return { field: body.field, value };
    },
    { bucket: "reveal" },
  );
}
