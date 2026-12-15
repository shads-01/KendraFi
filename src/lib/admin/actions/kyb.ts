import "server-only";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { notify } from "@/lib/notifications";
import { DOCUMENT_KINDS } from "@/lib/shop-onboarding";
import { lockDocuments, lockProfile, type DocumentKind, type LockedDocument, type LockedProfile } from "@/lib/kyb-documents";
import { AdminError, type AdminContext } from "@/lib/admin/guard";
import { hasDocumentView, KYB_DOCUMENT_TARGET, writeAudit } from "@/lib/admin/audit";
import type { RequestMeta } from "@/lib/admin/http";
import { NOTICES } from "@/lib/admin/notices";
import { parseDecision, parseDocumentKind, parseOptionalBangla, parseReason, parseSha256, parseUuid } from "@/lib/admin/validate";

// Hash-bound KYB review and shop decisions (design §9). Every mutation:
// validate → lock profile → lock documents in DOCUMENT_KINDS order → recheck
// current state, hash and same-admin DOC_VIEW proof → guarded update →
// notification → audit, all in one transaction (audit failure rolls back).

type Tx = Prisma.TransactionClient;
export const SHOP_TARGET = "shop_profile";
const STREAMABLE_MIME = ["image/jpeg", "image/png", "application/pdf"] as const;

function uuidOr404(v: string): string {
  const id = parseUuid(v);
  if (!id) throw new AdminError(404, "not_found");
  return id;
}

function bad(): never {
  throw new AdminError(400, "invalid_input");
}

export async function lockTarget(tx: Tx, admin: AdminContext, profileId: string): Promise<LockedProfile> {
  const profile = await lockProfile(tx, profileId);
  if (!profile) throw new AdminError(404, "not_found");
  // P0 forbids staff-owned shops; reject defensively anyway (design §8).
  if (profile.organizationId === admin.auth.organization.id) throw new AdminError(403, "own_shop");
  return profile;
}

/**
 * Legacy backlog (design §9): an APPROVED shop with a missing or unverified
 * document, or with no completed panel review (no SHOP_APPROVE evidence).
 */
async function inLegacyBacklog(tx: Tx, profileId: string, docs: LockedDocument[]): Promise<boolean> {
  if (docs.length < DOCUMENT_KINDS.length || docs.some((d) => d.status !== "VERIFIED")) return true;
  const reviewed = await tx.adminAuditLog.findFirst({
    where: { action: "SHOP_APPROVE", targetType: SHOP_TARGET, targetId: profileId },
    select: { id: true },
  });
  return reviewed === null;
}

/** All three documents present and VERIFIED, and this admin viewed every current hash. */
async function assertApprovable(tx: Tx, admin: AdminContext, docs: LockedDocument[]): Promise<Record<string, string>> {
  if (docs.length !== DOCUMENT_KINDS.length || docs.some((d) => d.status !== "VERIFIED")) {
    throw new AdminError(409, "documents_not_verified");
  }
  const hashes: Record<string, string> = {};
  for (const d of docs) {
    // Different reviewers may not pool views: the approver must have seen all three.
    if (!(await hasDocumentView(tx, admin.adminId, d.id, d.sha256))) throw new AdminError(409, "document_changed");
    hashes[d.kind] = d.sha256;
  }
  return hashes;
}

/**
 * Stream proof: records DOC_VIEW (safe metadata only) before the bytes leave
 * the transaction. No lock — a concurrent re-upload simply produces a view of
 * whichever version was read, bound to that version's hash.
 */
