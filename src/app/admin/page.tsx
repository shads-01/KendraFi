import { Bi } from "@/components/admin/Bi";
import { HealthCard } from "@/components/admin/HealthCard";
import { KpiTile } from "@/components/admin/KpiTile";
import { requireAdminPage } from "@/lib/admin/guard";
import { canAdmin } from "@/lib/admin/rbac";
import { databaseHealth, dashboardSummary, engineHealth } from "@/lib/admin/queries/dashboard";
import { formatDhakaDateTime } from "@/lib/format";

export const dynamic = "force-dynamic";

export default async function AdminOverview({ searchParams }: { searchParams: Promise<{ denied?: string }> }) {
  const ctx = await requireAdminPage("dashboard:read", "/admin");
  const { denied } = await searchParams;
  const summary = await dashboardSummary(ctx);
  const health = canAdmin(ctx.role, "system:read")
    ? { engine: await engineHealth(), database: await databaseHealth() }
    : null;
  return (
    <div className="flex flex-col gap-6">
      {denied ? (
        <p role="alert" className="rounded-kf-card border border-kf-act p-3 text-sm text-kf-act">
          <Bi en="That page is not available to your role." bn="এই পাতাটি আপনার ভূমিকায় উপলব্ধ নয়।" />
        </p>
      ) : null}
      <h1 className="font-display text-2xl">
        <Bi en="Overview" bn="সারসংক্ষেপ" />
      </h1>
      <section aria-label="Counts" className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {summary.kyb ? (
          <>
            <KpiTile en="Pending KYB review" bn="KYB পর্যালোচনা বাকি" value={summary.kyb.pendingReview}
              hint={summary.kyb.oldestPendingSince ? `Oldest: ${formatDhakaDateTime(summary.kyb.oldestPendingSince, "en")}` : undefined} />
            <KpiTile en="Legacy backlog" bn="পুরোনো বকেয়া" value={summary.kyb.backlog} />
          </>
        ) : null}
        {summary.shops ? (
          <KpiTile en="Approved shops" bn="অনুমোদিত দোকান" value={summary.shops.byStatus.APPROVED ?? 0} />
        ) : null}
        {summary.loans ? (
          <KpiTile en="Disbursed principal (test ledger)" bn="বিতরিত মূলধন (পরীক্ষা লেজার)" value={`৳ ${summary.loans.disbursedPrincipalBdt}`}
            hint="Stored principal of DISBURSED loans" />
        ) : null}
        {summary.groupFund ? (
          <KpiTile en="Group fund balance (test ledger)" bn="দলের তহবিল (পরীক্ষা লেজার)" value={`৳ ${summary.groupFund.totalFundBalanceBdt}`}
            hint={`${summary.groupFund.openAdvances} open advances`} />
        ) : null}
      </section>
      {health ? (
        <section aria-label="System health" className="grid gap-4 sm:grid-cols-3">
          <HealthCard en="Risk engine" bn="ঝুঁকি ইঞ্জিন" health={health.engine} />
          <HealthCard en="Database" bn="ডাটাবেস" health={{ ok: health.database.ok, ms: health.database.ms }} />
          <HealthCard en="Scheduled jobs" bn="নির্ধারিত কাজ" health={{ ok: false, ms: null, notInstrumented: true }} />
        </section>
      ) : null}
    </div>
  );
}
