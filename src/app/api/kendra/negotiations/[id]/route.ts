import { NextResponse } from "next/server";
import { authzErrorResponse, requirePermission } from "@/lib/auth-context";
import { callerShop } from "@/lib/guarantees";
import { NEGOTIATION_SUMMARY, toNegotiationView } from "@/lib/negotiations";
import { prisma } from "@/lib/prisma";

type Params = { params: Promise<{ id: string }> };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// GET /api/kendra/negotiations/:id — one full bidding log (every round, every vote) of the caller's shop.
export async function GET(_req: Request, { params }: Params) {
  try {
    const ctx = await requirePermission("negotiation:read");
    const { id } = await params;
    if (!UUID.test(id)) return NextResponse.json({ error: "not_found" }, { status: 404 });
    const shop = await callerShop(ctx);
    if (!shop) return NextResponse.json({ error: "not_found" }, { status: 404 });
    const row = await prisma.negotiationLog.findFirst({ where: { id, profileId: shop.id }, select: NEGOTIATION_SUMMARY });
    // Another shop's log is indistinguishable from none.
    if (!row) return NextResponse.json({ error: "not_found" }, { status: 404 });
    return NextResponse.json({ negotiation: toNegotiationView(row, true) });
  } catch (e) {
    return authzErrorResponse(e);
  }
}
