import { NextResponse } from "next/server";
import { authzErrorResponse, requirePermission } from "@/lib/auth-context";
import { callerShop } from "@/lib/guarantees";
import { isUuid, loadRequest, roleOf } from "@/lib/loan-requests";
import { parseReschedule, requestReschedule, voteReschedule } from "@/lib/loan-reschedule";
import { settlementView } from "@/lib/loan-settlement";

type Params = { params: Promise<{ id: string }> };
const notFound = () => NextResponse.json({ error: "not_found" }, { status: 404 });

// POST /api/loan-requests/:id/reschedule (ADR-0009 flexible loan)
//   {action: "request", extra_days, reason}  — the borrower asks for more days before default
//   {action: "vote", approve, note?}          — each accepted guarantor votes; all must approve
export async function POST(req: Request, { params }: Params) {
  try {
    const ctx = await requirePermission("loan:repay");
    const { id } = await params;
    if (!isUuid(id)) return notFound();
    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body || (body.action !== "request" && body.action !== "vote")) return NextResponse.json({ error: "invalid_action" }, { status: 400 });
    const shop = await callerShop(ctx);
    if (!shop) return notFound();
    const row = await loadRequest(id);
    if (!row || !roleOf(row, shop.id)) return notFound();

    let r;
    if (body.action === "request") {
      const parsed = parseReschedule(body);
      if ("error" in parsed) return NextResponse.json(parsed, { status: 400 });
      r = await requestReschedule(id, shop.id, parsed.extraDays, parsed.reason);
    } else {
      if (typeof body.approve !== "boolean") return NextResponse.json({ error: "invalid_vote" }, { status: 400 });
      const note = body.note;
      if (note !== undefined && note !== null && (typeof note !== "string" || note.length > 300)) return NextResponse.json({ error: "invalid_note" }, { status: 400 });
      r = await voteReschedule(id, shop.id, body.approve, typeof note === "string" && note.trim() ? note.trim() : null);
    }
    if ("error" in r) return NextResponse.json({ error: r.error }, { status: r.status });
    const fresh = await loadRequest(id);
    return NextResponse.json({ settlement: await settlementView(fresh!, shop.id) }, { status: 201 });
  } catch (e) {
    return authzErrorResponse(e);
  }
}
