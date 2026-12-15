import { withAdminRoute } from "@/lib/admin/http";
import { auditList } from "@/lib/admin/queries/audit";

// GET /api/admin/audit?action=&targetType=&targetId=&adminId=&from=&to=&cursor=
// Gate: audit:read_own (every audit-capable role). The query narrows to the caller's rows unless audit:read.
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const url = new URL(req.url);
  const p = url.searchParams;
  return withAdminRoute(req, "audit:read_own", async (admin) =>
    auditList(
      { action: p.get("action"), targetType: p.get("targetType"), targetId: p.get("targetId"), adminId: p.get("adminId"), from: p.get("from"), to: p.get("to") },
      admin,
      p.get("cursor"),
    ),
  );
}
