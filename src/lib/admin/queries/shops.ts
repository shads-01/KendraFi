import "server-only";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { COMMUNITIES, DOCUMENT_KINDS, type DocumentKind } from "@/lib/shop-onboarding";
import { AdminError, type AdminContext } from "@/lib/admin/guard";
import { ADMIN_TAB_PERMISSIONS, canAdmin, type AdminAction } from "@/lib/admin/rbac";
import { hasDocumentView, writeAudit } from "@/lib/admin/audit";
import type { RequestMeta } from "@/lib/admin/http";
import { maskDob, maskMfs, maskNid } from "@/lib/admin/mask";
import { encodeCursor, parseCursor, parseReason, parseUuid } from "@/lib/admin/validate";
import { SHOP_TARGET } from "@/lib/admin/actions/kyb";

// Admin read models for KYB (design §11). Explicit selects only; PII is masked
// here, before serialization; dates leave as ISO strings; no document bytes.

export const PAGE_SIZE = 50;

export type KybQueueView = "pending" | "backlog";
export type KybDocSummary = { kind: DocumentKind; status: string; reuploaded: boolean };
export type KybQueueItem = {
  id: string;
  shopName: string;
  ownerName: string;
  community: string;
  status: string;
  createdAt: string;
  waitingSince: string;
  reuploaded: boolean;
  documents: KybDocSummary[];
  missingKinds: DocumentKind[];
};

type QueueRow = {
  id: string;
  shopName: string;
  fullName: string;
  community: string;
  status: string;
  createdAt: Date;
  docs: { kind: string; status: string; reuploadedAt: string | null }[] | null;
};

/**
 * Pending-review queue, or the legacy backlog (APPROVED with a missing or
 * unverified document, or no completed panel review). Keyset pagination on
 * (created_at DESC, id DESC); a malformed cursor is a 400.
 */
export async function kybQueue(
  filters: { view: KybQueueView; orgId: string },
  cursor?: string | null,
): Promise<{ items: KybQueueItem[]; nextCursor: string | null }> {
  const after = cursor ? parseCursor(cursor) : null;
  if (cursor && !after) throw new AdminError(400, "invalid_cursor");
  const keyset = after
    ? Prisma.sql`AND (p.created_at, p.id) < (${after.createdAt}, ${after.id}::uuid)`
    : Prisma.empty;
  const predicate =
    filters.view === "backlog"
      ? Prisma.sql`p.status = 'APPROVED' AND (
          (SELECT count(*) FROM kyb_documents d WHERE d.profile_id = p.id AND d.status = 'VERIFIED') < ${DOCUMENT_KINDS.length}
          OR NOT EXISTS (SELECT 1 FROM admin_audit_log a
                          WHERE a.action = 'SHOP_APPROVE' AND a.target_type = ${SHOP_TARGET} AND a.target_id = p.id::text))`
      : Prisma.sql`p.status = 'PENDING_REVIEW'`;
  const rows = await prisma.$queryRaw<QueueRow[]>`
    SELECT p.id, p.shop_name AS "shopName", p.full_name AS "fullName", p.community, p.status, p.created_at AS "createdAt",
           (SELECT json_agg(json_build_object('kind', d.kind, 'status', d.status, 'reuploadedAt', d.reuploaded_at))
              FROM kyb_documents d WHERE d.profile_id = p.id) AS docs
      FROM shop_profiles p
     WHERE p.organization_id <> ${filters.orgId}::uuid AND ${predicate} ${keyset}
     ORDER BY p.created_at DESC, p.id DESC
     LIMIT ${PAGE_SIZE + 1}`;
  const page = rows.slice(0, PAGE_SIZE);
  const items = page.map((r): KybQueueItem => {
    const docs = (r.docs ?? [])
      .filter((d): d is { kind: DocumentKind; status: string; reuploadedAt: string | null } =>
        (DOCUMENT_KINDS as readonly string[]).includes(d.kind),
      )
      .sort((a, b) => DOCUMENT_KINDS.indexOf(a.kind) - DOCUMENT_KINDS.indexOf(b.kind));
    const reuploads = docs.map((d) => d.reuploadedAt).filter((v): v is string => Boolean(v));
    const latest = reuploads.map((v) => new Date(v)).sort((a, b) => b.getTime() - a.getTime())[0];
    return {
      id: r.id,
      shopName: r.shopName,
      ownerName: r.fullName,
      community: r.community,
      status: r.status,
      createdAt: r.createdAt.toISOString(),
      waitingSince: (latest ?? r.createdAt).toISOString(),
      reuploaded: reuploads.length > 0,
      documents: docs.map((d) => ({ kind: d.kind, status: d.status, reuploaded: Boolean(d.reuploadedAt) })),
      missingKinds: DOCUMENT_KINDS.filter((k) => !docs.some((d) => d.kind === k)),
    };
  });
  const last = page[page.length - 1];
  return { items, nextCursor: rows.length > PAGE_SIZE && last ? encodeCursor(last.createdAt, last.id) : null };
}

