import { createHash } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { authzErrorResponse, requirePermission } from "@/lib/auth-context";
import { prisma } from "@/lib/prisma";
import { checkDocument, DOCUMENT_KINDS, MAX_DOCUMENT_BYTES } from "@/lib/shop-onboarding";
import { replaceKybDocument, type DocumentKind } from "@/lib/kyb-documents";

// POST /api/profile/documents — re-upload one KYB document (trade licence, NID front/back). Under the profile lock it
// replaces the old file and goes back to PENDING_REVIEW; only an admin review marks it VERIFIED. Shop status policy
// (admin P0, design §9): APPROVED and REJECTED shops return to PENDING_REVIEW; PENDING_REVIEW and SUSPENDED stay.
export async function POST(req: NextRequest) {
  try {
    const ctx = await requirePermission("org:update");
    const shop = await prisma.shopProfile.findUnique({ where: { organizationId: ctx.organization.id }, select: { id: true } });
    if (!shop) return NextResponse.json({ error: "no_shop_profile" }, { status: 404 });
    const form = await req.formData().catch(() => null);
    const kind = form?.get("kind");
    if (typeof kind !== "string" || !(DOCUMENT_KINDS as readonly string[]).includes(kind)) return NextResponse.json({ error: "invalid_kind" }, { status: 400 });
    const file = form?.get("document");
    if (!file || typeof file === "string") return NextResponse.json({ error: "document_missing" }, { status: 400 });
    if (file.size > MAX_DOCUMENT_BYTES) return NextResponse.json({ error: "document_too_large" }, { status: 400 });
    const bytes = new Uint8Array(await file.arrayBuffer());
    const checked = checkDocument(bytes);
    if ("error" in checked) return NextResponse.json(checked, { status: 400 });

    const { shopStatus } = await replaceKybDocument(shop.id, kind as DocumentKind, {
      mimeType: checked.mimeType, sizeBytes: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex"),
      data: Buffer.from(bytes), fileName: file.name.slice(0, 120) || kind,
    });
    return NextResponse.json({ ok: true, kind, status: "PENDING_REVIEW", shopStatus }, { status: 201 });
  } catch (e) {
    return authzErrorResponse(e);
  }
}
