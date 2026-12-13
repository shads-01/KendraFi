import { NextRequest, NextResponse } from "next/server";
import { authzErrorResponse, requirePermission } from "@/lib/auth-context";
import { prisma } from "@/lib/prisma";
import { can } from "@/lib/rbac";
import { COMMUNITIES, DOCUMENT_KINDS, normalizeMfsNumber } from "@/lib/shop-onboarding";

const text = (v: unknown) => (typeof v === "string" ? v.trim().replace(/\s+/g, " ") : undefined);

async function load(organizationId: string) {
  return prisma.shopProfile.findUnique({
    where: { organizationId },
    select: {
      id: true, fullName: true, dateOfBirth: true, shopName: true, community: true, shopAddress: true, mfsNumber: true,
      nidNumber: true, tradeLicenceNumber: true, status: true, reviewNote: true, reviewedAt: true, createdAt: true,
      documents: { select: { kind: true, status: true, fileName: true, mimeType: true, sizeBytes: true, createdAt: true, updatedAt: true, reviewNote: true, reviewedAt: true } },
    },
  });
}

// GET /api/profile — the signed-in person's own account, shop and KYB document review status. The NID number is
// shown masked; document bytes are served only by /api/profile/documents/[kind].
export async function GET() {
  try {
    const ctx = await requirePermission("org:read");
    const shop = await load(ctx.organization.id);
    return NextResponse.json({
      account: { email: ctx.user.email, name: ctx.user.name, role: ctx.role, organization: ctx.organization.name },
      canEditShop: can(ctx.role, "org:update"),
      shop: shop && {
        fullName: shop.fullName,
        dateOfBirth: shop.dateOfBirth.toISOString().slice(0, 10),
        shopName: shop.shopName,
        community: shop.community,
        shopAddress: shop.shopAddress,
        mfsNumber: shop.mfsNumber,
        nidMasked: `•••• ${shop.nidNumber.slice(-4)}`,
        tradeLicenceNumber: shop.tradeLicenceNumber,
        status: shop.status,
        reviewNote: shop.reviewNote,
        reviewedAt: shop.reviewedAt?.toISOString() ?? null,
        createdAt: shop.createdAt.toISOString(),
      },
      documents: DOCUMENT_KINDS.map((kind) => {
        const d = shop?.documents.find((x) => x.kind === kind);
        return d
          ? { kind, uploaded: true, status: d.status, fileName: d.fileName, mimeType: d.mimeType, sizeBytes: d.sizeBytes, uploadedAt: d.updatedAt.toISOString(), reviewNote: d.reviewNote, reviewedAt: d.reviewedAt?.toISOString() ?? null }
          : { kind, uploaded: false, status: null };
      }),
      communities: COMMUNITIES,
    });
  } catch (e) {
    return authzErrorResponse(e);
  }
}

// PATCH /api/profile — edit the display name (anyone, their own account) and the shop's name, address and
// payout number (owner/admin). Identity fields (full name, birth date, NID, trade licence) change only by
// re-uploading documents for review.
export async function PATCH(req: NextRequest) {
  try {
    const ctx = await requirePermission("org:read");
    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body) return NextResponse.json({ error: "invalid_body" }, { status: 400 });
    const errors: Record<string, string> = {};
    const name = text(body.name);
    const shopName = text(body.shopName);
    const shopAddress = text(body.shopAddress);
    const mfsRaw = text(body.mfsNumber);
    const mfsNumber = mfsRaw === undefined ? undefined : normalizeMfsNumber(mfsRaw);
    if (name !== undefined && (name.length < 2 || name.length > 80)) errors.name = "invalid_name";
    if (shopName !== undefined && (shopName.length < 2 || shopName.length > 100)) errors.shopName = "invalid_shop_name";
    if (shopAddress !== undefined && (shopAddress.length < 2 || shopAddress.length > 120)) errors.shopAddress = "invalid_shop_address";
    if (mfsNumber === null) errors.mfsNumber = "invalid_mfs_number";
    if (Object.keys(errors).length) return NextResponse.json({ error: "invalid_profile", fields: errors }, { status: 400 });

    const shopData = {
      ...(shopName !== undefined && { shopName }),
      ...(shopAddress !== undefined && { shopAddress }),
      ...(mfsNumber && { mfsNumber }),
    };
    if (Object.keys(shopData).length) {
      if (!can(ctx.role, "org:update")) return NextResponse.json({ error: "forbidden" }, { status: 403 });
      const moved = await prisma.shopProfile.updateMany({ where: { organizationId: ctx.organization.id }, data: shopData });
      if (moved.count === 0) return NextResponse.json({ error: "no_shop_profile" }, { status: 404 });
    }
    if (name !== undefined) await prisma.user.update({ where: { id: ctx.user.id }, data: { name } });
    return NextResponse.json({ ok: true });
  } catch (e) {
    return authzErrorResponse(e);
  }
}
