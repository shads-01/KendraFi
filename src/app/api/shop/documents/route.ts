import { createHash } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { ownShop } from "@/lib/shop-loan";
import { prisma } from "@/lib/prisma";
import { checkDocument } from "@/lib/shop-onboarding";
import { shopBlockOf } from "@/lib/shop-status";

const MAX_REQUEST_DOCUMENT_BYTES = 4 * 1024 * 1024;
// shortcut: a flat daily cap stops one shop filling Postgres with blobs; move to a Storage bucket quota when bytes move there.
const DAILY_UPLOAD_CAP = 30;

// An approved shop uploads a supporting document (trade licence, past receipts, …) for a loan request.
// The bytes stay private (RLS deny-all); only the id goes back, and /quote checks the id belongs to this shop.
export async function POST(req: NextRequest) {
  const { ctx, shop } = await ownShop();
  if (!ctx) return NextResponse.json({ error: "unauthenticated" }, { status: 401 });
  if (!shop) return NextResponse.json({ error: "no_shop_profile" }, { status: 404 });
  const block = shopBlockOf(shop.status);
  if (block) return NextResponse.json({ error: block.error }, { status: block.status });

  const form = await req.formData().catch(() => null);
  const file = form?.get("document");
  if (!file || typeof file === "string") return NextResponse.json({ error: "document_missing" }, { status: 400 });
  if (file.size > MAX_REQUEST_DOCUMENT_BYTES) return NextResponse.json({ error: "document_too_large" }, { status: 400 });
  const bytes = new Uint8Array(await file.arrayBuffer());
  const checked = checkDocument(bytes);
  if ("error" in checked) return NextResponse.json(checked, { status: 400 });

  const since = new Date(Date.now() - 86_400_000);
  const recent = await prisma.requestDocument.count({ where: { profileId: shop.id, createdAt: { gte: since } } });
  if (recent >= DAILY_UPLOAD_CAP) return NextResponse.json({ error: "document_daily_limit" }, { status: 429 });

  const row = await prisma.requestDocument.create({
    data: {
      profileId: shop.id,
      fileName: file.name.slice(0, 120) || "document",
      mimeType: checked.mimeType,
      sizeBytes: bytes.length,
      sha256: createHash("sha256").update(bytes).digest("hex"),
      data: Buffer.from(bytes),
    },
    select: { id: true, fileName: true, mimeType: true, sizeBytes: true },
  });
  return NextResponse.json({ document: row }, { status: 201 });
}
