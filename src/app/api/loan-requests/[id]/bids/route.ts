import { NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { authzErrorResponse, requirePermission } from "@/lib/auth-context";
import { callerShop } from "@/lib/guarantees";
import {
  event,
  isUuid,
  latestBids,
  loadRequest,
  parseBid,
  refreshLiveClearing,
  roleOf,
  runClearing,
  settleIfDue,
  toDetailView,
} from "@/lib/loan-requests";
import { prisma } from "@/lib/prisma";
import { PythonBackendError } from "@/lib/zerotrust";

type Params = { params: Promise<{ id: string }> };
const notFound = () => NextResponse.json({ error: "not_found" }, { status: 404 });

async function memberContext(id: string) {
  const ctx = await requirePermission("bid:place");
  if (!isUuid(id)) return { error: notFound() };
  const shop = await callerShop(ctx);
  if (!shop) return { error: notFound() };
  const row = await loadRequest(id);
  const role = row ? roleOf(row, shop.id) : null;
  if (!row || !role) return { error: notFound() };
  if (role !== "MEMBER") return { error: NextResponse.json({ error: "not_a_member" }, { status: 403 }) };
  if (row.status !== "BIDDING") return { error: NextResponse.json({ error: "round_closed" }, { status: 409 }) };
  if (row.roundDeadline && row.roundDeadline <= new Date()) {
    await settleIfDue(id).catch(() => undefined);
    return { error: NextResponse.json({ error: "round_closed" }, { status: 409 }) };
  }
  return { shop, row };
}

// POST /api/loan-requests/:id/bids — a member bids (or re-bids) share_bps + rate_bps for the current round.
// ?dry_run=1 returns the engine's verdict on the group with this bid, and stores nothing.
export async function POST(req: Request, { params }: Params): Promise<NextResponse> {
  try {
    const { id } = await params;
    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body || typeof body !== "object") return NextResponse.json({ error: "invalid_json" }, { status: 400 });
    const bid = parseBid(body);
    if ("error" in bid) return NextResponse.json(bid, { status: 400 });
    const m = await memberContext(id);
    if (m.error) return m.error;
    const { shop, row } = m as { shop: NonNullable<typeof m.shop>; row: NonNullable<typeof m.row> };

    if (new URL(req.url).searchParams.get("dry_run") === "1") {
      const others = latestBids(row).filter((b) => b.guarantorProfileId !== shop.id);
      const mine = { id: "preview", guarantorProfileId: shop.id, shareBps: bid.shareBps, rateBps: bid.rateBps, createdAt: new Date() };
      try {
        return NextResponse.json({ preview: await runClearing(row, [...others, mine]) });
      } catch (e) {
        const status = e instanceof PythonBackendError && e.status < 500 ? e.status : 502;
        return NextResponse.json({ error: "rate_engine_unavailable" }, { status });
      }
    }

    await prisma.$transaction(async (tx) => {
      const replaced = await tx.guaranteeBid.updateMany({
        where: { loanRequestId: id, guarantorProfileId: shop.id, round: row.round, status: "ACTIVE" },
        data: { status: "SUPERSEDED" },
      });
      // Carry-forward bids from earlier rounds are replaced by this one.
      await tx.guaranteeBid.updateMany({
        where: { loanRequestId: id, guarantorProfileId: shop.id, round: { lt: row.round }, status: "ACTIVE" },
        data: { status: "SUPERSEDED" },
      });
      await tx.guaranteeBid.create({
        data: { loanRequestId: id, guarantorProfileId: shop.id, round: row.round, shareBps: bid.shareBps, rateBps: bid.rateBps },
      });
      await event(tx, id, row.round, "SHOP", replaced.count ? "BID_EDITED" : "BID_PLACED", { share_bps: bid.shareBps, rate_bps: bid.rateBps }, shop.id);
    });

    // Closes the round at once when every member has bid; otherwise shows the engine's live verdict.
    await settleIfDue(id).catch((e) => console.error("settle failed", id, e));
    await refreshLiveClearing(id).catch((e) => console.error("live clearing failed", id, e));
    const fresh = await loadRequest(id);
    return NextResponse.json({ request: toDetailView(fresh!, shop.id) }, { status: 201 });
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
      return NextResponse.json({ error: "concurrent_bid" }, { status: 409 });
    }
    return authzErrorResponse(e);
  }
}

// DELETE /api/loan-requests/:id/bids — the member withdraws its bid (every live round) while bidding is open.
export async function DELETE(_req: Request, { params }: Params): Promise<NextResponse> {
  try {
    const { id } = await params;
    const m = await memberContext(id);
    if (m.error) return m.error;
    const { shop, row } = m as { shop: NonNullable<typeof m.shop>; row: NonNullable<typeof m.row> };
    const done = await prisma.$transaction(async (tx) => {
      const gone = await tx.guaranteeBid.updateMany({
        where: { loanRequestId: id, guarantorProfileId: shop.id, status: "ACTIVE" },
        data: { status: "WITHDRAWN" },
      });
      if (gone.count) await event(tx, id, row.round, "SHOP", "BID_WITHDRAWN", {}, shop.id);
      return gone.count > 0;
    });
    if (!done) return NextResponse.json({ error: "no_bid" }, { status: 409 });
    await refreshLiveClearing(id).catch((e) => console.error("live clearing failed", id, e));
    const fresh = await loadRequest(id);
    return NextResponse.json({ request: toDetailView(fresh!, shop.id) });
  } catch (e) {
    return authzErrorResponse(e);
  }
}
