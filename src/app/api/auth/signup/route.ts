import { NextRequest, NextResponse } from "next/server";
import {
  authNotConfiguredResponse,
  createAuthServerClient,
  isAuthConfigured,
} from "@/lib/auth-context";
import { Prisma } from "@prisma/client";
import { createHash } from "crypto";
import { prisma } from "@/lib/prisma";
import {
  checkDocument,
  DOCUMENT_KINDS,
  validateShopProfile,
  type ShopProfileInput,
  type UploadedDocument,
} from "@/lib/shop-onboarding";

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
  const fields: Record<string, unknown> = {};
  const files: Partial<Record<string, Uint8Array>> = {};
  if ((request.headers.get("content-type") ?? "").includes("multipart/form-data")) {
    const form = await request.formData().catch(() => null);
    form?.forEach((value, key) => {
      if (typeof value === "string") fields[key] = value;
    });
    for (const kind of DOCUMENT_KINDS) {
      const file = form?.get(kind);
      if (file && typeof file !== "string") files[kind] = new Uint8Array(await file.arrayBuffer());
    }
  } else {
    Object.assign(fields, await request.json().catch(() => ({})));
  }
  return { fields, files };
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

  // Invited team members join an existing shop; everyone else onboards a new shop with KYB documents.
  const pendingInvite = await prisma.invite.findFirst({
    where: { email: { equals: email, mode: "insensitive" }, acceptedAt: null, expiresAt: { gt: new Date() } },
    select: { id: true },
  });
  let shop: ShopProfileInput | null = null;
  const documents: UploadedDocument[] = [];
  if (!pendingInvite) {
    const { input, errors } = validateShopProfile(body);
    for (const kind of DOCUMENT_KINDS) {
      const checked = checkDocument(files[kind] ?? new Uint8Array());
      if ("error" in checked) errors[kind] = checked.error;
      else documents.push({ kind, bytes: files[kind]!, mimeType: checked.mimeType });
    }
    if (Object.keys(errors).length > 0) {
      return NextResponse.json({ error: "invalid_shop_profile", fields: errors }, { status: 400 });
    }
    // Checked before the auth user exists so a duplicate never leaves an orphan identity.
    if (await prisma.shopProfile.findUnique({ where: { nidNumber: input.nidNumber }, select: { id: true } })) {
      return NextResponse.json({ error: "invalid_shop_profile", fields: { nidNumber: "nid_in_use" } }, { status: 400 });
    }
    shop = input;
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
  await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    const existing = await tx.user.findFirst({
      where: { OR: [{ authUserId: uid }, { email }] },
    });
    if (existing) {
      if (!existing.authUserId) {
        await tx.user.update({ where: { id: existing.id }, data: { authUserId: uid } });
      }
      return;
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
      return;
    }
    const org = await tx.organization.create({ data: { name: shop?.shopName ?? orgNameFromEmail(email) } });
    const user = await tx.user.create({
      data: { organizationId: org.id, email, authUserId: uid, role: "OWNER", name: shop?.fullName },
    });
    if (shop) {
      await tx.shopProfile.create({
        data: {
          ...shop,
          dateOfBirth: new Date(`${shop.dateOfBirth}T00:00:00Z`),
          organizationId: org.id,
          userId: user.id,
          documents: {
            create: documents.map((d) => ({
              kind: d.kind,
              mimeType: d.mimeType,
              sizeBytes: d.bytes.length,
              sha256: createHash("sha256").update(d.bytes).digest("hex"),
              data: Buffer.from(d.bytes),
            })),
          },
        },
      });
    }
  });

  return NextResponse.json({
    ok: true,
    has_session: Boolean(data.session),
    shop_status: shop ? "PENDING_REVIEW" : null,
  });
}
