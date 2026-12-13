import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { ownShopStatus } from "@/lib/shop-gate";
import { prisma } from "@/lib/prisma";
import { checkNewShop, NEW_SHOP_STATUS, readShopForm, shopCreateData } from "@/lib/shop-create";

// The signed-in owner's own account and verification status; NID numbers and documents never leave the server.
export async function GET() {
  const { ctx, profile } = await ownShopStatus();
  if (!ctx) return NextResponse.json({ error: "unauthenticated" }, { status: 401 });
  return NextResponse.json({
    account: { email: ctx.user.email, name: ctx.user.name, role: ctx.role, organization: ctx.organization.name },
    shop: profile,
  });
}

// An account made before shop onboarding (or without it) registers its shop: same fields and KYB documents as
// sign-up. Only the organization's owner, and only once per organization and per person.
export async function POST(req: NextRequest) {
  const { ctx, profile } = await ownShopStatus();
  if (!ctx) return NextResponse.json({ error: "unauthenticated" }, { status: 401 });
  if (ctx.role !== "OWNER") return NextResponse.json({ error: "forbidden" }, { status: 403 });
  if (profile) return NextResponse.json({ error: "shop_exists" }, { status: 409 });

  const { fields, files } = await readShopForm(await req.formData().catch(() => null));
  const checked = await checkNewShop(fields, files);
  if ("errors" in checked) {
    return NextResponse.json({ error: "invalid_shop_profile", fields: checked.errors }, { status: 400 });
  }
  try {
    await prisma.shopProfile.create({
      data: { ...shopCreateData(checked.shop, checked.documents), organizationId: ctx.organization.id, userId: ctx.user.id },
      select: { id: true },
    });
  } catch (err) {
    // A concurrent create, or this person already owns a shop in another organization.
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      return NextResponse.json({ error: "shop_exists" }, { status: 409 });
    }
    throw err;
  }
  return NextResponse.json({ ok: true, shop_status: NEW_SHOP_STATUS }, { status: 201 });
}
