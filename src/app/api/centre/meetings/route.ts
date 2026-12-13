import { NextResponse } from "next/server";
import { authzErrorResponse, requirePermission } from "@/lib/auth-context";
import { callerShop } from "@/lib/guarantees";
import { parseMeetingDay, recordMeeting } from "@/lib/kendra-groups";
import { isUuid } from "@/lib/loan-requests";

// POST /api/centre/meetings {held_on: YYYY-MM-DD, present_ids, note?} — the centre chief or a group chair records the
// weekly Kendra meeting and who came. One meeting per centre per day.
export async function POST(req: Request) {
  try {
    const ctx = await requirePermission("loan:request");
    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    const heldOn = parseMeetingDay(body?.held_on);
    if (!heldOn) return NextResponse.json({ error: "invalid_date" }, { status: 400 });
    const present = body?.present_ids;
    if (!Array.isArray(present) || !present.every(isUuid) || present.length > 40) return NextResponse.json({ error: "invalid_attendance" }, { status: 400 });
    const note = body?.note;
    if (note !== undefined && note !== null && (typeof note !== "string" || note.length > 300)) return NextResponse.json({ error: "invalid_note" }, { status: 400 });
    const shop = await callerShop(ctx);
    if (!shop) return NextResponse.json({ error: "no_shop_profile" }, { status: 404 });
    const r = await recordMeeting(shop, heldOn, [...new Set(present as string[])], typeof note === "string" && note.trim() ? note.trim() : null);
    if ("error" in r) return NextResponse.json({ error: r.error }, { status: r.status });
    return NextResponse.json({ meeting: r }, { status: 201 });
  } catch (e) {
    return authzErrorResponse(e);
  }
}
