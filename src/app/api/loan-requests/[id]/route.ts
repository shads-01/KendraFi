import { NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { authzErrorResponse, requirePermission } from "@/lib/auth-context";
import { callerShop } from "@/lib/guarantees";
import {
  createLoanRequest,
  event,
  isUuid,
  loadRequest,
  openBidding,
  parseGuarantorIds,
  partiesOf,
  previousGroup,
  reputationOf,
  roleOf,
  settleIfDue,
  signTerms,
  toDetailView,
} from "@/lib/loan-requests";
import { autopilotEnabled, autopilotStep } from "@/lib/loan-autopilot";
import { parseLoanFields } from "@/lib/shop-loan";
import { prisma } from "@/lib/prisma";
import { shopErrorResponse } from "@/lib/shop-status";

type Params = { params: Promise<{ id: string }> };
const notFound = () => NextResponse.json({ error: "not_found" }, { status: 404 });

// GET /api/loan-requests/:id — the request, its group, every bid and event. Borrower or group only; else 404.
export async function GET(_req: Request, { params }: Params) {
  try {
    const ctx = await requirePermission("bid:read");
    const { id } = await params;
    if (!isUuid(id)) return notFound();
    const shop = await callerShop(ctx);
    if (!shop) return notFound();
    const first = await loadRequest(id);
    if (!first || !roleOf(first, shop.id)) return notFound();

    await settleIfDue(id).catch((e) => console.error("settle failed", id, e));
    // Privacy check: who opened this request's bids, and when.
    await prisma.loanRequestView.upsert({
      where: { loanRequestId_profileId: { loanRequestId: id, profileId: shop.id } },
      create: { loanRequestId: id, profileId: shop.id },
      update: { viewCount: { increment: 1 }, lastViewedAt: new Date() },
    });
    const row = await loadRequest(id);
    if (!row || !roleOf(row, shop.id)) return notFound();
    const reputation = await reputationOf([row.borrowerProfileId, ...row.guarantees.map((g) => g.guarantorProfileId)]);
    return NextResponse.json({ request: toDetailView(row, shop.id, reputation) });
  } catch (e) {
    return shopErrorResponse(e) ?? authzErrorResponse(e);
  }
}

// POST /api/loan-requests/:id — {action: "open"} borrower starts bidding early; {action: "cancel"} borrower stops
// the request; {action: "consent", terms_hash} the borrower or an accepted guarantor signs the locked terms;
// {action: "appeal", note, amount_bdt?, tenor_days?, guarantor_ids?} after NO_DEAL / EXPIRED the borrower asks again:
// a new request on the same invoice, linked to this one, re-priced by the engine and sent to the neighbours again;
// {action: "autopilot"} (demo only, DEMO_AUTOPILOT="true") the borrower advances the request one step toward AGREED.
export async function POST(req: Request, { params }: Params) {
  try {
    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    const action = body?.action;
    if (action === "appeal") return appeal(params, body!);
    if (action === "autopilot") return autopilot(params);
    if (action !== "open" && action !== "cancel" && action !== "consent") {
      return NextResponse.json({ error: "invalid_action" }, { status: 400 });
    }
    const ctx = await requirePermission(action === "consent" ? "bid:read" : "loan:request");
    const { id } = await params;
    if (!isUuid(id)) return notFound();
    const shop = await callerShop(ctx);
    if (!shop) return notFound();
    const row = await loadRequest(id);
    const role = row ? roleOf(row, shop.id) : null;
    if (!row || !role) return notFound();

    if (action === "open") {
      if (role !== "BORROWER") return NextResponse.json({ error: "forbidden" }, { status: 403 });
      const result = await openBidding(id, shop.id);
      if (typeof result === "object") return NextResponse.json({ error: result.error }, { status: result.status });
      if (result !== "ok") return NextResponse.json({ error: result }, { status: 409 });
    }

    if (action === "cancel") {
      if (role !== "BORROWER") return NextResponse.json({ error: "forbidden" }, { status: 403 });
      const done = await prisma.$transaction(async (tx) => {
        const moved = await tx.loanRequest.updateMany({
          where: { id, status: { in: ["INVITING", "BIDDING", "LOCKED"] } },
          data: { status: "CANCELLED", roundDeadline: null },
        });
        if (moved.count === 0) return false;
        await tx.guaranteeRequest.updateMany({ where: { loanRequestId: id, status: "PENDING" }, data: { status: "CANCELLED", respondedAt: new Date() } });
        await event(tx, id, row.round, "SHOP", "CANCELLED", {}, shop.id);
        return true;
      });
      if (!done) return NextResponse.json({ error: "not_open" }, { status: 409 });
    }

    if (action === "consent") {
      // Signing binds money: only an owner/admin may sign for the shop.
      await requirePermission(role === "BORROWER" ? "loan:request" : "bid:place");
      if (row.status !== "LOCKED" || !row.termsHash) return NextResponse.json({ error: "not_locked" }, { status: 409 });
      if (body?.terms_hash !== row.termsHash) return NextResponse.json({ error: "terms_changed" }, { status: 409 });
      if (!partiesOf(row).includes(shop.id)) return NextResponse.json({ error: "not_a_party" }, { status: 403 });
      try {
        await signTerms(row, shop.id);
      } catch (e) {
        if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
          return NextResponse.json({ error: "already_signed" }, { status: 409 });
        }
        throw e;
      }
    }

    const fresh = await loadRequest(id);
    return NextResponse.json({ request: toDetailView(fresh!, shop.id) });
  } catch (e) {
    return shopErrorResponse(e) ?? authzErrorResponse(e);
  }
}

