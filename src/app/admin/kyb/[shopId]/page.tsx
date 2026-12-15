import { notFound, redirect } from "next/navigation";
import { Bi } from "@/components/admin/Bi";
import { KybWorkspaceClient } from "@/components/admin/KybWorkspaceClient";
import { AdminError, requireAdminPage } from "@/lib/admin/guard";
import { kybWorkspace } from "@/lib/admin/queries/shops";

export const dynamic = "force-dynamic";

export default async function KybWorkspacePage({ params }: { params: Promise<{ shopId: string }> }) {
  const { shopId } = await params;
  const ctx = await requireAdminPage("kyb:read", `/admin/kyb/${shopId}`);
  let data;
  try {
    data = await kybWorkspace(shopId, ctx);
  } catch (e) {
    if (e instanceof AdminError && e.status === 404) notFound();
    if (e instanceof AdminError && e.status === 403) redirect("/admin/kyb?denied=1");
    throw e;
  }
  return (
    <div className="flex flex-col gap-4">
      <h1 className="font-display text-2xl">
        {data.profile.shopName}
      </h1>
      <p className="text-sm text-kf-mute">
        <Bi en={`Owner: ${data.profile.ownerName} · ${data.profile.community}`} bn={`মালিক: ${data.profile.ownerName} · ${data.profile.community}`} />
      </p>
      <KybWorkspaceClient data={data} />
    </div>
  );
}
