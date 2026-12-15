import { NextResponse } from "next/server";
import { authzErrorResponse, requirePermission } from "@/lib/auth-context";
import { callerShop } from "@/lib/guarantees";
import { applyAutoBids, isUuid, loadRequest, parseBid, roleOf, toDetailView } from "@/lib/loan-requests";
import { prisma } from "@/lib/prisma";
import { assertShopsApprovedInTx, commitmentFail } from "@/lib/shop-status";

type Params = { params: Promise<{ id: string }> };
const notFound = () => NextResponse.json({ error: "not_found" }, { status: 404 });

async function member(id: string) {
  const ctx = await requirePermission("bid:place");
  if (!isUuid(id)) return { error: notFound() };
  const shop = await callerShop(ctx);
  if (!shop) return { error: notFound() };
  const row = await loadRequest(id);
  const role = row ? roleOf(row, shop.id) : null;
  if (!row || !role) return { error: notFound() };
  if (role !== "MEMBER") return { error: NextResponse.json({ error: "not_a_member" }, { status: 403 }) };
  if (row.status !== "INVITING" && row.status !== "BIDDING") return { error: NextResponse.json({ error: "round_closed" }, { status: 409 }) };
  return { shopId: shop.id };
}

// PUT /api/loan-requests/:id/auto-bid {share_bps, rate_bps} — a member's standing rule: in every round they have not
// bid by hand, bid this share at this rate (same pack limits as a typed bid). Takes effect at once if bidding is open.
export async function PUT(req: Request, { params }: Params) {
  try {
    const { id } = await params;
    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body || typeof body !== "object") return NextResponse.json({ error: "invalid_json" }, { status: 400 });
    const bid = parseBid(body);
    if ("error" in bid) return NextResponse.json(bid, { status: 400 });
    const m = await member(id);
    if (m.error) return m.error;
    const shopId = m.shopId!;
    try {
      await prisma.$transaction(async (tx) => {
        await assertShopsApprovedInTx(tx, [shopId]);
        await tx.loanAutoBid.upsert({
          where: { loanRequestId_profileId: { loanRequestId: id, profileId: shopId } },
          create: { loanRequestId: id, profileId: shopId, maxShareBps: bid.shareBps, minRateBps: bid.rateBps },
          update: { maxShareBps: bid.shareBps, minRateBps: bid.rateBps, active: true },
        });
      });
    } catch (e) {
      const blocked = commitmentFail(e);
      if (blocked) return NextResponse.json({ error: blocked.error }, { status: blocked.status });
      throw e;
    }
    await applyAutoBids(id).catch((e) => console.error("auto-bid failed", id, e));
    const fresh = await loadRequest(id);
    return NextResponse.json({ request: toDetailView(fresh!, shopId) });
  } catch (e) {
    return authzErrorResponse(e);
  }
}

// DELETE /api/loan-requests/:id/auto-bid — turns the rule off (bids it already placed stay, like typed bids).
export async function DELETE(_req: Request, { params }: Params) {
  try {
    const { id } = await params;
    const m = await member(id);
    if (m.error) return m.error;
    const shopId = m.shopId!;
    await prisma.loanAutoBid.updateMany({ where: { loanRequestId: id, profileId: shopId }, data: { active: false } });
    const fresh = await loadRequest(id);
    return NextResponse.json({ request: toDetailView(fresh!, shopId) });
  } catch (e) {
    return authzErrorResponse(e);
  }
}
