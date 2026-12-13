import { NextResponse } from "next/server";
import { authzErrorResponse, requirePermission } from "@/lib/auth-context";
import { callerShop } from "@/lib/guarantees";
import { exposureFor } from "@/lib/loan-settlement";
import { PythonBackendError } from "@/lib/zerotrust";

// GET /api/guarantees/exposure — the caller's own guarantee stakes, money at risk and fees across neighbour loans.
export async function GET() {
  try {
    const ctx = await requirePermission("bid:read");
    const shop = await callerShop(ctx);
    if (!shop) return NextResponse.json({ items: [], summary: null, hasShop: false });
    try {
      return NextResponse.json({ ...(await exposureFor(shop.id, ctx.organization.id)), hasShop: true });
    } catch (e) {
      if (e instanceof PythonBackendError) return NextResponse.json({ error: "rate_engine_unavailable" }, { status: 502 });
      throw e;
    }
  } catch (e) {
    return authzErrorResponse(e);
  }
}
