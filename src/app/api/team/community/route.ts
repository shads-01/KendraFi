import { NextResponse } from "next/server";
import { authzErrorResponse, requirePermission } from "@/lib/auth-context";
import { prisma } from "@/lib/prisma";
import { COMMUNITIES } from "@/lib/shop-onboarding";

// GET /api/team/community — every shop in the caller's community (one, Karwan Bazar, for now), read-only.
// Owner name, shop, address and the owner's account role only: emails, NID, MFS numbers and documents stay private.
export async function GET() {
  try {
    const ctx = await requirePermission("member:list");
    const own = await prisma.shopProfile.findUnique({
      where: { organizationId: ctx.organization.id },
      select: { community: true },
    });
    const community = own?.community ?? COMMUNITIES[0].id;
    const shops = await prisma.shopProfile.findMany({
      where: { community, user: { deletedAt: null } },
      orderBy: { createdAt: "asc" },
      select: {
        id: true,
        shopName: true,
        fullName: true,
        shopAddress: true,
        organizationId: true,
        user: { select: { role: true } },
      },
    });
    return NextResponse.json({
      community,
      shops: shops.map((s) => ({
        id: s.id,
        shopName: s.shopName,
        ownerName: s.fullName,
        shopAddress: s.shopAddress,
        role: s.user.role,
        isYou: s.organizationId === ctx.organization.id,
      })),
    });
  } catch (e) {
    return authzErrorResponse(e);
  }
}
