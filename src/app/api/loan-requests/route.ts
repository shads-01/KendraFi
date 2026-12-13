import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { authzErrorResponse, requirePermission } from "@/lib/auth-context";
import { callerShop } from "@/lib/guarantees";
import { createLoanRequest, DETAIL_INCLUDE, dueWhere, parseGuarantorIds, reputationOf, settleIfDue, toDetailView } from "@/lib/loan-requests";
import { parseLoanFields } from "@/lib/shop-loan";
import { prisma } from "@/lib/prisma";

// GET /api/loan-requests — requests the caller's shop is in: as borrower, or as an invited / accepted neighbour.
export async function GET() {
  try {
    const ctx = await requirePermission("bid:read");
    const shop = await callerShop(ctx);
    if (!shop) return NextResponse.json({ requests: [], hasShop: false });
    const mine: Prisma.LoanRequestWhereInput = {
      OR: [
        { borrowerProfileId: shop.id },
        { guarantees: { some: { guarantorProfileId: shop.id, status: { in: ["PENDING", "ACCEPTED"] } } } },
      ],
    };
    // Anything whose clock ran out is settled before it is shown.
    const due = await prisma.loanRequest.findMany({ where: { AND: [mine, dueWhere()] }, select: { id: true }, take: 20 });
    for (const d of due) await settleIfDue(d.id).catch((e) => console.error("settle failed", d.id, e));

    const rows = await prisma.loanRequest.findMany({ where: mine, orderBy: { createdAt: "desc" }, take: 50, include: DETAIL_INCLUDE });
    // Reputation counts for every shop on these requests, in three grouped queries.
    const reputation = await reputationOf(rows.flatMap((r) => [r.borrowerProfileId, ...r.guarantees.map((g) => g.guarantorProfileId)]));
    return NextResponse.json({ requests: rows.map((r) => toDetailView(r, shop.id, reputation)), hasShop: true });
  } catch (e) {
    return authzErrorResponse(e);
  }
}

// POST /api/loan-requests — ask 2–4 approved neighbours to bid on a loan; the rate engine sets the total rate first.
export async function POST(req: NextRequest) {
  try {
    const ctx = await requirePermission("loan:request");
    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body || typeof body !== "object") return NextResponse.json({ error: "invalid_json" }, { status: 400 });
    const fields = parseLoanFields(body);
    if ("error" in fields) return NextResponse.json(fields, { status: 400 });
    if (fields.note.trim().length < 5) return NextResponse.json({ error: "invalid_note" }, { status: 400 });
    const guarantorIds = parseGuarantorIds(body.guarantor_ids);
    if ("error" in guarantorIds) return NextResponse.json(guarantorIds, { status: 400 });

    const shop = await callerShop(ctx);
    if (!shop) return NextResponse.json({ error: "no_shop_profile" }, { status: 404 });
    const created = await createLoanRequest({ shop, organizationId: ctx.organization.id, fields, guarantorIds });
    if ("error" in created) return NextResponse.json({ error: created.error, ...created.extra }, { status: created.status });

    const row = await prisma.loanRequest.findUniqueOrThrow({ where: { id: created.id }, include: DETAIL_INCLUDE });
    return NextResponse.json({ request: toDetailView(row, shop.id) }, { status: 201 });
  } catch (e) {
    // The one-open-request-per-pair index: this shop already has an unanswered ask to one of these neighbours.
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
      return NextResponse.json({ error: "already_pending" }, { status: 409 });
    }
    return authzErrorResponse(e);
  }
}
