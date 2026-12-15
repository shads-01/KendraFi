import { NextResponse } from "next/server";
import { authzErrorResponse, requirePermission } from "@/lib/auth-context";
import { prisma } from "@/lib/prisma";
import { callerShop, GUARANTEE_SELECT, parseGuaranteeAction, toGuaranteeView } from "@/lib/guarantees";
import { afterInviteAnswered, event } from "@/lib/loan-requests";
import { assertShopsApprovedInTx, shopErrorResponse } from "@/lib/shop-status";

type Params = { params: Promise<{ id: string }> };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NEXT_STATUS = { accept: "ACCEPTED", decline: "DECLINED", cancel: "CANCELLED" } as const;

// PATCH /api/guarantees/:id — the asked shop accepts or declines; the asking shop cancels. Only while PENDING.
export async function PATCH(request: Request, { params }: Params) {
  try {
    const ctx = await requirePermission("guarantee:respond");
    const { id } = await params;
    if (!UUID.test(id)) return NextResponse.json({ error: "not_found" }, { status: 404 });
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body) return NextResponse.json({ error: "invalid_json" }, { status: 400 });
    const parsed = parseGuaranteeAction(body);
    if ("error" in parsed) return NextResponse.json(parsed, { status: 400 });

    const shop = await callerShop(ctx);
    if (!shop) return NextResponse.json({ error: "no_shop_profile" }, { status: 404 });
    const row = await prisma.guaranteeRequest.findUnique({
      where: { id },
      select: { borrowerProfileId: true, guarantorProfileId: true, status: true, loanRequestId: true },
    });
    // Not a party to it: indistinguishable from not existing.
    if (!row || (row.borrowerProfileId !== shop.id && row.guarantorProfileId !== shop.id)) {
      return NextResponse.json({ error: "not_found" }, { status: 404 });
    }
    const mine = parsed.action === "cancel" ? row.borrowerProfileId === shop.id : row.guarantorProfileId === shop.id;
    if (!mine) return NextResponse.json({ error: "forbidden" }, { status: 403 });

    // Atomic: only a still-PENDING request changes, so two answers can never both land.
    // Accepting a guarantee commits the shop, so it must be APPROVED under lock (design §10).
    const { count } = await prisma.$transaction(async (tx) => {
      if (parsed.action === "accept") await assertShopsApprovedInTx(tx, [shop.id]);
      return tx.guaranteeRequest.updateMany({
        where: { id, status: "PENDING" },
        data: {
          status: NEXT_STATUS[parsed.action],
          respondedAt: new Date(),
          ...(parsed.action === "cancel" ? {} : { responseNote: parsed.note }),
        },
      });
    });
    if (count === 0) return NextResponse.json({ error: "not_pending", status: row.status }, { status: 409 });
    if (row.loanRequestId) {
      // ADR-0008: the answer joins (or leaves) that request's bidding group and is logged in its bidding log.
      const loanRequestId = row.loanRequestId;
      const type = { accept: "ACCEPTED", decline: "DECLINED", cancel: "INVITE_CANCELLED" }[parsed.action];
      await prisma.$transaction((tx) => event(tx, loanRequestId, 0, "SHOP", type, { guarantee_id: id, note: parsed.note }, shop.id));
      await afterInviteAnswered(loanRequestId).catch((e) => console.error("open bidding failed", loanRequestId, e));
    }
    const updated = await prisma.guaranteeRequest.findUniqueOrThrow({ where: { id }, select: GUARANTEE_SELECT });
    return NextResponse.json({ request: toGuaranteeView(updated) });
  } catch (e) {
    return shopErrorResponse(e) ?? authzErrorResponse(e);
  }
}
