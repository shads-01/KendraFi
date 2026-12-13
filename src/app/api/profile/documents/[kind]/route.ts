import { NextResponse } from "next/server";
import { authzErrorResponse, requirePermission } from "@/lib/auth-context";
import { prisma } from "@/lib/prisma";
import { DOCUMENT_KINDS } from "@/lib/shop-onboarding";

// GET /api/profile/documents/[kind] — the shop's own uploaded file, for its owner/admin to check. Never cached.
export async function GET(_req: Request, { params }: { params: Promise<{ kind: string }> }) {
  try {
    const ctx = await requirePermission("org:update");
    const { kind } = await params;
    if (!(DOCUMENT_KINDS as readonly string[]).includes(kind)) return NextResponse.json({ error: "invalid_kind" }, { status: 400 });
    const doc = await prisma.kybDocument.findFirst({
      where: { kind, profile: { organizationId: ctx.organization.id } },
      select: { data: true, mimeType: true },
    });
    if (!doc) return NextResponse.json({ error: "not_found" }, { status: 404 });
    return new NextResponse(new Uint8Array(doc.data), {
      headers: {
        "Content-Type": doc.mimeType,
        "Content-Disposition": "inline",
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox",
      },
    });
  } catch (e) {
    return authzErrorResponse(e);
  }
}
