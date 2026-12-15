import "server-only";
import { prisma } from "@/lib/prisma";
import { callPythonBackend, PythonBackendError } from "@/lib/zerotrust";
import { AdminError, type AdminContext } from "@/lib/admin/guard";
import { canAdmin } from "@/lib/admin/rbac";

// Overview read model (design §11). Stored values and SQL aggregates only. The engine is never asked for
// outstanding, arrears, rates or splits. Money is exact two-decimal text and labelled as the test ledger.

const money = (v: { toFixed(d: number): string } | null | undefined) => (v == null ? "0.00" : v.toFixed(2));

export type DashboardSummary = {
  ledger: "TEST_LEDGER";
  kyb?: { pendingReview: number; backlog: number; oldestPendingSince: string | null; pendingDocuments: number };
  shops?: { byStatus: Record<string, number> };
  loans?: { byStatus: Record<string, number>; disbursedPrincipalBdt: string; pendingReschedules: number };
  groupFund?: { totalFundBalanceBdt: string; openAdvances: number; openAdvanceBalanceBdt: string };
};

export async function dashboardSummary(admin: AdminContext): Promise<DashboardSummary> {
  if (!canAdmin(admin.role, "dashboard:read")) throw new AdminError(403, "forbidden");
  const out: DashboardSummary = { ledger: "TEST_LEDGER" };
  const orgId = admin.auth.organization.id;

  if (canAdmin(admin.role, "kyb:read")) {
    const [pending, oldest, pendingDocs, backlog] = await Promise.all([
      prisma.shopProfile.count({ where: { status: "PENDING_REVIEW", organizationId: { not: orgId } } }),
      prisma.shopProfile.findFirst({
        where: { status: "PENDING_REVIEW", organizationId: { not: orgId } }, orderBy: { createdAt: "asc" }, select: { createdAt: true },
      }),
      prisma.kybDocument.count({ where: { status: "PENDING_REVIEW", profile: { status: { in: ["PENDING_REVIEW", "APPROVED", "SUSPENDED"] }, organizationId: { not: orgId } } } }),
      // Legacy backlog predicate (design §9): APPROVED with fewer than three VERIFIED documents, or no SHOP_APPROVE row.
      prisma.$queryRaw<{ n: bigint }[]>`
        SELECT count(*)::bigint AS n FROM shop_profiles p
         WHERE p.organization_id <> ${orgId}::uuid AND p.status = 'APPROVED'
           AND ((SELECT count(*) FROM kyb_documents d WHERE d.profile_id = p.id AND d.status = 'VERIFIED') < 3
             OR NOT EXISTS (SELECT 1 FROM admin_audit_log a WHERE a.action = 'SHOP_APPROVE' AND a.target_type = 'shop_profile' AND a.target_id = p.id::text))`,
    ]);
    out.kyb = {
      pendingReview: pending,
      backlog: Number(backlog[0]?.n ?? 0),
      oldestPendingSince: oldest?.createdAt.toISOString() ?? null,
      pendingDocuments: pendingDocs,
    };
  }

  if (canAdmin(admin.role, "shop:read")) {
    const groups = await prisma.shopProfile.groupBy({
      by: ["status"], where: { organizationId: { not: orgId } }, _count: { _all: true },
    });
    out.shops = { byStatus: Object.fromEntries(groups.map((g) => [g.status, g._count._all])) };
  }

  if (canAdmin(admin.role, "loan:read")) {
    const [groups, principal, reschedules] = await Promise.all([
      prisma.loanRequest.groupBy({ by: ["status"], _count: { _all: true } }),
      prisma.loanRequest.aggregate({ where: { status: "DISBURSED" }, _sum: { amountBdt: true } }),
      prisma.loanReschedule.count({ where: { status: "PENDING" } }),
    ]);
    out.loans = {
      byStatus: Object.fromEntries(groups.map((g) => [g.status, g._count._all])),
      disbursedPrincipalBdt: money(principal._sum.amountBdt),
      pendingReschedules: reschedules,
    };
  }

  if (canAdmin(admin.role, "ledger:read")) {
    const [fund, advances] = await Promise.all([
      prisma.groupFund.aggregate({ _sum: { balanceBdt: true } }),
      // Plain SQL comparison and aggregate; no arithmetic in TypeScript.
      prisma.$queryRaw<{ n: bigint; open_balance: string }[]>`
        SELECT count(*)::bigint AS n, COALESCE(SUM(amount_bdt - repaid_bdt), 0)::numeric(14,2)::text AS open_balance
          FROM group_fund_advances WHERE repaid_bdt < amount_bdt`,
    ]);
    out.groupFund = {
      totalFundBalanceBdt: money(fund._sum.balanceBdt),
      openAdvances: Number(advances[0]?.n ?? 0),
      openAdvanceBalanceBdt: advances[0]?.open_balance ?? "0.00",
    };
  }
  return out;
}

export type HealthResult = { ok: boolean; ms: number | null; error: "hmac_mismatch" | "unreachable" | "engine_error" | null };

/** Signed call to the risk engine with a 5 s bound. Status codes map to the three failure kinds. */
export async function engineHealth(): Promise<HealthResult> {
  const started = Date.now();
  try {
    await callPythonBackend("/api/kendra/suppliers", {}, { signal: AbortSignal.timeout(5000) });
    return { ok: true, ms: Date.now() - started, error: null };
  } catch (e) {
    if (e instanceof PythonBackendError) {
      const error = e.status === 401 || e.status === 403 ? "hmac_mismatch" : "engine_error";
      return { ok: false, ms: null, error };
    }
    return { ok: false, ms: null, error: "unreachable" };
  }
}

/** Database reachability with a bounded `SELECT 1`. */
export async function databaseHealth(): Promise<{ ok: boolean; ms: number | null }> {
  const started = Date.now();
  try {
    await prisma.$queryRaw`SELECT 1`;
    return { ok: true, ms: Date.now() - started };
  } catch {
    return { ok: false, ms: null };
  }
}
