import { NextRequest, NextResponse } from "next/server";
import { authzErrorResponse, requirePermission } from "@/lib/auth-context";
import { callerShop } from "@/lib/guarantees";
import { NEGOTIATION_SUMMARY, toNegotiationView } from "@/lib/negotiations";
import { prisma } from "@/lib/prisma";

const STATUS = /^[A-Z_]{2,64}$/;

// GET /api/kendra/negotiations?status=&limit= — the caller's shop's past bidding logs, newest first (summaries).
export async function GET(req: NextRequest) {
  try {
    const ctx = await requirePermission("negotiation:read");
    const status = req.nextUrl.searchParams.get("status");
    if (status !== null && !STATUS.test(status)) return NextResponse.json({ error: "invalid_status" }, { status: 400 });
    const rawLimit = req.nextUrl.searchParams.get("limit");
    const limit = rawLimit === null ? 50 : Number(rawLimit);
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) return NextResponse.json({ error: "invalid_limit" }, { status: 400 });

    const shop = await callerShop(ctx);
    if (!shop) return NextResponse.json({ negotiations: [], hasShop: false });
    const rows = await prisma.negotiationLog.findMany({
      where: { profileId: shop.id, ...(status ? { status } : {}) },
      orderBy: { createdAt: "desc" },
      take: limit,
      select: NEGOTIATION_SUMMARY,
    });
    return NextResponse.json({ negotiations: rows.map((r) => toNegotiationView(r, false)), hasShop: true });
  } catch (e) {
    return authzErrorResponse(e);
  }
}