export async function viewKybDocument(
  admin: AdminContext,
  profileIdRaw: string,
  kindRaw: string,
  meta: RequestMeta,
): Promise<{ id: string; kind: DocumentKind; mimeType: string; sizeBytes: number; sha256: string; fileName: string | null; data: Buffer }> {
  const profileId = uuidOr404(profileIdRaw);
  const kind = parseDocumentKind(kindRaw);
  if (!kind) throw new AdminError(404, "not_found");
  return prisma.$transaction(async (tx) => {
    const doc = await tx.kybDocument.findUnique({
      where: { profileId_kind: { profileId, kind } },
      select: {
        id: true,
        mimeType: true,
        sizeBytes: true,
        sha256: true,
        fileName: true,
        data: true,
        profile: { select: { organizationId: true } },
      },
    });
    if (!doc) throw new AdminError(404, "not_found");
    if (doc.profile.organizationId === admin.auth.organization.id) throw new AdminError(403, "own_shop");
    // Checked before the view is recorded: a document that cannot be streamed must not leave a DOC_VIEW row.
    if (!STREAMABLE_MIME.includes(doc.mimeType as (typeof STREAMABLE_MIME)[number])) throw new AdminError(404, "not_found");
    await writeAudit(tx, admin, {
      action: "DOC_VIEW",
      targetType: KYB_DOCUMENT_TARGET,
      targetId: doc.id,
      meta: { profileId, documentId: doc.id, kind, mimeType: doc.mimeType, sizeBytes: doc.sizeBytes, sha256: doc.sha256 },
      request: meta,
    });
    return {
      id: doc.id,
      kind,
      mimeType: doc.mimeType,
      sizeBytes: doc.sizeBytes,
      sha256: doc.sha256,
      fileName: doc.fileName,
      data: Buffer.from(doc.data),
    };
  });
}

export async function reviewKybDocument(
  admin: AdminContext,
  profileIdRaw: string,
  kindRaw: string,
  input: { decision: unknown; note: unknown; expectedSha256: unknown },
  meta: RequestMeta,
): Promise<{ kind: string; status: string }> {
  const profileId = uuidOr404(profileIdRaw);
  const kind = parseDocumentKind(kindRaw);
  if (!kind) throw new AdminError(404, "not_found");
  const decision = parseDecision(input.decision);
  const note = parseReason(input.note);
  const expectedSha256 = parseSha256(input.expectedSha256);
  if (!decision || !note || !expectedSha256) bad();

  return prisma.$transaction(async (tx) => {
    await lockTarget(tx, admin, profileId);
    const [doc] = await lockDocuments(tx, profileId, [kind]);
    if (!doc) throw new AdminError(404, "not_found");
    if (doc.sha256 !== expectedSha256) throw new AdminError(409, "document_changed");
    if (doc.status !== "PENDING_REVIEW") throw new AdminError(409, "already_decided");
    if (!(await hasDocumentView(tx, admin.adminId, doc.id, doc.sha256))) throw new AdminError(409, "document_changed");

    const now = new Date();
    const updated = await tx.kybDocument.updateMany({
      where: { id: doc.id, sha256: doc.sha256, status: "PENDING_REVIEW" },
      data: { status: decision, reviewNote: note, reviewedAt: now },
    });
    if (updated.count !== 1) throw new AdminError(409, "document_changed");
    await writeAudit(tx, admin, {
      action: "DOC_REVIEW",
      targetType: KYB_DOCUMENT_TARGET,
      targetId: doc.id,
      before: { status: doc.status, reviewNote: null },
      after: { status: decision, reviewNote: note },
      reason: note,
      meta: { profileId, kind, sha256: doc.sha256 },
      request: meta,
    });
    return { kind, status: decision };
  });
}

export type ShopDecision = "APPROVE" | "REJECT" | "CONFIRM_REVIEW";

