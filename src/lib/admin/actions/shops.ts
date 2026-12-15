import "server-only";
import { prisma } from "@/lib/prisma";
import { DOCUMENT_KINDS } from "@/lib/shop-onboarding";
import { lockDocuments } from "@/lib/kyb-documents";
import { notify } from "@/lib/notifications";
import { AdminError, type AdminContext } from "@/lib/admin/guard";
import { canAdmin } from "@/lib/admin/rbac";
import { hasDocumentView, writeAudit } from "@/lib/admin/audit";
import type { RequestMeta } from "@/lib/admin/http";
import { NOTICES } from "@/lib/admin/notices";
import { parseOptionalBangla, parseReason, parseUuid } from "@/lib/admin/validate";
import { lockTarget, SHOP_TARGET } from "@/lib/admin/actions/kyb";

// Suspension and reinstatement (design §10, §5). Both run under the shop-profile lock with a
// guarded status update, and write audit plus notice in the same transaction.
// Each action also checks its own permission (defence in depth; routes check too).

function uuidOr404(v: string): string {
  const id = parseUuid(v);
  if (!id) throw new AdminError(404, "not_found");
  return id;
}

export async function suspendShop(
  admin: AdminContext,
  profileIdRaw: string,
  reasonRaw: unknown,
  reasonBnRaw: unknown,
  meta: RequestMeta,
): Promise<{ status: "SUSPENDED" }> {
  if (!canAdmin(admin.role, "shop:suspend")) throw new AdminError(403, "forbidden");
  const profileId = uuidOr404(profileIdRaw);
  const reasonEn = parseReason(reasonRaw);
  const reasonBn = parseOptionalBangla(reasonBnRaw);
  if (!reasonEn || !reasonBn.ok) throw new AdminError(400, "invalid_input");
  return prisma.$transaction(async (tx) => {
    const profile = await lockTarget(tx, admin, profileId);
    if (profile.status !== "APPROVED") throw new AdminError(409, "not_approved");
    const res = await tx.shopProfile.updateMany({
      where: { id: profileId, status: "APPROVED" },
      data: { status: "SUSPENDED" },
    });
    if (res.count !== 1) throw new AdminError(409, "not_approved");
    await notify(tx, [{ profileId, ...NOTICES.SHOP_SUSPENDED(reasonEn, reasonBn.value) }]);
    await writeAudit(tx, admin, {
      action: "SHOP_SUSPEND",
      targetType: SHOP_TARGET,
      targetId: profileId,
      before: { status: "APPROVED" },
      after: { status: "SUSPENDED" },
      reason: reasonEn,
      request: meta,
    });
    return { status: "SUSPENDED" as const };
  });
}

export async function reinstateShop(
  admin: AdminContext,
  profileIdRaw: string,
  reasonRaw: unknown,
  reasonBnRaw: unknown,
  meta: RequestMeta,
): Promise<{ status: "APPROVED" }> {
  if (!canAdmin(admin.role, "shop:reinstate")) throw new AdminError(403, "forbidden");
  const profileId = uuidOr404(profileIdRaw);
  const reasonEn = parseReason(reasonRaw);
  const reasonBn = parseOptionalBangla(reasonBnRaw);
  if (!reasonEn || !reasonBn.ok) throw new AdminError(400, "invalid_input");
  return prisma.$transaction(async (tx) => {
    const profile = await lockTarget(tx, admin, profileId);
    if (profile.status !== "SUSPENDED") throw new AdminError(409, "not_suspended");
    const docs = await lockDocuments(tx, profileId);
    // Reinstatement needs all three current documents VERIFIED, and this admin must have viewed each current
    // hash (design §9 proof rule), so a reinstatement never rests on bytes nobody in this session looked at.
    const verified = DOCUMENT_KINDS.every((k) => docs.some((d) => d.kind === k && d.status === "VERIFIED"));
    if (!verified) throw new AdminError(409, "documents_not_verified");
    for (const d of docs) {
      if (!(await hasDocumentView(tx, admin.adminId, d.id, d.sha256))) throw new AdminError(409, "documents_not_viewed");
    }
    const res = await tx.shopProfile.updateMany({
      where: { id: profileId, status: "SUSPENDED" },
      data: { status: "APPROVED" },
    });
    if (res.count !== 1) throw new AdminError(409, "not_suspended");
    await notify(tx, [{ profileId, ...NOTICES.SHOP_REINSTATED(reasonEn, reasonBn.value) }]);
    await writeAudit(tx, admin, {
      action: "SHOP_REINSTATE",
      targetType: SHOP_TARGET,
      targetId: profileId,
      before: { status: "SUSPENDED" },
      after: { status: "APPROVED" },
      reason: reasonEn,
      meta: { hashes: Object.fromEntries(docs.map((d) => [d.kind, d.sha256])) },
      request: meta,
    });
    return { status: "APPROVED" as const };
  });
}
