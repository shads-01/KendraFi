import "server-only";
import type { Prisma } from "@prisma/client";
import type { AdminContext } from "@/lib/admin/guard";
import type { RequestMeta } from "@/lib/admin/http";

// Append-only admin evidence (design §12). Business mutations call writeAudit
// with the domain transaction client so an audit failure rolls the mutation
// back. Rows hold changed fields only and never bytes, full PII or secrets.

export const AUDIT_ACTIONS = [
  "ADMIN_BOOTSTRAP",
  "ADMIN_DISABLE",
  "ADMIN_ACCESS_DENIED",
  "DOC_VIEW",
  "DOC_REVIEW",
  "PII_REVEAL",
  "KYB_CHANGES_REQUESTED",
  "SHOP_APPROVE",
  "SHOP_REJECT",
  "SHOP_SUSPEND",
  "SHOP_REINSTATE",
] as const;
export type AuditAction = (typeof AUDIT_ACTIONS)[number];

export type AuditEntry = {
  action: string;
  targetType?: string;
  targetId?: string;
  before?: Record<string, unknown>;
  after?: Record<string, unknown>;
  reason?: string;
  meta?: Record<string, unknown>;
  request?: RequestMeta;
};

/** Target type every DOC_VIEW / DOC_REVIEW row uses; hasDocumentView matches on it. */
export const KYB_DOCUMENT_TARGET = "kyb_document";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function assertNoBytes(value: unknown, depth = 0): void {
  if (value instanceof ArrayBuffer || ArrayBuffer.isView(value)) throw new Error("audit rows must not contain raw bytes");
  if (value === null || typeof value !== "object" || value instanceof Date) return;
  if (depth > 8) throw new Error("audit rows must not contain raw bytes or deeply nested values");
  for (const v of Object.values(value as Record<string, unknown>)) assertNoBytes(v, depth + 1);
}

const comparable = (v: unknown) => JSON.stringify(v instanceof Date ? v.toISOString() : v ?? null);

/** Keep only keys whose values differ between before and after. */
export function changedFields(
  before: Record<string, unknown> = {},
  after: Record<string, unknown> = {},
): { before: Record<string, unknown>; after: Record<string, unknown> } {
  const b: Record<string, unknown> = {};
  const a: Record<string, unknown> = {};
  for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
    if (comparable(before[key]) === comparable(after[key])) continue;
    if (key in before) b[key] = before[key] instanceof Date ? (before[key] as Date).toISOString() : before[key];
    if (key in after) a[key] = after[key] instanceof Date ? (after[key] as Date).toISOString() : after[key];
  }
  return { before: b, after: a };
}

const json = (v: Record<string, unknown> | undefined) =>
  v && Object.keys(v).length ? (v as Prisma.InputJsonValue) : undefined;

export async function writeAudit(
  tx: Prisma.TransactionClient,
  actor: AdminContext | { kind: "SYSTEM" },
  entry: AuditEntry,
): Promise<void> {
  if (!(AUDIT_ACTIONS as readonly string[]).includes(entry.action)) throw new Error(`unknown audit action: ${entry.action}`);
  // Design §7/§12: every admin-actor row carries the request id and request metadata.
  if ("adminId" in actor && !entry.request?.requestId) throw new Error("admin audit rows require request metadata");
  assertNoBytes(entry.before);
  assertNoBytes(entry.after);
  assertNoBytes(entry.meta);
  const diff = entry.before || entry.after ? changedFields(entry.before, entry.after) : null;
  const isAdmin = "adminId" in actor;
  await tx.adminAuditLog.create({
    data: {
      adminId: isAdmin ? actor.adminId : null,
      userId: isAdmin ? actor.auth.user.id : null,
      adminRole: isAdmin ? actor.role : null,
      action: entry.action,
      targetType: entry.targetType ?? null,
      targetId: entry.targetId ?? null,
      before: json(diff?.before),
      after: json(diff?.after),
      reason: entry.reason ?? null,
      meta: json(entry.meta),
      requestId: entry.request?.requestId ?? null,
      ip: entry.request?.ip ?? null,
      userAgent: entry.request?.userAgent ?? null,
    },
  });
}

/**
 * Proof that this admin streamed exactly these bytes: a DOC_VIEW row for the
 * same admin, document id and SHA-256. Used under the profile/document locks.
 */
export async function hasDocumentView(
  tx: Prisma.TransactionClient,
  adminId: string,
  documentId: string,
  sha256: string,
): Promise<boolean> {
  if (!UUID_RE.test(adminId) || !UUID_RE.test(documentId) || !/^[0-9a-f]{64}$/.test(sha256)) return false;
  const row = await tx.adminAuditLog.findFirst({
    where: {
      adminId,
      action: "DOC_VIEW",
      targetType: KYB_DOCUMENT_TARGET,
      targetId: documentId,
      meta: { path: ["sha256"], equals: sha256 },
    },
    select: { id: true },
  });
  return row !== null;
}
