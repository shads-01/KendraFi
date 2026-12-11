import { NextResponse } from "next/server";
import { ownShopStatus } from "@/lib/shop-gate";

// The signed-in owner's own verification status only; NID numbers and documents never leave the server.
export async function GET() {
  const { ctx, profile } = await ownShopStatus();
  if (!ctx) return NextResponse.json({ error: "unauthenticated" }, { status: 401 });
  return NextResponse.json({ shop: profile });
}
