import { withAdminRoute } from "@/lib/admin/http";
import { kybQueue, type KybQueueView } from "@/lib/admin/queries/shops";
import { shopList } from "@/lib/admin/queries/shops";
import { AdminError } from "@/lib/admin/guard";

// GET /api/admin/shops
//   ?view=pending|backlog[&cursor=…]  KYB review queue (kyb:read)
//   otherwise                         shop directory: ?status= ?community= ?q= ?cursor= (shop:read)
export const dynamic = "force-dynamic";

const VIEWS: readonly KybQueueView[] = ["pending", "backlog"];

export async function GET(req: Request) {
  const url = new URL(req.url);
  const view = url.searchParams.get("view");
  const cursor = url.searchParams.get("cursor");
  if (view !== null) {
    return withAdminRoute(req, "kyb:read", async (admin) => {
      if (!(VIEWS as readonly string[]).includes(view)) throw new AdminError(400, "invalid_input");
      return kybQueue({ view: view as KybQueueView, orgId: admin.auth.organization.id }, cursor);
    });
  }
  return withAdminRoute(req, "shop:read", async (admin) =>
    shopList(
      { status: url.searchParams.get("status"), community: url.searchParams.get("community"), q: url.searchParams.get("q") },
      admin,
      cursor,
    ),
  );
}
