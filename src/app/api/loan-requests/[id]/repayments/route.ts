import { NextResponse } from "next/server";
import { authzErrorResponse, requirePermission } from "@/lib/auth-context";
import { callerShop } from "@/lib/guarantees";
import { isUuid, loadRequest, roleOf } from "@/lib/loan-requests";
import { parseAmount, repay, settlementView } from "@/lib/loan-settlement";

type Params = { params: Promise<{ id: string }> };
const notFound = () => NextResponse.json({ error: "not_found" }, { status: 404 });

// POST /api/loan-requests/:id/repayments {amount_bdt} — the borrower records a repayment (test ledger). The engine
// splits it into principal and each guarantor's fee; the last one marks the loan REPAID.
export async function POST(req: Request, { params }: Params) {
  try {
    const ctx = await requirePermission("loan:repay");
    const { id } = await params;
    if (!isUuid(id)) return notFound();
    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    const amount = parseAmount(body?.amount_bdt);
    if (amount === null) return NextResponse.json({ error: "invalid_amount" }, { status: 400 });
    const shop = await callerShop(ctx);
    if (!shop) return notFound();
    const row = await loadRequest(id);
    if (!row || !roleOf(row, shop.id)) return notFound();

    const result = await repay(id, shop.id, amount);
    if ("error" in result) return NextResponse.json({ error: result.error }, { status: result.status });
    const fresh = await loadRequest(id);
    return NextResponse.json({ payment: result.plan.payment, settlement: await settlementView(fresh!, shop.id) }, { status: 201 });
  } catch (e) {
    return authzErrorResponse(e);
  }
}
