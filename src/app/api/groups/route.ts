import { NextResponse } from "next/server";
import { authzErrorResponse, requirePermission } from "@/lib/auth-context";
import { callerShop } from "@/lib/guarantees";
import { createGroup, groupOverview, parseGroupName, parseMemberIds } from "@/lib/kendra-groups";
import { ceilingFor } from "@/lib/loan-requests";

// GET /api/groups — the caller's Kendra page: its group, invites, centre and meetings, savings, fund and loan ceiling.
export async function GET() {
  try {
    const ctx = await requirePermission("bid:read");
    const shop = await callerShop(ctx);
    if (!shop) return NextResponse.json({ hasShop: false });
    const [overview, ceiling] = await Promise.all([groupOverview(shop), ceilingFor(shop.id).catch(() => null)]);
    return NextResponse.json({ ...overview, ceiling, hasShop: true });
  } catch (e) {
    return authzErrorResponse(e);
  }
}

// POST /api/groups {name, member_ids} — start a group as its chair and invite neighbours from the same community.
export async function POST(req: Request) {
  try {
    const ctx = await requirePermission("loan:request");
    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    const name = parseGroupName(body?.name);
    if (!name) return NextResponse.json({ error: "invalid_name" }, { status: 400 });
    const memberIds = parseMemberIds(body?.member_ids);
    if (!memberIds) return NextResponse.json({ error: "invalid_members" }, { status: 400 });
    const shop = await callerShop(ctx);
    if (!shop) return NextResponse.json({ error: "no_shop_profile" }, { status: 404 });
    const r = await createGroup(shop, name, memberIds);
    if ("error" in r) return NextResponse.json({ error: r.error }, { status: r.status });
    return NextResponse.json({ group: r }, { status: 201 });
  } catch (e) {
    return authzErrorResponse(e);
  }
}
