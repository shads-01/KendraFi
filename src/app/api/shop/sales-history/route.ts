import { createHash } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { ownShop } from "@/lib/shop-loan";
import { prisma } from "@/lib/prisma";
import { parseStatementCsv, STATEMENT_MAX_BYTES } from "@/lib/shop-statement";

const summary = {
  fileName: true, rowCount: true, firstDate: true, lastDate: true, cSubBdt: true, createdAt: true,
} as const;

const view = (row: { fileName: string; rowCount: number; firstDate: Date; lastDate: Date; cSubBdt: unknown; createdAt: Date } | null) =>
  row && {
    fileName: row.fileName,
    rowCount: row.rowCount,
    firstDate: row.firstDate.toISOString().slice(0, 10),
    lastDate: row.lastDate.toISOString().slice(0, 10),
    cSubBdt: Number(row.cSubBdt),
    uploadedAt: row.createdAt.toISOString(),
  };

// The signed-in owner's latest uploaded statement: dates and counts only, never the rows themselves.
export async function GET() {
  const { ctx, shop } = await ownShop();
  if (!ctx) return NextResponse.json({ error: "unauthenticated" }, { status: 401 });
  if (!shop) return NextResponse.json({ error: "no_shop_profile" }, { status: 404 });
  const row = await prisma.shopSalesHistory.findFirst({
    where: { profileId: shop.id }, orderBy: { createdAt: "desc" }, select: summary,
  });
  return NextResponse.json({ history: view(row) });
}

// Upload a new MFS statement CSV plus the owner's daily household cost. The newest upload is the evidence.
export async function POST(req: NextRequest) {
  const { ctx, shop } = await ownShop();
  if (!ctx) return NextResponse.json({ error: "unauthenticated" }, { status: 401 });
  if (!shop) return NextResponse.json({ error: "no_shop_profile" }, { status: 404 });

  const form = await req.formData().catch(() => null);
  const file = form?.get("statement");
  const cSubRaw = form?.get("c_sub_bdt");
  if (!file || typeof file === "string") return NextResponse.json({ error: "statement_missing" }, { status: 400 });
  if (file.size > STATEMENT_MAX_BYTES) return NextResponse.json({ error: "statement_too_large" }, { status: 400 });
  const cSub = typeof cSubRaw === "string" ? Number(cSubRaw) : NaN;
  if (!Number.isFinite(cSub) || cSub < 0 || cSub > 1_000_000)
    return NextResponse.json({ error: "invalid_household_cost" }, { status: 400 });

  const bytes = new Uint8Array(await file.arrayBuffer());
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return NextResponse.json({ error: "statement_not_text" }, { status: 400 });
  }
  const parsed = parseStatementCsv(text, shop.organizationId);
  if ("error" in parsed) {
    const e = parsed.error;
    return NextResponse.json(typeof e === "string" ? { error: e } : { error: e.error, line: e.line }, { status: 400 });
  }

  const row = await prisma.shopSalesHistory.create({
    data: {
      profileId: shop.id,
      fileName: file.name.slice(0, 120) || "statement.csv",
      sha256: createHash("sha256").update(bytes).digest("hex"),
      cSubBdt: cSub,
      transfers: parsed.transfers as unknown as object,
      rowCount: parsed.transfers.length,
      firstDate: new Date(`${parsed.firstDate}T00:00:00Z`),
      lastDate: new Date(`${parsed.lastDate}T00:00:00Z`),
    },
    select: summary,
  });
  return NextResponse.json({ history: view(row) }, { status: 201 });
}
