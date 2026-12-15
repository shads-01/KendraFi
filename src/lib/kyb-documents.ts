import "server-only";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { DOCUMENT_KINDS } from "@/lib/shop-onboarding";

// KYB document replacement and the shared lock protocol (design §9). Every
// upload, review, shop decision, suspension and reinstatement locks the shop
// profile first, then the documents it needs in fixed DOCUMENT_KINDS order.

export type DocumentKind = (typeof DOCUMENT_KINDS)[number];
export type CheckedDocument = { mimeType: string; sizeBytes: number; sha256: string; data: Buffer<ArrayBuffer>; fileName: string };
type Tx = Prisma.TransactionClient;

export type LockedProfile = { id: string; organizationId: string; status: string; reviewedAt: Date | null };
export type LockedDocument = { id: string; kind: DocumentKind; sha256: string; status: string; mimeType: string; sizeBytes: number };

/** `SELECT … FOR UPDATE` on the shop profile. Null when it does not exist. */
export async function lockProfile(tx: Tx, profileId: string): Promise<LockedProfile | null> {
  const rows = await tx.$queryRaw<LockedProfile[]>`
    SELECT id, organization_id AS "organizationId", status, reviewed_at AS "reviewedAt"
      FROM shop_profiles WHERE id = ${profileId}::uuid FOR UPDATE`;
  return rows[0] ?? null;
}

/** Lock the requested document rows in fixed DOCUMENT_KINDS order (deadlock-free with every other locker). */
export async function lockDocuments(
  tx: Tx,
  profileId: string,
  kinds: readonly DocumentKind[] = DOCUMENT_KINDS,
): Promise<LockedDocument[]> {
  const order = [...DOCUMENT_KINDS] as string[];
  return tx.$queryRaw<LockedDocument[]>`
    SELECT id, kind, sha256, status, mime_type AS "mimeType", size_bytes AS "sizeBytes"
      FROM kyb_documents
     WHERE profile_id = ${profileId}::uuid AND kind = ANY(${[...kinds] as string[]}::text[])
     ORDER BY array_position(${order}::text[], kind)
       FOR UPDATE`;
}

/** Shop status after a valid re-upload (design §9 table). SUSPENDED never changes here. */
export function statusAfterUpload(current: string): string {
  return current === "APPROVED" || current === "REJECTED" ? "PENDING_REVIEW" : current;
}

/**
 * Replace the current bytes of one document under the profile lock: new hash,
 * PENDING_REVIEW, cleared review fields, `reuploaded_at = now` when a previous
 * row existed, and the shop status policy. Returns the resulting shop status.
 */
export async function replaceKybDocument(
  profileId: string,
  kind: DocumentKind,
  file: CheckedDocument,
  now: Date = new Date(),
): Promise<{ shopStatus: string }> {
  if (!(DOCUMENT_KINDS as readonly string[]).includes(kind)) throw new Error("invalid_kind");
  return prisma.$transaction(async (tx) => {
    const profile = await lockProfile(tx, profileId);
    if (!profile) throw new Error("no_shop_profile");
    const [existing] = await lockDocuments(tx, profileId, [kind]);
    const data = {
      mimeType: file.mimeType,
      sizeBytes: file.sizeBytes,
      sha256: file.sha256,
      data: file.data,
      fileName: file.fileName,
      status: "PENDING_REVIEW",
      reviewNote: null,
      reviewedAt: null,
    };
    if (existing) {
      await tx.kybDocument.update({ where: { id: existing.id }, data: { ...data, reuploadedAt: now } });
    } else {
      await tx.kybDocument.create({ data: { profileId, kind, ...data } });
    }
    const next = statusAfterUpload(profile.status);
    if (next !== profile.status) {
      await tx.shopProfile.update({ where: { id: profileId }, data: { status: next } });
    }
    return { shopStatus: next };
  });
}
