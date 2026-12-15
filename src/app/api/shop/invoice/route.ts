import { createHash } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { ownShop } from "@/lib/shop-loan";
import { prisma } from "@/lib/prisma";
import { callPythonBackend, PythonBackendError } from "@/lib/zerotrust";
import { sniffMimeType } from "@/lib/shop-onboarding";
import { shopBlockOf } from "@/lib/shop-status";

const MAX_INVOICE_BYTES = 4 * 1024 * 1024;

const mimeOf = (bytes: Uint8Array) => {
  const webp = bytes.length > 12 && String.fromCharCode(...bytes.slice(0, 4)) === "RIFF" &&
    String.fromCharCode(...bytes.slice(8, 12)) === "WEBP";
  return webp ? "image/webp" : sniffMimeType(bytes);
};

/** Reason code from a FastAPI error body ({"error": {"reason": ...}}), if any. */
function upstreamReason(err: PythonBackendError): string | null {
  try {
    const body = JSON.parse(err.upstreamBody) as { error?: { reason?: unknown } };
    return typeof body.error?.reason === "string" ? body.error.reason : null;
  } catch {
    return null;
  }
}

// An approved shop uploads a supplier invoice. The AI reader (Gemini vision, FastAPI Tier 0) transcribes it;
// the owner then confirms or corrects every field before any quote. Without a reader the owner types them.
export async function POST(req: NextRequest) {
  const { ctx, shop } = await ownShop();
  if (!ctx) return NextResponse.json({ error: "unauthenticated" }, { status: 401 });
  if (!shop) return NextResponse.json({ error: "no_shop_profile" }, { status: 404 });
  const block = shopBlockOf(shop.status);
  if (block) return NextResponse.json({ error: block.error }, { status: block.status });

  const form = await req.formData().catch(() => null);
  const file = form?.get("invoice");
  if (!file || typeof file === "string") return NextResponse.json({ error: "invoice_missing" }, { status: 400 });
  if (file.size === 0 || file.size > MAX_INVOICE_BYTES) return NextResponse.json({ error: "invoice_too_large" }, { status: 400 });
  const bytes = new Uint8Array(await file.arrayBuffer());
  const mimeType = mimeOf(bytes);
  if (!mimeType) return NextResponse.json({ error: "invoice_type_not_allowed" }, { status: 400 });

  let extraction: Record<string, unknown> | null = null;
  let readerError: string | null = null;
  try {
    extraction = await callPythonBackend<Record<string, unknown>>("/api/kendra/invoice/read", {
      mime_type: mimeType,
      data_base64: Buffer.from(bytes).toString("base64"),
    });
  } catch (err) {
    readerError = err instanceof PythonBackendError ? upstreamReason(err) ?? `READER_HTTP_${err.status}` : "READER_UNREACHABLE";
  }
  const knownSuppliers = extraction?.known_suppliers;
  if (extraction) delete extraction.known_suppliers;

  const row = await prisma.invoiceDocument.create({
    data: {
      profileId: shop.id,
      fileName: file.name.slice(0, 120) || "invoice",
      mimeType,
      sizeBytes: bytes.length,
      sha256: createHash("sha256").update(bytes).digest("hex"),
      data: Buffer.from(bytes),
      reader: extraction ? "GEMINI_2_5_FLASH" : "MANUAL",
      extraction: (extraction ?? undefined) as object | undefined,
    },
    select: { id: true, reader: true, sha256: true },
  });
  return NextResponse.json(
    { invoiceId: row.id, reader: row.reader, sha256: row.sha256, extraction, readerError, knownSuppliers: knownSuppliers ?? null },
    { status: 201 },
  );
}
