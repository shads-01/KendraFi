import { NextResponse } from "next/server";
import { requestMeta, withAdminRoute } from "@/lib/admin/http";
import { viewKybDocument } from "@/lib/admin/actions/kyb";
import { AdminError } from "@/lib/admin/guard";

// GET /api/admin/shops/:id/documents/:kind — the exact current bytes, streamed only after the DOC_VIEW audit row
// (with this version's SHA-256) is committed. The hash is returned so a review is bound to what was displayed.
export const dynamic = "force-dynamic";

const EXT: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "application/pdf": "pdf" };

export async function GET(req: Request, { params }: { params: Promise<{ id: string; kind: string }> }) {
  const { id, kind } = await params;
  return withAdminRoute(req, "kyb:read_document", async (admin, requestId) => {
    const doc = await viewKybDocument(admin, id, kind, requestMeta(req, requestId));
    const ext = EXT[doc.mimeType];
    if (!ext) throw new AdminError(404, "not_found");
    return new NextResponse(new Uint8Array(doc.data), {
      status: 200,
      headers: {
        "Content-Type": doc.mimeType,
        "Content-Length": String(doc.data.length),
        "Content-Disposition": `inline; filename="${doc.kind.toLowerCase()}.${ext}"`,
        "X-Content-Type-Options": "nosniff",
        "X-Frame-Options": "SAMEORIGIN",
        "Content-Security-Policy": "frame-ancestors 'self'",
        "Referrer-Policy": "no-referrer",
        "X-Document-Sha256": doc.sha256,
        "X-Document-Id": doc.id,
      },
    });
  });
}
