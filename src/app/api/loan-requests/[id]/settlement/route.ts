import { NextResponse } from "next/server";
import { authzErrorResponse, requirePermission } from "@/lib/auth-context";
import { callerShop } from "@/lib/guarantees";
import { isUuid, loadRequest, roleOf, settleIfDue } from "@/lib/loan-requests";
import { settlementView } from "@/lib/loan-settlement";

type Params = { params: Promise<{ id: string }> };
const notFound = () => NextResponse.json({ error: "not_found" }, { status: 404 });

// GET /api/loan-requests/:id/settlement — Step 3 and Step 4: safety gates, supplier payout, repayment split,
// money at risk and the default preview. Borrower or accepted guarantor only; anyone else gets 404.
export async function GET(_req: Request, { params }: Params) {
  try {
    const ctx = await requirePermission("bid:read");
    const { id } = await params;
    if (!isUuid(id)) return notFound();
    const shop = await callerShop(ctx);
    if (!shop) return notFound();
    const first = await loadRequest(id);
    const role = first ? roleOf(first, shop.id) : null;
    if (!first || (role !== "BORROWER" && role !== "MEMBER")) return notFound();
    await settleIfDue(id).catch((e) => console.error("settle failed", id, e));
    const row = await loadRequest(id);
    if (!row) return notFound();
    return NextResponse.json({ settlement: await settlementView(row, shop.id) });
  } catch (e) {
    return authzErrorResponse(e);
  }
}
