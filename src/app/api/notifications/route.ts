import { NextResponse } from "next/server";
import { authzErrorResponse, requirePermission } from "@/lib/auth-context";
import { callerShop } from "@/lib/guarantees";
import { prisma } from "@/lib/prisma";

const TAKE = 50;

// GET /api/notifications — the caller shop's inbox, newest first (e.g. "your guarantee was called").
export async function GET() {
  try {
    const ctx = await requirePermission("bid:read");
    const shop = await callerShop(ctx);
    if (!shop) return NextResponse.json({ items: [] });
    const rows = await prisma.notification.findMany({ where: { profileId: shop.id }, orderBy: { createdAt: "desc" }, take: TAKE });
    return NextResponse.json({
      items: rows.map((n) => ({
        id: n.id, kind: n.kind, titleEn: n.titleEn, titleBn: n.titleBn, bodyEn: n.bodyEn, bodyBn: n.bodyBn,
        loanRequestId: n.loanRequestId, read: n.readAt !== null, at: n.createdAt.toISOString(),
      })),
    });
  } catch (e) {
    return authzErrorResponse(e);
  }
}

// POST /api/notifications {action: "read_all"} — marks the caller's own inbox read.
export async function POST(req: Request) {
  try {
    const ctx = await requirePermission("bid:read");
    const body = (await req.json().catch(() => null)) as { action?: unknown } | null;
    if (body?.action !== "read_all") return NextResponse.json({ error: "invalid_action" }, { status: 400 });
    const shop = await callerShop(ctx);
    if (!shop) return NextResponse.json({ updated: 0 });
    const r = await prisma.notification.updateMany({ where: { profileId: shop.id, readAt: null }, data: { readAt: new Date() } });
    return NextResponse.json({ updated: r.count });
  } catch (e) {
    return authzErrorResponse(e);
  }
}