export type KybWorkspaceDocument = {
  id: string;
  kind: DocumentKind;
  status: string;
  mimeType: string;
  sizeBytes: number;
  sha256: string;
  fileName: string | null;
  reviewNote: string | null;
  reviewedAt: string | null;
  reuploadedAt: string | null;
  viewedByMe: boolean;
};

export type KybWorkspace = {
  profile: {
    id: string;
    shopName: string;
    ownerName: string;
    community: string;
    shopAddress: string;
    tradeLicenceNumber: string;
    nidMasked: string;
    mfsMasked: string;
    dobMasked: string;
    status: string;
    reviewNote: string | null;
    reviewedAt: string | null;
    createdAt: string;
  };
  documents: KybWorkspaceDocument[];
  missingKinds: DocumentKind[];
  legacyBacklog: boolean;
  can: { readDocuments: boolean; review: boolean; decide: boolean; revealPii: boolean };
};

const iso = (d: Date | null) => (d ? d.toISOString() : null);

/** Review workspace metadata. Auditors receive it too; bytes are a separate, stricter route. */
export async function kybWorkspace(profileIdRaw: string, admin: AdminContext): Promise<KybWorkspace> {
  const profileId = parseUuid(profileIdRaw);
  if (!profileId) throw new AdminError(404, "not_found");
  const p = await prisma.shopProfile.findUnique({
    where: { id: profileId },
    select: {
      id: true,
      organizationId: true,
      shopName: true,
      fullName: true,
      community: true,
      shopAddress: true,
      tradeLicenceNumber: true,
      nidNumber: true,
      mfsNumber: true,
      dateOfBirth: true,
      status: true,
      reviewNote: true,
      reviewedAt: true,
      createdAt: true,
      documents: {
        select: {
          id: true,
          kind: true,
          status: true,
          mimeType: true,
          sizeBytes: true,
          sha256: true,
          fileName: true,
          reviewNote: true,
          reviewedAt: true,
          reuploadedAt: true,
        },
      },
    },
  });
  if (!p) throw new AdminError(404, "not_found");
  if (p.organizationId === admin.auth.organization.id) throw new AdminError(403, "own_shop");

  const documents: KybWorkspaceDocument[] = [];
  for (const kind of DOCUMENT_KINDS) {
    const d = p.documents.find((x) => x.kind === kind);
    if (!d) continue;
    documents.push({
      id: d.id,
      kind,
      status: d.status,
      mimeType: d.mimeType,
      sizeBytes: d.sizeBytes,
      sha256: d.sha256,
      fileName: d.fileName,
      reviewNote: d.reviewNote,
      reviewedAt: iso(d.reviewedAt),
      reuploadedAt: iso(d.reuploadedAt),
      viewedByMe: await hasDocumentView(prisma, admin.adminId, d.id, d.sha256),
    });
  }
  const allVerified = documents.length === DOCUMENT_KINDS.length && documents.every((d) => d.status === "VERIFIED");
  const completed =
    p.status === "APPROVED" && allVerified
      ? (await prisma.adminAuditLog.findFirst({
          where: { action: "SHOP_APPROVE", targetType: SHOP_TARGET, targetId: p.id },
          select: { id: true },
        })) !== null
      : false;

  return {
    profile: {
      id: p.id,
      shopName: p.shopName,
      ownerName: p.fullName,
      community: p.community,
      shopAddress: p.shopAddress,
      tradeLicenceNumber: p.tradeLicenceNumber,
      nidMasked: maskNid(p.nidNumber),
      mfsMasked: maskMfs(p.mfsNumber),
      dobMasked: maskDob(p.dateOfBirth),
      status: p.status,
      reviewNote: p.reviewNote,
      reviewedAt: iso(p.reviewedAt),
      createdAt: p.createdAt.toISOString(),
    },
    documents,
    missingKinds: DOCUMENT_KINDS.filter((k) => !documents.some((d) => d.kind === k)),
    legacyBacklog: p.status === "APPROVED" && !completed,
    can: {
      readDocuments: canAdmin(admin.role, "kyb:read_document"),
      review: canAdmin(admin.role, "kyb:review"),
      decide: canAdmin(admin.role, "kyb:decide"),
      revealPii: canAdmin(admin.role, "pii:reveal"),
    },
  };
}