export async function decideShop(
  admin: AdminContext,
  profileIdRaw: string,
  decision: ShopDecision,
  reasonEnRaw: unknown,
  reasonBnRaw: unknown,
  meta: RequestMeta,
): Promise<{ status: string }> {
  const profileId = uuidOr404(profileIdRaw);
  if (decision !== "APPROVE" && decision !== "REJECT" && decision !== "CONFIRM_REVIEW") bad();
  const reasonEn = parseReason(reasonEnRaw);
  const reasonBn = parseOptionalBangla(reasonBnRaw);
  if (!reasonEn || !reasonBn.ok) bad();

  return prisma.$transaction(async (tx) => {
    const profile = await lockTarget(tx, admin, profileId);
    const docs = await lockDocuments(tx, profileId);
    if (profile.status === "SUSPENDED") throw new AdminError(409, "shop_suspended");
    const now = new Date();

    if (decision === "APPROVE") {
      if (profile.status !== "PENDING_REVIEW") throw new AdminError(409, "already_decided");
      const hashes = await assertApprovable(tx, admin, docs);
      const res = await tx.shopProfile.updateMany({
        where: { id: profileId, status: "PENDING_REVIEW" },
        data: { status: "APPROVED", reviewNote: reasonEn, reviewedAt: now },
      });
      if (res.count !== 1) throw new AdminError(409, "already_decided");
      await notify(tx, [{ profileId, ...NOTICES.SHOP_APPROVED(reasonEn, reasonBn.value) }]);
      await writeAudit(tx, admin, {
        action: "SHOP_APPROVE",
        targetType: SHOP_TARGET,
        targetId: profileId,
        before: { status: profile.status },
        after: { status: "APPROVED" },
        reason: reasonEn,
        meta: { hashes, reasonBn: reasonBn.value !== null },
        request: meta,
      });
      return { status: "APPROVED" };
    }

    if (decision === "CONFIRM_REVIEW") {
      if (profile.status !== "APPROVED" || !(await inLegacyBacklog(tx, profileId, docs))) {
        throw new AdminError(409, "shop_changed");
      }
      const hashes = await assertApprovable(tx, admin, docs);
      const res = await tx.shopProfile.updateMany({
        where: { id: profileId, status: "APPROVED" },
        data: { reviewNote: reasonEn, reviewedAt: now },
      });
      if (res.count !== 1) throw new AdminError(409, "shop_changed");
      // Evidence of a completed panel review; status does not change, so no shop notice.
      await writeAudit(tx, admin, {
        action: "SHOP_APPROVE",
        targetType: SHOP_TARGET,
        targetId: profileId,
        before: { reviewedAt: profile.reviewedAt },
        after: { reviewedAt: now },
        reason: reasonEn,
        meta: { hashes, confirmReview: true },
        request: meta,
      });
      return { status: "APPROVED" };
    }

    // REJECT: from PENDING_REVIEW, or from APPROVED only while still in the legacy backlog.
    if (profile.status === "REJECTED") throw new AdminError(409, "already_decided");
    if (profile.status === "APPROVED" && !(await inLegacyBacklog(tx, profileId, docs))) {
      throw new AdminError(409, "shop_changed");
    }
    const res = await tx.shopProfile.updateMany({
      where: { id: profileId, status: profile.status },
      data: { status: "REJECTED", reviewNote: reasonEn, reviewedAt: now },
    });
    if (res.count !== 1) throw new AdminError(409, "shop_changed");
    await notify(tx, [{ profileId, ...NOTICES.SHOP_REJECTED(reasonEn, reasonBn.value) }]);
    await writeAudit(tx, admin, {
      action: "SHOP_REJECT",
      targetType: SHOP_TARGET,
      targetId: profileId,
      before: { status: profile.status },
      after: { status: "REJECTED" },
      reason: reasonEn,
      meta: { legacyBacklog: profile.status === "APPROVED", reasonBn: reasonBn.value !== null },
      request: meta,
    });
    return { status: "REJECTED" };
  });
}

export async function requestShopChanges(
  admin: AdminContext,
  profileIdRaw: string,
  reasonEnRaw: unknown,
  reasonBnRaw: unknown,
  meta: RequestMeta,
): Promise<{ rejectedKinds: string[] }> {
  const profileId = uuidOr404(profileIdRaw);
  const reasonEn = parseReason(reasonEnRaw);
  const reasonBn = parseOptionalBangla(reasonBnRaw);
  if (!reasonEn || !reasonBn.ok) bad();

  return prisma.$transaction(async (tx) => {
    await lockTarget(tx, admin, profileId);
    const docs = await lockDocuments(tx, profileId);
    const rejectedKinds = docs.filter((d) => d.status === "REJECTED").map((d) => d.kind);
    if (rejectedKinds.length === 0) throw new AdminError(409, "no_rejected_documents");
    await notify(tx, [{ profileId, ...NOTICES.KYB_CHANGES_REQUESTED(reasonEn, reasonBn.value, rejectedKinds) }]);
    await writeAudit(tx, admin, {
      action: "KYB_CHANGES_REQUESTED",
      targetType: SHOP_TARGET,
      targetId: profileId,
      reason: reasonEn,
      meta: { kinds: rejectedKinds, hashes: Object.fromEntries(docs.filter((d) => d.status === "REJECTED").map((d) => [d.kind, d.sha256])) },
      request: meta,
    });
    return { rejectedKinds };
  });
}
