import { NextResponse } from "next/server";
import { authzErrorResponse, requirePermission } from "@/lib/auth-context";
import { callerShop } from "@/lib/guarantees";
import { autopilotEnabled, isUuid, loadRequest, roleOf, simulateDefault } from "@/lib/loan-requests";
import { settlementView } from "@/lib/loan-settlement";

type Params = { params: Promise<{ id: string }> };
const notFound = () => NextResponse.json({ error: "not_found" }, { status: 404 });

// POST /api/loan-requests/:id/default — demo only (DEMO_AUTOPILOT): the borrower skips the remaining instalments and
// the real default runs as if grace had ended (guarantees called, fine charged, everyone notified). Logged as a demo.
export async function POST(_req: Request, { params }: Params) {
  try {
    if (!autopilotEnabled()) return NextResponse.json({ error: "demo_disabled" }, { status: 400 });
    const ctx = await requirePermission("loan:repay");
    const { id } = await params;
    if (!isUuid(id)) return notFound();
    const shop = await callerShop(ctx);
    if (!shop) return notFound();
    const row = await loadRequest(id);
    if (!row || !roleOf(row, shop.id)) return notFound();
    if (row.borrowerProfileId !== shop.id) return NextResponse.json({ error: "borrower_only" }, { status: 403 });

    const result = await simulateDefault(id, shop.id);
    if ("error" in result) return NextResponse.json({ error: result.error }, { status: result.status });
    const fresh = await loadRequest(id);
    return NextResponse.json({ settlement: await settlementView(fresh!, shop.id) }, { status: 201 });
  } catch (e) {
    return authzErrorResponse(e);
  }
}