export const PII_FIELDS = ["nid", "mfs", "dob"] as const;
export type PiiField = (typeof PII_FIELDS)[number];

/**
 * One unmasked field, returned only after its PII_REVEAL audit row is inserted
 * in the same transaction (design §12). The audit row never holds the value.
 */
export async function revealPii(
  admin: AdminContext,
  profileIdRaw: string,
  fieldRaw: unknown,
  reasonRaw: unknown,
  meta: RequestMeta,
): Promise<string> {
  const profileId = parseUuid(profileIdRaw);
  if (!profileId) throw new AdminError(404, "not_found");
  const field = (PII_FIELDS as readonly unknown[]).includes(fieldRaw) ? (fieldRaw as PiiField) : null;
  const reason = parseReason(reasonRaw);
  if (!field || !reason) throw new AdminError(400, "invalid_input");
  return prisma.$transaction(async (tx) => {
    const p = await tx.shopProfile.findUnique({
      where: { id: profileId },
      select: { organizationId: true, nidNumber: true, mfsNumber: true, dateOfBirth: true },
    });
    if (!p) throw new AdminError(404, "not_found");
    if (p.organizationId === admin.auth.organization.id) throw new AdminError(403, "own_shop");
    await writeAudit(tx, admin, {
      action: "PII_REVEAL",
      targetType: SHOP_TARGET,
      targetId: profileId,
      reason,
      meta: { field },
      request: meta,
    });
    if (field === "nid") return p.nidNumber;
    if (field === "mfs") return p.mfsNumber;
    return p.dateOfBirth.toISOString().slice(0, 10);
  });
}

// ---------------------------------------------------------------- shop directory and detail (design §11)

export const SHOP_STATUSES = ["PENDING_REVIEW", "APPROVED", "REJECTED", "SUSPENDED"] as const;
export type ShopTab = keyof typeof ADMIN_TAB_PERMISSIONS;
export const SHOP_TABS = Object.keys(ADMIN_TAB_PERMISSIONS) as ShopTab[];
const money = (v: { toFixed(d: number): string } | null | undefined) => (v == null ? null : v.toFixed(2));

export type ShopListItem = {
  id: string;
  shopName: string;
  ownerName: string;
  community: string;
  status: string;
  createdAt: string;
};

