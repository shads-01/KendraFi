import { NextResponse } from "next/server";
import { authzErrorResponse, requirePermission } from "@/lib/auth-context";
import { callerShop } from "@/lib/guarantees";
import { inviteMore, parseMemberIds, respondToInvite } from "@/lib/kendra-groups";
import { isUuid } from "@/lib/loan-requests";
import { coverArrears } from "@/lib/loan-settlement";

type Params = { params: Promise<{ id: string }> };
const notFound = () => NextResponse.json({ error: "not_found" }, { status: 404 });

// POST /api/groups/:id {action}
//   accept | decline           — an invitee answers
//   invite {member_ids}        — the chair invites more neighbours
//   cover {loan_request_id}    — the chair pays a member's arrears from the group fund (an advance the member owes back)
export async function POST(req: Request, { params }: Params) {
  try {
    const ctx = await requirePermission("loan:request");
    const { id } = await params;
    if (!isUuid(id)) return notFound();
    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    const action = body?.action;
    if (!["accept", "decline", "invite", "cover"].includes(action as string)) return NextResponse.json({ error: "invalid_action" }, { status: 400 });
    const shop = await callerShop(ctx);
    if (!shop) return notFound();

    if (action === "accept" || action === "decline") {
      const r = await respondToInvite(id, shop, action === "accept");
      return "error" in r ? NextResponse.json({ error: r.error }, { status: r.status }) : NextResponse.json(r);
    }
    if (action === "invite") {
      const memberIds = parseMemberIds(body?.member_ids);
      if (!memberIds) return NextResponse.json({ error: "invalid_members" }, { status: 400 });
      const r = await inviteMore(id, shop, memberIds);
      return "error" in r ? NextResponse.json({ error: r.error }, { status: r.status }) : NextResponse.json(r);
    }
    if (!isUuid(body?.loan_request_id)) return NextResponse.json({ error: "invalid_loan_request" }, { status: 400 });
    const r = await coverArrears(id, shop.id, body.loan_request_id);
    if ("error" in r) return NextResponse.json({ error: r.error }, { status: r.status });
    return NextResponse.json({ coverBdt: r.coverBdt, outstandingBdt: r.plan.outstanding_bdt }, { status: 201 });
  } catch (e) {
    return authzErrorResponse(e);
  }
}
