import { createHash, randomUUID } from "node:crypto";
import { prisma } from "@/lib/prisma";
import type { AdminContext } from "@/lib/admin/guard";
import type { AdminRole } from "@/lib/admin/rbac";
import type { RequestMeta } from "@/lib/admin/http";
import { DOCUMENT_KINDS } from "@/lib/shop-onboarding";

// Real-PostgreSQL fixtures for admin DB tests. Admin grants are persistent and
// find-or-create: audit rows reference them and the append-only trigger makes
// their deletion (FK SET NULL on audit rows) impossible, by design.

export const META: RequestMeta = { requestId: "00000000-0000-4000-8000-0000000000aa", ip: "198.51.100.1", userAgent: "vitest" };

export async function ensureAdmin(tag: string, role: AdminRole): Promise<AdminContext> {
  const email = `${tag}@admin-fixture.test`;
  let user = await prisma.user.findUnique({ where: { email }, select: { id: true, authUserId: true, organizationId: true, name: true } });
  if (!user) {
    const org = await prisma.organization.create({ data: { name: `Ops fixture ${tag}` } });
    user = await prisma.user.create({
      data: { organizationId: org.id, email, authUserId: randomUUID(), role: "VIEWER", name: tag },
      select: { id: true, authUserId: true, organizationId: true, name: true },
    });
  }
  const grant = await prisma.platformAdmin.upsert({
    where: { userId: user.id },
    create: { userId: user.id, role },
    update: { role, disabledAt: null },
  });
  return {
    auth: {
      user: { id: user.id, authUserId: user.authUserId!, email, name: user.name },
      organization: { id: user.organizationId, name: `Ops fixture ${tag}` },
      role: "VIEWER",
    },
    adminId: grant.id,
    role,
    sessionId: randomUUID(),
  };
}

/** Disable fixture grants for a role so global SUPER_ADMIN counts stay clean for other files. */
export async function disableFixtureAdmins(): Promise<void> {
  await prisma.platformAdmin.updateMany({
    where: { user: { email: { endsWith: "@admin-fixture.test" } }, disabledAt: null },
    data: { disabledAt: new Date() },
  });
}

export function pngBytes(seed: string): Buffer<ArrayBuffer> {
  const head = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  return Buffer.from([...head, ...Buffer.from(seed)]) as Buffer<ArrayBuffer>;
}

export function checked(seed: string) {
  const data = pngBytes(seed);
  return { mimeType: "image/png", sizeBytes: data.length, sha256: createHash("sha256").update(data).digest("hex"), data, fileName: `${seed}.png` };
}

const SHOP_DOMAIN = "@admin-shop-fixture.test";
let nidCounter = 0;

/** A shop with its own org/owner and the requested document statuses (null = missing document). */
export async function createShop(opts: {
  status: string;
  docStatus?: string | null | Partial<Record<(typeof DOCUMENT_KINDS)[number], string | null>>;
}): Promise<{ profileId: string; organizationId: string; ownerUserId: string }> {
  const tag = randomUUID().slice(0, 8);
  const org = await prisma.organization.create({ data: { name: `Shop ${tag}` } });
  const owner = await prisma.user.create({
    data: { organizationId: org.id, email: `owner-${tag}${SHOP_DOMAIN}`, authUserId: randomUUID(), role: "OWNER", name: `Owner ${tag}` },
  });
  nidCounter += 1;
  const profile = await prisma.shopProfile.create({
    data: {
      organizationId: org.id,
      userId: owner.id,
      fullName: `Owner ${tag}`,
      dateOfBirth: new Date("1980-01-01"),
      shopName: `Shop ${tag}`,
      community: "KARWAN_BAZAR",
      shopAddress: "Stall 1",
      mfsNumber: "01712345678",
      nidNumber: `9${Date.now()}${nidCounter}`.slice(0, 17),
      tradeLicenceNumber: `TL-${tag}`,
      status: opts.status,
    },
  });
  for (const kind of DOCUMENT_KINDS) {
    const st = typeof opts.docStatus === "object" && opts.docStatus !== null ? opts.docStatus[kind] : opts.docStatus;
    const status = st === undefined ? "PENDING_REVIEW" : st;
    if (status === null) continue;
    const c = checked(`${tag}-${kind}`);
    await prisma.kybDocument.create({
      data: { profileId: profile.id, kind, mimeType: c.mimeType, sizeBytes: c.sizeBytes, sha256: c.sha256, data: c.data, fileName: c.fileName, status },
    });
  }
  return { profileId: profile.id, organizationId: org.id, ownerUserId: owner.id };
}

/** Removes every fixture shop (documents/notifications cascade). Audit rows are append-only and stay. */
export async function cleanupShops(): Promise<void> {
  const users = await prisma.user.findMany({ where: { email: { endsWith: SHOP_DOMAIN } }, select: { id: true, organizationId: true } });
  if (users.length === 0) return;
  const userIds = users.map((u) => u.id);
  await prisma.shopProfile.deleteMany({ where: { userId: { in: userIds } } });
  await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  await prisma.organization.deleteMany({ where: { id: { in: users.map((u) => u.organizationId) } } });
}

export async function docOf(profileId: string, kind: (typeof DOCUMENT_KINDS)[number]) {
  return prisma.kybDocument.findUniqueOrThrow({
    where: { profileId_kind: { profileId, kind } },
    select: { id: true, sha256: true, status: true, reviewNote: true, reviewedAt: true, reuploadedAt: true },
  });
}

export async function auditFor(targetId: string, action?: string) {
  return prisma.adminAuditLog.findMany({ where: { targetId, ...(action ? { action } : {}) }, orderBy: { createdAt: "asc" } });
}
