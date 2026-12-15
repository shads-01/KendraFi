import "server-only";
import { prisma } from "@/lib/prisma";
import { AdminError, type AdminContext } from "@/lib/admin/guard";
import { canAdmin } from "@/lib/admin/rbac";
import { encodeCursor, parseCursor, parseUuid } from "@/lib/admin/validate";
import { AUDIT_ACTIONS, type AuditAction } from "@/lib/admin/audit";

// Audit viewer (design §12). `audit:read` sees every row; `audit:read_own` sees only the caller's rows.
// Rows hold changed fields and reasons only. No bytes and no full PII are ever stored in them.

export const AUDIT_PAGE = 50;

export type AuditFilters = { action?: string | null; targetType?: string | null; targetId?: string | null; from?: string | null; to?: string | null; adminId?: string | null };

export async function auditList(filters: AuditFilters, admin: AdminContext, cursor?: string | null) {
  const all = canAdmin(admin.role, "audit:read");
  if (!all && !canAdmin(admin.role, "audit:read_own")) throw new AdminError(403, "forbidden");
  if (filters.action && !(AUDIT_ACTIONS as readonly string[]).includes(filters.action)) throw new AdminError(400, "invalid_input");
  const targetId = filters.targetId ? parseUuid(filters.targetId) : null;
  if (filters.targetId && !targetId) throw new AdminError(400, "invalid_input");
  const from = filters.from ? new Date(filters.from) : null;
  const to = filters.to ? new Date(filters.to) : null;
  if ((from && Number.isNaN(from.getTime())) || (to && Number.isNaN(to.getTime()))) throw new AdminError(400, "invalid_input");
  const after = cursor ? parseCursor(cursor) : null;
  if (cursor && !after) throw new AdminError(400, "invalid_cursor");

  const scope = all
    ? filters.adminId ? parseUuid(filters.adminId) : null
    : admin.adminId;
  if (!all && filters.adminId && parseUuid(filters.adminId) !== admin.adminId) throw new AdminError(403, "forbidden");
  if (filters.adminId && all && !scope) throw new AdminError(400, "invalid_input");

  const rows = await prisma.adminAuditLog.findMany({
    where: {
      ...(scope ? { adminId: scope } : {}),
      ...(filters.action ? { action: filters.action as AuditAction } : {}),
      ...(filters.targetType ? { targetType: filters.targetType } : {}),
      ...(targetId ? { targetId } : {}),
      ...(from || to ? { createdAt: { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } } : {}),
      ...(after ? { OR: [{ createdAt: { lt: after.createdAt } }, { createdAt: after.createdAt, id: { lt: after.id } }] } : {}),
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: AUDIT_PAGE + 1,
    select: {
      id: true, action: true, adminRole: true, adminId: true, targetType: true, targetId: true, reason: true,
      before: true, after: true, meta: true, requestId: true, createdAt: true,
    },
  });
  const page = rows.slice(0, AUDIT_PAGE);
  const last = page[page.length - 1];
  return {
    items: page.map((r) => ({
      id: r.id,
      action: r.action,
      adminRole: r.adminRole,
      adminId: r.adminId,
      targetType: r.targetType,
      targetId: r.targetId,
      reason: r.reason,
      changes: { before: r.before, after: r.after },
      meta: r.meta,
      requestId: r.requestId,
      createdAt: r.createdAt.toISOString(),
    })),
    nextCursor: rows.length > AUDIT_PAGE && last ? encodeCursor(last.createdAt, last.id) : null,
  };
}
