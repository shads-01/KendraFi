import Link from "next/link";
import { AdminStatusChip } from "@/components/admin/AdminStatusChip";
import { Bi } from "@/components/admin/Bi";
import { requireAdminPage } from "@/lib/admin/guard";
import { kybQueue } from "@/lib/admin/queries/shops";
import { formatDhakaDateTime } from "@/lib/format";

export const dynamic = "force-dynamic";

export default async function KybQueuePage({ searchParams }: { searchParams: Promise<{ view?: string; cursor?: string }> }) {
  const ctx = await requireAdminPage("kyb:read", "/admin/kyb");
  const sp = await searchParams;
  const view = sp.view === "backlog" ? "backlog" : "pending";
  const page = await kybQueue({ view, orgId: ctx.auth.organization.id }, sp.cursor ?? null);
  return (
    <div className="flex flex-col gap-4">
      <h1 className="font-display text-2xl"><Bi en="KYB review" bn="KYB পর্যালোচনা" /></h1>
      <nav aria-label="Queue" className="flex gap-3 text-sm">
        <Link href="/admin/kyb?view=pending" aria-current={view === "pending" ? "page" : undefined} className="underline-offset-4 hover:underline"><Bi en="Pending review" bn="পর্যালোচনা বাকি" /></Link>
        <Link href="/admin/kyb?view=backlog" aria-current={view === "backlog" ? "page" : undefined} className="underline-offset-4 hover:underline"><Bi en="Legacy backlog" bn="পুরোনো বকেয়া" /></Link>
      </nav>
      {page.items.length === 0 ? (
        <p className="text-sm text-kf-mute"><Bi en="Nothing waiting here." bn="এখানে কিছু অপেক্ষমাণ নেই।" /></p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <caption className="sr-only">KYB queue</caption>
            <thead className="text-kf-mute">
              <tr>
                <th scope="col" className="py-2 pr-4 font-medium"><Bi en="Shop" bn="দোকান" /></th>
                <th scope="col" className="py-2 pr-4 font-medium"><Bi en="Owner" bn="মালিক" /></th>
                <th scope="col" className="py-2 pr-4 font-medium"><Bi en="Documents" bn="নথি" /></th>
                <th scope="col" className="py-2 pr-4 font-medium"><Bi en="Waiting since" bn="কবে থেকে" /></th>
                <th scope="col" className="py-2 font-medium"><Bi en="Status" bn="অবস্থা" /></th>
              </tr>
            </thead>
            <tbody>
              {page.items.map((s) => (
                <tr key={s.id} className="border-t border-kf-line">
                  <td className="py-2 pr-4">
                    <Link href={`/admin/kyb/${s.id}`} className="text-kf-accent underline-offset-4 hover:underline">{s.shopName}</Link>
                    {s.reuploaded ? <span className="ml-2 text-xs text-kf-warn"><Bi en="Re-uploaded" bn="আবার আপলোড" /></span> : null}
                  </td>
                  <td className="py-2 pr-4">{s.ownerName}</td>
                  <td className="py-2 pr-4 text-kf-mute">
                    {s.documents.length ? s.documents.map((d) => `${d.kind}: ${d.status}`).join(" · ") : "—"}
                    {s.missingKinds.length ? ` · missing ${s.missingKinds.length}` : ""}
                  </td>
                  <td className="py-2 pr-4 tabular-nums">{formatDhakaDateTime(s.waitingSince, "en")}</td>
                  <td className="py-2"><AdminStatusChip status={s.status} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {page.nextCursor ? (
        <Link href={`/admin/kyb?view=${view}&cursor=${encodeURIComponent(page.nextCursor)}`} className="text-sm underline-offset-4 hover:underline">
          <Bi en="Next page" bn="পরের পাতা" />
        </Link>
      ) : null}
    </div>
  );
}
