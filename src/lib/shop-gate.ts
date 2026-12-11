import "server-only";
import { NextResponse } from "next/server";
import { getAuthContext } from "@/lib/auth-context";
import { prisma } from "@/lib/prisma";

/** The caller's own shop verification status: null when signed out or the org has no shop profile. */
export async function ownShopStatus() {
  const ctx = await getAuthContext().catch(() => null);
  if (!ctx) return { ctx: null, profile: null };
  const profile = await prisma.shopProfile.findUnique({
    where: { organizationId: ctx.organization.id },
    select: { status: true, shopName: true, community: true, shopAddress: true, reviewNote: true, createdAt: true },
  });
  return { ctx, profile };
}

/** 403 for a signed-in shop that is not yet approved; null lets the request through.
 *  shortcut: signed-out visitors keep the public demo path, as before; gate them too once judges get operator accounts. */
export async function unverifiedShopResponse(): Promise<NextResponse | null> {
  const { profile } = await ownShopStatus();
  if (!profile || profile.status === "APPROVED") return null;
  const error = profile.status === "REJECTED" ? "SHOP_VERIFICATION_REJECTED" : "SHOP_VERIFICATION_PENDING";
  return NextResponse.json({ error }, { status: 403 });
}