const APPEALABLE = ["NO_DEAL", "EXPIRED"];

async function autopilot(params: Params["params"]) {
  try {
    // Off: indistinguishable from an unknown action, so public hosts do not advertise it.
    if (!autopilotEnabled()) return NextResponse.json({ error: "invalid_action" }, { status: 400 });
    const ctx = await requirePermission("loan:request");
    const { id } = await params;
    if (!isUuid(id)) return notFound();
    const shop = await callerShop(ctx);
    if (!shop) return notFound();
    const row = await loadRequest(id);
    const role = row ? roleOf(row, shop.id) : null;
    if (!row || !role) return notFound();
    if (role !== "BORROWER") return NextResponse.json({ error: "forbidden" }, { status: 403 });

    const result = await autopilotStep(row, shop, ctx.organization.id);
    if ("error" in result) return NextResponse.json({ error: result.error, ...result.extra }, { status: result.status });
    const fresh = await loadRequest(result.id);
    return NextResponse.json({ request: toDetailView(fresh!, shop.id), step: result.step, done: result.done });
  } catch (e) {
    return shopErrorResponse(e) ?? authzErrorResponse(e);
  }
}

async function appeal(params: Params["params"], body: Record<string, unknown>) {
  try {
    const ctx = await requirePermission("loan:request");
    const { id } = await params;
    if (!isUuid(id)) return notFound();
    const note = typeof body.note === "string" ? body.note.trim() : "";
    if (note.length < 10 || note.length > 500) return NextResponse.json({ error: "invalid_appeal_note" }, { status: 400 });
    const shop = await callerShop(ctx);
    if (!shop) return notFound();
    const row = await loadRequest(id);
    const role = row ? roleOf(row, shop.id) : null;
    if (!row || !role) return notFound();
    if (role !== "BORROWER") return NextResponse.json({ error: "forbidden" }, { status: 403 });
    if (!APPEALABLE.includes(row.status)) return NextResponse.json({ error: "not_appealable" }, { status: 409 });
    if (row.appeals.length) return NextResponse.json({ error: "already_appealed", appealId: row.appeals[0].id }, { status: 409 });

    const fields = parseLoanFields({
      invoice_id: row.invoiceId,
      supplier_id: row.supplierId,
      amount_bdt: body.amount_bdt ?? Number(row.amountBdt),
      tenor_days: body.tenor_days ?? row.tenorDays,
      note: row.purpose,
      document_ids: row.documentIds,
    });
    if ("error" in fields) return NextResponse.json(fields, { status: 400 });
    const guarantorIds = parseGuarantorIds(body.guarantor_ids ?? previousGroup(row));
    if ("error" in guarantorIds) return NextResponse.json(guarantorIds, { status: 400 });

    const created = await createLoanRequest({ shop, organizationId: ctx.organization.id, fields, guarantorIds, appealOf: { id, note } });
    if ("error" in created) return NextResponse.json({ error: created.error, ...created.extra }, { status: created.status });
    const fresh = await loadRequest(created.id);
    return NextResponse.json({ request: toDetailView(fresh!, shop.id) }, { status: 201 });
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
      return NextResponse.json({ error: "already_pending" }, { status: 409 });
    }
    return shopErrorResponse(e) ?? authzErrorResponse(e);
  }
}
