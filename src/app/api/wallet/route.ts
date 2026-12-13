import { NextRequest, NextResponse } from "next/server";
import { authzErrorResponse, requirePermission } from "@/lib/auth-context";
import { callerShop } from "@/lib/guarantees";
import { walletView } from "@/lib/wallet";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// GET /api/wallet?cursor= — the caller's own wallet: balance, wallet number, totals and history (50 per page).
export async function GET(req: NextRequest) {
  try {
    const ctx = await requirePermission("wallet:read");
    const shop = await callerShop(ctx);
    if (!shop) return NextResponse.json({ hasShop: false });
    const cursor = req.nextUrl.searchParams.get("cursor");
    if (cursor !== null && !UUID.test(cursor)) return NextResponse.json({ error: "invalid_cursor" }, { status: 400 });
    return NextResponse.json({ hasShop: true, ...(await walletView(shop.id, 50, cursor ?? undefined)) });
  } catch (e) {
    return authzErrorResponse(e);
  }
}
