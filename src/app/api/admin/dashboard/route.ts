import { withAdminRoute } from "@/lib/admin/http";
import { databaseHealth, dashboardSummary, engineHealth } from "@/lib/admin/queries/dashboard";
import { canAdmin } from "@/lib/admin/rbac";

// GET /api/admin/dashboard — stored counts and aggregates scoped by permission, plus health when system:read.
// Cron is labelled "not instrumented" in P0 (design §11): no job-run table exists yet.
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  return withAdminRoute(req, "dashboard:read", async (admin) => {
    const summary = await dashboardSummary(admin);
    if (!canAdmin(admin.role, "system:read")) return { summary };
    const [engine, database] = await Promise.all([engineHealth(), databaseHealth()]);
    return { summary, health: { engine, database, cron: { status: "NOT_INSTRUMENTED" } } };
  });
}
