import { NextResponse } from "next/server";
import { authzErrorResponse, requirePermission } from "@/lib/auth-context";
import { callerShop } from "@/lib/guarantees";
import { isUuid, loadRequest, roleOf } from "@/lib/loan-requests";
import { disburse, settlementView } from "@/lib/loan-settlement";

type Params = { params: Promise<{ id: string }> };
const notFound = () => NextResponse.json({ error: "not_found" }, { status: 404 });
const HASH = /^0x[0-9a-f]{64}$/;

// POST /api/loan-requests/:id/disburse {terms_hash} — the borrower releases the agreed loan straight to the supplier.
// Every safety gate runs again first. ADR-0008 Option A: recorded in the test ledger; no real money, not on-chain.
export async function POST(req: Request, { params }: Params) {
  try {
    const ctx = await requirePermission("loan:disburse");
    const { id } = await params;
    if (!isUuid(id)) return notFound();
    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    const termsHash = body?.terms_hash;
    if (typeof termsHash !== "string" || !HASH.test(termsHash)) return NextResponse.json({ error: "invalid_terms_hash" }, { status: 400 });
    if (body?.confirm !== true) return NextResponse.json({ error: "confirm_required" }, { status: 400 });
    const shop = await callerShop(ctx);
    if (!shop) return notFound();
    const row = await loadRequest(id);
    if (!row || !roleOf(row, shop.id)) return notFound();

    const result = await disburse(id, shop.id, termsHash);
    if ("error" in result) return NextResponse.json({ error: result.error, ...result.extra }, { status: result.status });
    const fresh = await loadRequest(id);
    return NextResponse.json({ settlement: await settlementView(fresh!, shop.id) }, { status: 201 });
  } catch (e) {
    return authzErrorResponse(e);
  }
}
