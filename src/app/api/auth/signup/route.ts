import { NextRequest, NextResponse } from "next/server";
import {
  authNotConfiguredResponse,
  createAuthServerClient,
  isAuthConfigured,
} from "@/lib/auth-context";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import type { ShopProfileInput, UploadedDocument } from "@/lib/shop-onboarding";
import { checkNewShop, NEW_SHOP_STATUS, readShopForm, shopCreateData } from "@/lib/shop-create";

// Org name derived from the email local-part, e.g. "rahim.store" -> "Rahim Store".
function orgNameFromEmail(email: string): string {
  const name = email
    .split("@")[0]
    .split(/[._\-+]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
  return name || "My Organization";
}

/** Multipart (shop onboarding with documents) or JSON (invited team members). */
async function readSignupBody(request: NextRequest) {
  if ((request.headers.get("content-type") ?? "").includes("multipart/form-data")) {
    return readShopForm(await request.formData().catch(() => null));
  }
  return { fields: (await request.json().catch(() => ({}))) as Record<string, unknown>, files: {} };
}

export async function POST(request: NextRequest) {
  if (!isAuthConfigured()) return authNotConfiguredResponse();

  const { fields: body, files } = await readSignupBody(request);
  const { email: rawEmail, password } = body as { email?: unknown; password?: unknown };
  if (
    typeof rawEmail !== "string" ||
    !rawEmail ||
    typeof password !== "string" ||
    password.length < 8
  ) {
    return NextResponse.json(
      { error: "email and a password of at least 8 characters are required" },
      { status: 400 }
    );
  }
  // Supabase lowercases auth.users emails — normalize here so DB provisioning
  // and invite matching can never diverge on case.
  const email = rawEmail.toLowerCase();

  // Invited team members join an existing shop (including idempotent re-signup after acceptance);
  // everyone else onboards a new shop with KYB documents.
  const teamInvite = await prisma.invite.findFirst({
    where: {
      email: { equals: email, mode: "insensitive" },
      OR: [
        { acceptedAt: null, expiresAt: { gt: new Date() } },
        { acceptedAt: { not: null } },
      ],
    },
    select: { id: true },
  });
  let shop: ShopProfileInput | null = null;
  let documents: UploadedDocument[] = [];
  if (!teamInvite) {
    // Checked (incl. NID uniqueness) before the auth user exists so a duplicate never leaves an orphan identity.
    const checked = await checkNewShop(body, files);
    if ("errors" in checked) {
      return NextResponse.json({ error: "invalid_shop_profile", fields: checked.errors }, { status: 400 });
    }
    ({ shop, documents } = checked);
  }

  const supabase = createAuthServerClient();
  const { data, error } = await supabase.auth.signUp({
    email,
    password,
    options: {
      emailRedirectTo: `${request.nextUrl.origin}/api/auth/callback?next=/verify-email`,
    },
  });
  if (error) {
    // Stable codes only — raw provider messages leak account-existence state.
    const msg = error.message.toLowerCase();
    const code = msg.includes("already registered")
      ? "email_taken"
      : msg.includes("password")
        ? "weak_password"
        : "signup_failed";
    return NextResponse.json({ error: code }, { status: 400 });
  }
  if (!data.user) return NextResponse.json({ error: "signup_failed" }, { status: 500 });

  const uid = data.user.id;
  // Provision Organization + users row in our DB even when email confirmation
  // holds the session (session == null, user != null). Idempotent on re-run
  // via the auth_user_id unique constraint; also adopts (links) a pre-existing
  // same-email row from the Part 3 seed that has no auth identity yet.
  const outcome = await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    const existing = await tx.user.findFirst({
      where: { OR: [{ authUserId: uid }, { email }] },
    });
    if (existing) {
      // Supabase answers a sign-up for an already-registered email with a stand-in user (different id) and no
      // error. That person must log in and add the shop from there; never attach a shop to an account unproven.
      if (existing.authUserId && existing.authUserId !== uid) return "email_taken" as const;
      if (!existing.authUserId) {
        await tx.user.update({ where: { id: existing.id }, data: { authUserId: uid } });
      }
      // Re-run of an unconfirmed sign-up, or a seeded row adopted above: keep the shop instead of dropping it.
      if (shop && existing.role === "OWNER") {
        const taken = await tx.shopProfile.findFirst({
          where: { OR: [{ organizationId: existing.organizationId }, { userId: existing.id }] },
          select: { id: true },
        });
        if (!taken) {
          await tx.shopProfile.create({
            data: { ...shopCreateData(shop, documents), organizationId: existing.organizationId, userId: existing.id },
          });
        }
      }
      return "ok" as const;
    }
    // Pending-invite reconciliation: a fresh signup via a team invite lands
    // directly in the inviting organization with the invited role — otherwise
    // the personal-org OWNER row would make their later accept attempt fail
    // with 409 email_in_use (single-org ruling) and invites would be a dead
    // letter for new users.
    const invite = await tx.invite.findFirst({
      where: {
        email: { equals: email, mode: "insensitive" },
        acceptedAt: null,
        expiresAt: { gt: new Date() },
      },
      orderBy: { createdAt: "desc" },
    });
    if (invite) {
      await tx.user.create({
        data: { organizationId: invite.organizationId, email, authUserId: uid, role: invite.role },
      });
      await tx.invite.update({ where: { id: invite.id }, data: { acceptedAt: new Date() } });
      return "ok" as const;
    }
    if (!shop) return "missing_shop" as const;
    const org = await tx.organization.create({ data: { name: shop.shopName ?? orgNameFromEmail(email) } });
    const user = await tx.user.create({
      data: { organizationId: org.id, email, authUserId: uid, role: "OWNER", name: shop.fullName },
    });
    await tx.shopProfile.create({
      data: { ...shopCreateData(shop, documents), organizationId: org.id, userId: user.id },
    });
    return "ok" as const;
  });
  if (outcome === "email_taken") return NextResponse.json({ error: "email_taken" }, { status: 409 });
  if (outcome === "missing_shop") return NextResponse.json({ error: "invalid_shop_profile" }, { status: 400 });

  return NextResponse.json({
    ok: true,
    has_session: Boolean(data.session),
    shop_status: shop ? NEW_SHOP_STATUS : null,
  });
}
