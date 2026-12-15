import Link from "next/link";
import { AdminStatusChip } from "@/components/admin/AdminStatusChip";
import { Bi } from "@/components/admin/Bi";
import { FilterBar } from "@/components/admin/FilterBar";
import { requireAdminPage } from "@/lib/admin/guard";
import { SHOP_STATUSES, shopList } from "@/lib/admin/queries/shops";
import { COMMUNITIES } from "@/lib/shop-onboarding";
import { formatDhakaDateTime } from "@/lib/format";

export const dynamic = "force-dynamic";

export default async function ShopDirectory({ searchParams }: {
  searchParams: Promise<{ status?: string; community?: string; q?: string; cursor?: string }>;
}) {
  const ctx = await requireAdminPage("shop:read", "/admin/shops");
  const sp = await searchParams;
  const page = await shopList({ status: sp.status, community: sp.community, q: sp.q }, ctx, sp.cursor ?? null);
  const qs = new URLSearchParams(Object.entries({ status: sp.status, community: sp.community, q: sp.q }).filter(([, v]) => v) as [string, string][]);
  return (
    <div className="flex flex-col gap-4">
      <h1 className="font-display text-2xl"><Bi en="Shops" bn="দোকান" /></h1>
      <FilterBar
        action="/admin/shops"
        values={{ status: sp.status, community: sp.community, q: sp.q }}
        fields={[
          {
            name: "status", en: "Status", bn: "অবস্থা",
            options: SHOP_STATUSES.map((s) => ({ value: s, en: s, bn: s })),
          },
          {
            name: "community", en: "Community", bn: "সম্প্রদায়",
            options: COMMUNITIES.map((c) => ({ value: c.id, en: c.en, bn: c.bn })),
          },
          { name: "q", en: "Shop or owner name", bn: "দোকান বা মালিকের নাম" },
        ]}
      />
      {page.items.length === 0 ? (
        <p className="text-sm text-kf-mute"><Bi en="No shops match." bn="কোনো দোকান মেলেনি।" /></p>
      ) : (
        <table className="w-full text-left text-sm">
          <caption className="sr-only">Shops</caption>
          <thead className="text-kf-mute">
            <tr>
              <th scope="col" className="py-2 pr-4 font-medium"><Bi en="Shop" bn="দোকান" /></th>
              <th scope="col" className="py-2 pr-4 font-medium"><Bi en="Owner" bn="মালিক" /></th>
              <th scope="col" className="py-2 pr-4 font-medium"><Bi en="Community" bn="সম্প্রদায়" /></th>
              <th scope="col" className="py-2 pr-4 font-medium"><Bi en="Created" bn="তৈরি" /></th>
              <th scope="col" className="py-2 font-medium"><Bi en="Status" bn="অবস্থা" /></th>
            </tr>
          </thead>
          <tbody>
            {page.items.map((s) => (
              <tr key={s.id} className="border-t border-kf-line">
                <td className="py-2 pr-4"><Link href={`/admin/shops/${s.id}`} className="text-kf-accent underline-offset-4 hover:underline">{s.shopName}</Link></td>
                <td className="py-2 pr-4">{s.ownerName}</td>
                <td className="py-2 pr-4">{s.community}</td>
                <td className="py-2 pr-4 tabular-nums">{formatDhakaDateTime(s.createdAt, "en")}</td>
                <td className="py-2"><AdminStatusChip status={s.status} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {page.nextCursor ? (
        <Link href={`/admin/shops?${new URLSearchParams([...qs, ["cursor", page.nextCursor]]).toString()}`} className="text-sm underline-offset-4 hover:underline">
          <Bi en="Next page" bn="পরের পাতা" />
        </Link>
      ) : null}
    </div>
  );
}
