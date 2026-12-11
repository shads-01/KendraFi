import { NextResponse } from "next/server";
import { ownShopStatus } from "@/lib/shop-gate";

// The signed-in owner's own account and verification status; NID numbers and documents never leave the server.
export async function GET() {
  const { ctx, profile } = await ownShopStatus();
  if (!ctx) return NextResponse.json({ error: "unauthenticated" }, { status: 401 });
  return NextResponse.json({
    account: { email: ctx.user.email, name: ctx.user.name, role: ctx.role, organization: ctx.organization.name },
    shop: profile,
  });
}