/** Shop directory: status and community filters; search matches shop or owner name only (never NID or MFS). */
export async function shopList(
  filters: { status?: string | null; community?: string | null; q?: string | null },
  admin: AdminContext,
  cursor?: string | null,
): Promise<{ items: ShopListItem[]; nextCursor: string | null }> {
  if (!canAdmin(admin.role, "shop:read")) throw new AdminError(403, "forbidden");
  if (filters.status && !(SHOP_STATUSES as readonly string[]).includes(filters.status)) throw new AdminError(400, "invalid_input");
  if (filters.community && !COMMUNITIES.some((c) => c.id === filters.community)) throw new AdminError(400, "invalid_input");
  const q = (filters.q ?? "").trim().slice(0, 80);
  const after = cursor ? parseCursor(cursor) : null;
  if (cursor && !after) throw new AdminError(400, "invalid_cursor");
  const rows = await prisma.shopProfile.findMany({
    where: {
      organizationId: { not: admin.auth.organization.id },
      ...(filters.status ? { status: filters.status } : {}),
      ...(filters.community ? { community: filters.community } : {}),
      ...(q ? { OR: [{ shopName: { contains: q, mode: "insensitive" } }, { fullName: { contains: q, mode: "insensitive" } }] } : {}),
      ...(after ? { OR: [{ createdAt: { lt: after.createdAt } }, { createdAt: after.createdAt, id: { lt: after.id } }] } : {}),
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: PAGE_SIZE + 1,
    select: { id: true, shopName: true, fullName: true, community: true, status: true, createdAt: true },
  });
  const page = rows.slice(0, PAGE_SIZE);
  const last = page[page.length - 1];
  return {
    items: page.map((r) => ({
      id: r.id, shopName: r.shopName, ownerName: r.fullName, community: r.community, status: r.status, createdAt: r.createdAt.toISOString(),
    })),
    nextCursor: rows.length > PAGE_SIZE && last ? encodeCursor(last.createdAt, last.id) : null,
  };
}

/**
 * One tab of a shop. The tab's permission is checked before anything is read; the view returns stored values
 * only (no engine derivation), masked PII, and metadata (never bytes) for documents and evidence.
 */
export async function shopDetail(profileIdRaw: string, tab: string, admin: AdminContext) {
  if (!(SHOP_TABS as string[]).includes(tab)) throw new AdminError(400, "invalid_input");
  const t = tab as ShopTab;
  if (!canAdmin(admin.role, ADMIN_TAB_PERMISSIONS[t] as AdminAction)) throw new AdminError(403, "forbidden");
  const id = parseUuid(profileIdRaw);
  if (!id) throw new AdminError(404, "not_found");
  const base = await prisma.shopProfile.findUnique({
    where: { id },
    select: {
      id: true, organizationId: true, shopName: true, fullName: true, community: true, status: true,
      reviewNote: true, reviewedAt: true, createdAt: true,
      mfsNumber: true, nidNumber: true, dateOfBirth: true, shopAddress: true, tradeLicenceNumber: true,
    },
  });
  if (!base) throw new AdminError(404, "not_found");
  if (base.organizationId === admin.auth.organization.id) throw new AdminError(403, "own_shop");
  const header = {
    id: base.id, shopName: base.shopName, ownerName: base.fullName, community: base.community, status: base.status,
  };

  switch (t) {
    case "profile":
      return {
        tab: t, header,
        profile: {
          shopAddress: base.shopAddress,
          tradeLicenceNumber: base.tradeLicenceNumber,
          nidMasked: maskNid(base.nidNumber),
          mfsMasked: maskMfs(base.mfsNumber),
          dobMasked: maskDob(base.dateOfBirth),
          reviewNote: base.reviewNote,
          reviewedAt: iso(base.reviewedAt),
          createdAt: base.createdAt.toISOString(),
        },
      };
    case "documents": {
      const docs = await prisma.kybDocument.findMany({
        where: { profileId: id },
        select: { id: true, kind: true, status: true, mimeType: true, sizeBytes: true, sha256: true, fileName: true, reviewedAt: true, reuploadedAt: true },
      });
      return {
        tab: t, header,
        documents: DOCUMENT_KINDS.map((k) => docs.find((d) => d.kind === k)).filter(Boolean).map((d) => ({
          id: d!.id, kind: d!.kind, status: d!.status, mimeType: d!.mimeType, sizeBytes: d!.sizeBytes, sha256: d!.sha256,
          fileName: d!.fileName, reviewedAt: iso(d!.reviewedAt), reuploadedAt: iso(d!.reuploadedAt),
        })),
      };
    }
    case "wallet": {
      const wallet = await prisma.wallet.findUnique({ where: { profileId: id }, select: { cardNumber: true, balanceBdt: true } });
      const entries = await prisma.walletEntry.findMany({
        where: { profileId: id }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 20,
        select: { id: true, kind: true, direction: true, amountBdt: true, balanceAfterBdt: true, reference: true, createdAt: true },
      });
      return {
        tab: t, header,
        wallet: {
          mode: "TEST_LEDGER",
          cardLast4: wallet ? wallet.cardNumber.slice(-4) : null,
          balanceBdt: money(wallet?.balanceBdt ?? { toFixed: () => "0.00" }),
          entries: entries.map((e) => ({
            id: e.id, kind: e.kind, direction: e.direction, amountBdt: money(e.amountBdt), balanceAfterBdt: money(e.balanceAfterBdt),
            reference: e.reference, createdAt: e.createdAt.toISOString(),
          })),
        },
      };
    }
    case "loans": {
      const loans = await prisma.loanRequest.findMany({
        where: { borrowerProfileId: id }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 50,
        select: {
          id: true, amountBdt: true, tenorDays: true, status: true, totalRateBps: true, disbursedAt: true,
          graceEndsAt: true, closedAt: true, rescheduledCount: true, createdAt: true,
        },
      });
      // Stored values only: principal, rate and dates as recorded by the engine and settlement; no arrears here.
      return {
        tab: t, header,
        loans: loans.map((l) => ({
          id: l.id, amountBdt: money(l.amountBdt), tenorDays: l.tenorDays, status: l.status, totalRateBps: l.totalRateBps,
          disbursedAt: iso(l.disbursedAt), graceEndsAt: iso(l.graceEndsAt), closedAt: iso(l.closedAt),
          rescheduledCount: l.rescheduledCount, createdAt: l.createdAt.toISOString(),
        })),
      };
    }
    case "group": {
      const memberships = await prisma.groupMember.findMany({
        where: { profileId: id }, orderBy: { invitedAt: "desc" }, take: 20,
        select: { role: true, status: true, group: { select: { id: true, name: true, status: true, chairProfileId: true, fund: { select: { balanceBdt: true } } } } },
      });
      const advances = await prisma.groupFundAdvance.findMany({
        where: { profileId: id }, orderBy: { createdAt: "desc" }, take: 20,
        select: { id: true, amountBdt: true, repaidBdt: true, loanRequestId: true, createdAt: true },
      });
      const savings = await prisma.savingsAccount.findUnique({ where: { profileId: id }, select: { balanceBdt: true } });
      return {
        tab: t, header,
        group: {
          savingsBalanceBdt: money(savings?.balanceBdt ?? { toFixed: () => "0.00" }),
          memberships: memberships.map((m) => ({
            role: m.role, status: m.status, groupId: m.group.id, groupName: m.group.name, groupStatus: m.group.status,
            isChair: m.group.chairProfileId === id, fundBalanceBdt: money(m.group.fund?.balanceBdt ?? null),
          })),
          advances: advances.map((a) => ({
            id: a.id, loanRequestId: a.loanRequestId, amountBdt: money(a.amountBdt), repaidBdt: money(a.repaidBdt), createdAt: a.createdAt.toISOString(),
          })),
        },
      };
    }
    case "evidence": {
      const [invoices, requests] = await Promise.all([
        prisma.invoiceDocument.findMany({
          where: { profileId: id }, orderBy: { createdAt: "desc" }, take: 20,
          select: { id: true, fileName: true, mimeType: true, sizeBytes: true, sha256: true, reader: true, createdAt: true },
        }),
        prisma.requestDocument.findMany({
          where: { profileId: id }, orderBy: { createdAt: "desc" }, take: 20,
          select: { id: true, fileName: true, mimeType: true, sizeBytes: true, sha256: true, createdAt: true },
        }),
      ]);
      // Metadata only: no parsed transfers, no invoice or request bytes.
      return {
        tab: t, header,
        evidence: {
          invoices: invoices.map((i) => ({ ...i, createdAt: i.createdAt.toISOString() })),
          requestDocuments: requests.map((r) => ({ ...r, createdAt: r.createdAt.toISOString() })),
        },
      };
    }
    case "notifications": {
      const rows = await prisma.notification.findMany({
        where: { profileId: id }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 50,
        select: { id: true, kind: true, titleEn: true, titleBn: true, createdAt: true, readAt: true },
      });
      return {
        tab: t, header,
        notifications: rows.map((r) => ({ ...r, createdAt: r.createdAt.toISOString(), readAt: iso(r.readAt) })),
      };
    }
    case "activity": {
      const rows = await prisma.adminAuditLog.findMany({
        // Without audit:read a reviewer sees only their own rows for this shop (design §8).
        where: { targetType: SHOP_TARGET, targetId: id, ...(canAdmin(admin.role, "audit:read") ? {} : { adminId: admin.adminId }) },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 100,
        select: { id: true, action: true, adminRole: true, reason: true, before: true, after: true, createdAt: true },
      });
      return {
        tab: t, header,
        activity: rows.map((r) => ({ ...r, createdAt: r.createdAt.toISOString() })),
      };
    }
    case "team": {
      const members = await prisma.user.findMany({
        where: { organizationId: base.organizationId }, orderBy: { createdAt: "asc" },
        select: { role: true, name: true, createdAt: true },
      });
      return {
        tab: t, header,
        team: members.map((m) => ({ role: m.role, name: m.name, createdAt: m.createdAt.toISOString() })),
      };
    }
  }
}
