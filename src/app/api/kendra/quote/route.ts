import { NextRequest, NextResponse } from "next/server";
import { callPythonBackend, PythonBackendError } from "@/lib/zerotrust";
import { composeRequestText, latestStatement, ownShop, parseLoanFields, SHOP_AGENT_SEAT } from "@/lib/shop-loan";
import { prisma } from "@/lib/prisma";
import { shopBlockOf } from "@/lib/shop-status";

const AGENT_ID = /^AGT-\d{2}$/;

async function quote(body: Record<string, unknown>, echo: Record<string, unknown> = {}) {
  try {
    const data = await callPythonBackend<Record<string, unknown>>("/api/kendra/quote", body);
    return NextResponse.json({ ...data, ...echo });
  } catch (error: unknown) {
    const status = error instanceof PythonBackendError ? error.status : 500;
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Failed to quote the request" },
      { status },
    );
  }
}

// Dry-run quote (Tier 0 + firewall + Tier 2; no CNP, no chain, nothing stored).
// Signed-in shop: its confirmed invoice + its own uploaded statement are the evidence; nothing from the browser
// decides whose cash flows are read. Signed out: the public sandbox demo, as before. Only known fields are forwarded.
export async function POST(req: NextRequest) {
  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }

  const { ctx, shop } = await ownShop();
  if (ctx && shop) {
    if (shop.status !== "APPROVED") {
      const error = shopBlockOf(shop.status)?.error ?? "SHOP_VERIFICATION_PENDING";
      return NextResponse.json({ error }, { status: 403 });
    }
    const fields = parseLoanFields(body);
    if ("error" in fields) return NextResponse.json(fields, { status: 400 });
    const invoice = await prisma.invoiceDocument.findFirst({
      where: { id: fields.invoiceId, profileId: shop.id },
      select: { extraction: true },
    });
    if (!invoice) return NextResponse.json({ error: "INVOICE_NOT_FOUND" }, { status: 404 });
    const documents = fields.documentIds.length
      ? await prisma.requestDocument.findMany({
          where: { id: { in: fields.documentIds }, profileId: shop.id },
          select: { fileName: true },
        })
      : [];
    if (documents.length !== fields.documentIds.length) return NextResponse.json({ error: "DOCUMENT_NOT_FOUND" }, { status: 404 });
    const statement = await latestStatement(shop.id, shop.organizationId);
    if (!statement) return NextResponse.json({ error: "SALES_HISTORY_REQUIRED" }, { status: 409 });
    const text = composeRequestText(
      shop.shopName,
      fields,
      invoice.extraction as Parameters<typeof composeRequestText>[2],
      documents.map((d) => d.fileName),
    );
    return quote(
      {
        custom_text: text,
        borrower_agent_id: SHOP_AGENT_SEAT,
        supplier_id: fields.supplierId,
        amount_bdt: fields.amountBdt,
        tenor_days: fields.tenorDays,
        borrower_statement: statement,
      },
      // The client re-sends this text to /execute when the request is held, so the hold is recorded as asked.
      { request_text: text },
    );
  }

  const text = body?.custom_text;
  const borrower = body?.borrower_agent_id;
  if (typeof text !== "string" || text.trim().length < 5 || text.length > 1500 ||
      typeof borrower !== "string" || !AGENT_ID.test(borrower)) {
    return NextResponse.json({ error: "invalid_parameters" }, { status: 400 });
  }
  return quote({ custom_text: text, borrower_agent_id: borrower });
}
