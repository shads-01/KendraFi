import "server-only";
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
