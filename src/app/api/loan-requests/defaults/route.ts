import { NextResponse } from "next/server";
import { authzErrorResponse, requirePermission } from "@/lib/auth-context";
import { callerShop } from "@/lib/guarantees";
import { dueWhere, settleIfDue } from "@/lib/loan-requests";
import { defaultsFor } from "@/lib/loan-settlement";
import { prisma } from "@/lib/prisma";

// GET /api/loan-requests/defaults — defaulted neighbour loans the caller borrowed or backed: what was owed, each
// guarantee called, the fine. Scoped to the caller's shop; no id is taken from the client.
export async function GET() {
  try {
    const ctx = await requirePermission("bid:read");
    const shop = await callerShop(ctx);
    if (!shop) return NextResponse.json({ items: [], hasShop: false });
    // A loan past its grace defaults before the list is read.
    const due = await prisma.loanRequest.findMany({
      where: { AND: [dueWhere(), { status: "DISBURSED" }, { OR: [{ borrowerProfileId: shop.id }, { guarantees: { some: { guarantorProfileId: shop.id } } }] }] },
      select: { id: true },
      take: 20,
    });
    for (const d of due) await settleIfDue(d.id).catch((e) => console.error("settle failed", d.id, e));
    return NextResponse.json({ ...(await defaultsFor(shop.id)), hasShop: true });
  } catch (e) {
    return authzErrorResponse(e);
  }
}
