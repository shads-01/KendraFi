import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { authzErrorResponse, requirePermission } from "@/lib/auth-context";
import { prisma } from "@/lib/prisma";
import {
  callerShop,
  GUARANTEE_SELECT,
  MAX_GUARANTORS,
  parseGuaranteeRequest,
  toGuaranteeView,
} from "@/lib/guarantees";
import { shopBlockOf } from "@/lib/shop-status";

// GET /api/guarantees — the caller's shop's guarantee requests: the ones it sent and the ones it was asked.
export async function GET() {
  try {
    const ctx = await requirePermission("guarantee:read");
    const shop = await callerShop(ctx);
    if (!shop) return NextResponse.json({ sent: [], received: [], hasShop: false });
    const [sent, received] = await Promise.all([
      prisma.guaranteeRequest.findMany({ where: { borrowerProfileId: shop.id }, orderBy: { createdAt: "desc" }, take: 100, select: GUARANTEE_SELECT }),
      prisma.guaranteeRequest.findMany({ where: { guarantorProfileId: shop.id }, orderBy: { createdAt: "desc" }, take: 100, select: GUARANTEE_SELECT }),
    ]);
    return NextResponse.json({ sent: sent.map(toGuaranteeView), received: received.map(toGuaranteeView), hasShop: true });
  } catch (e) {
    return authzErrorResponse(e);
  }
}

// POST /api/guarantees — ask up to four approved shops of the caller's own community to guarantee a loan.
export async function POST(req: NextRequest) {
  try {
    const ctx = await requirePermission("guarantee:request");
    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body) return NextResponse.json({ error: "invalid_json" }, { status: 400 });
    const fields = parseGuaranteeRequest(body);
    if ("error" in fields) return NextResponse.json(fields, { status: 400 });

    const shop = await callerShop(ctx);
    if (!shop) return NextResponse.json({ error: "no_shop_profile" }, { status: 404 });
    const block = shopBlockOf(shop.status);
    if (block) return NextResponse.json({ error: block.error }, { status: block.status });
    if (fields.guarantorIds.includes(shop.id)) return NextResponse.json({ error: "cannot_guarantee_self" }, { status: 400 });

    const guarantors = await prisma.shopProfile.findMany({
      where: { id: { in: fields.guarantorIds }, community: shop.community, status: "APPROVED" },
      select: { id: true },
    });
    if (guarantors.length !== fields.guarantorIds.length) return NextResponse.json({ error: "invalid_guarantors" }, { status: 400 });

    const open = await prisma.guaranteeRequest.findMany({
      where: { borrowerProfileId: shop.id, status: "PENDING" },
      select: { guarantorProfileId: true },
    });
    const already = fields.guarantorIds.filter((id) => open.some((o) => o.guarantorProfileId === id));
    if (already.length) return NextResponse.json({ error: "already_pending", guarantor_ids: already }, { status: 409 });
    if (open.length + fields.guarantorIds.length > MAX_GUARANTORS) {
      return NextResponse.json({ error: "too_many_pending", max: MAX_GUARANTORS }, { status: 409 });
    }

    const created = await prisma.$transaction(
      fields.guarantorIds.map((guarantorProfileId) =>
        prisma.guaranteeRequest.create({
          data: {
            borrowerProfileId: shop.id,
            guarantorProfileId,
            amountBdt: fields.amountBdt,
            tenorDays: fields.tenorDays,
            message: fields.message,
          },
          select: GUARANTEE_SELECT,
        }),
      ),
    );
    return NextResponse.json({ requests: created.map(toGuaranteeView) }, { status: 201 });
  } catch (e) {
    // The one-open-request-per-pair index caught a concurrent send.
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
      return NextResponse.json({ error: "already_pending" }, { status: 409 });
    }
    return authzErrorResponse(e);
  }
}
