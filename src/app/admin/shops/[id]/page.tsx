import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { AdminStatusChip } from "@/components/admin/AdminStatusChip";
import { Bi } from "@/components/admin/Bi";
import { MaskedField } from "@/components/admin/MaskedField";
import { MoneyCell } from "@/components/admin/MoneyCell";
import { ShopSuspensionActions } from "@/components/admin/ShopSuspensionActions";
import { AdminError, requireAdminPage } from "@/lib/admin/guard";
import { ADMIN_TAB_PERMISSIONS } from "@/lib/admin/rbac";
import { canAdmin } from "@/lib/admin/rbac";
import { SHOP_TABS, shopDetail, type ShopTab } from "@/lib/admin/queries/shops";
import { formatDhakaDateTime } from "@/lib/format";

export const dynamic = "force-dynamic";

const TAB_LABEL: Record<ShopTab, { en: string; bn: string }> = {
  profile: { en: "Profile", bn: "প্রোফাইল" },
  documents: { en: "Documents", bn: "নথি" },
  team: { en: "Team", bn: "দল" },
  wallet: { en: "Wallet", bn: "ওয়ালেট" },
  loans: { en: "Loans", bn: "ঋণ" },
  group: { en: "Group", bn: "গ্রুপ" },
  evidence: { en: "Evidence", bn: "প্রমাণ" },
  notifications: { en: "Notifications", bn: "বিজ্ঞপ্তি" },
  activity: { en: "Activity", bn: "কার্যকলাপ" },
};

export default async function ShopDetailPage({ params, searchParams }: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ tab?: string }>;
}) {
  const { id } = await params;
  const sp = await searchParams;
  const tab = (SHOP_TABS as string[]).includes(sp.tab ?? "") ? (sp.tab as ShopTab) : "profile";
  const ctx = await requireAdminPage("shop:read", `/admin/shops/${id}`);
  let data;
  try {
    data = await shopDetail(id, tab, ctx);
  } catch (e) {
    if (e instanceof AdminError && e.status === 404) notFound();
    if (e instanceof AdminError && e.status === 403) redirect(`/admin/shops?denied=1`);
    throw e;
  }
  // Tabs the role may not see are hidden, not greyed out (design §13). The server enforces the same rule.
  const visible = SHOP_TABS.filter((t) => canAdmin(ctx.role, ADMIN_TAB_PERMISSIONS[t]));
  return (
    <div className="flex flex-col gap-5">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl">{data.header.shopName}</h1>
          <p className="text-sm text-kf-mute">
            <Bi en={`Owner: ${data.header.ownerName} · ${data.header.community}`} bn={`মালিক: ${data.header.ownerName} · ${data.header.community}`} />
          </p>
        </div>
        <div className="flex flex-col items-end gap-2">
          <AdminStatusChip status={data.header.status} />
          {tab === "profile" ? (
            <ShopSuspensionActions
              profileId={data.header.id}
              status={data.header.status}
              canSuspend={canAdmin(ctx.role, "shop:suspend")}
              canReinstate={canAdmin(ctx.role, "shop:reinstate")}
            />
          ) : null}
        </div>
      </header>
      <nav aria-label="Shop sections" className="flex flex-wrap gap-2 border-b border-kf-line pb-2 text-sm">
        {visible.map((t) => (
          <Link
            key={t}
            href={`/admin/shops/${id}?tab=${t}`}
            aria-current={t === tab ? "page" : undefined}
            className={`rounded-kf-chip px-3 py-1 ${t === tab ? "bg-kf-surface2 text-kf-ink" : "text-kf-mute hover:text-kf-ink"}`}
          >
            <Bi en={TAB_LABEL[t].en} bn={TAB_LABEL[t].bn} />
          </Link>
        ))}
      </nav>

      {data.tab === "profile" ? (
        <section aria-label="Profile" className="flex flex-col gap-1 rounded-kf-card border border-kf-line bg-kf-surface p-4">
          <MaskedField profileId={id} field="nid" labelEn="NID" labelBn="NID" masked={data.profile.nidMasked} canReveal={canAdmin(ctx.role, "pii:reveal")} />
          <MaskedField profileId={id} field="mfs" labelEn="Mobile wallet" labelBn="মোবাইল ওয়ালেট" masked={data.profile.mfsMasked} canReveal={canAdmin(ctx.role, "pii:reveal")} />
          <MaskedField profileId={id} field="dob" labelEn="Date of birth" labelBn="জন্মতারিখ" masked={data.profile.dobMasked} canReveal={canAdmin(ctx.role, "pii:reveal")} />
          <p className="pt-2 text-sm"><Bi en={`Address: ${data.profile.shopAddress}`} bn={`ঠিকানা: ${data.profile.shopAddress}`} /></p>
          <p className="text-sm">Trade licence: {data.profile.tradeLicenceNumber}</p>
          <p className="text-sm text-kf-mute">Registered {formatDhakaDateTime(data.profile.createdAt, "en")}</p>
          {data.profile.reviewNote ? <p className="text-sm text-kf-mute">Note: {data.profile.reviewNote}</p> : null}
        </section>
      ) : null}

      {data.tab === "documents" ? (
        <section aria-label="Documents" className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <caption className="sr-only">Document metadata</caption>
            <thead className="text-kf-mute"><tr>
              <th scope="col" className="py-2 pr-4 font-medium">Kind</th><th scope="col" className="py-2 pr-4 font-medium">Status</th>
              <th scope="col" className="py-2 pr-4 font-medium">Type</th><th scope="col" className="py-2 pr-4 font-medium">Size</th>
              <th scope="col" className="py-2 font-medium">SHA-256</th>
            </tr></thead>
            <tbody>{data.documents.map((d) => (
              <tr key={d.id} className="border-t border-kf-line">
                <td className="py-2 pr-4">{d.kind}</td><td className="py-2 pr-4"><AdminStatusChip status={d.status} /></td>
                <td className="py-2 pr-4">{d.mimeType}</td><td className="py-2 pr-4 tabular-nums">{d.sizeBytes} B</td>
                <td className="break-all py-2 font-mono text-xs">{d.sha256}</td>
              </tr>
            ))}</tbody>
          </table>
          <p className="mt-3 text-sm"><Link className="text-kf-accent underline" href={`/admin/kyb/${id}`}><Bi en="Open KYB review" bn="KYB পর্যালোচনা খুলুন" /></Link></p>
        </section>
      ) : null}

      {data.tab === "team" ? (
        <ul className="flex flex-col gap-1 text-sm">{data.team.map((m, i) => (
          <li key={i}>{m.name ?? "—"} · {m.role} · {formatDhakaDateTime(m.createdAt, "en")}</li>
        ))}</ul>
      ) : null}

      {data.tab === "wallet" ? (
        <section aria-label="Wallet" className="flex flex-col gap-3">
          <p className="text-sm text-kf-mute"><Bi en="Test ledger balance" bn="পরীক্ষা লেজারের ব্যালেন্স" /> · card ending {data.wallet.cardLast4 ?? "—"}</p>
          <MoneyCell value={data.wallet.balanceBdt} label="Wallet balance" />
          <ul className="flex flex-col gap-2 text-sm">{data.wallet.entries.map((e) => (
            <li key={e.id} className="flex flex-wrap justify-between gap-2 border-t border-kf-line pt-2">
              <span>{e.kind} · {e.direction} · {e.reference}</span>
              <span className="flex gap-3"><MoneyCell value={e.amountBdt} /><span className="text-kf-mute"><MoneyCell value={e.balanceAfterBdt} /></span></span>
            </li>
          ))}</ul>
        </section>
      ) : null}

      {data.tab === "loans" ? (
        <section aria-label="Loans" className="overflow-x-auto">
          <p className="mb-2 text-xs text-kf-mute"><Bi en="Stored values only. Outstanding and arrears are shown on the borrower's own repayment page." bn="শুধু সংরক্ষিত মান। বকেয়া ও খেলাপি দেখায় ঋণগ্রহীতার নিজস্ব কিস্তি পাতায়।" /></p>
          <table className="w-full text-left text-sm">
            <caption className="sr-only">Loans</caption>
            <thead className="text-kf-mute"><tr>
              <th scope="col" className="py-2 pr-4 font-medium">Principal</th><th scope="col" className="py-2 pr-4 font-medium">Tenor (days)</th>
              <th scope="col" className="py-2 pr-4 font-medium">Status</th><th scope="col" className="py-2 pr-4 font-medium">Disbursed</th>
              <th scope="col" className="py-2 pr-4 font-medium">Grace ends</th><th scope="col" className="py-2 font-medium">Reschedules</th>
            </tr></thead>
            <tbody>{data.loans.map((l) => (
              <tr key={l.id} className="border-t border-kf-line">
                <td className="py-2 pr-4"><MoneyCell value={l.amountBdt} /></td><td className="py-2 pr-4 tabular-nums">{l.tenorDays}</td>
                <td className="py-2 pr-4"><AdminStatusChip status={l.status} /></td>
                <td className="py-2 pr-4 tabular-nums">{l.disbursedAt ? formatDhakaDateTime(l.disbursedAt, "en") : "—"}</td>
                <td className="py-2 pr-4 tabular-nums">{l.graceEndsAt ? formatDhakaDateTime(l.graceEndsAt, "en") : "—"}</td>
                <td className="py-2 tabular-nums">{l.rescheduledCount}</td>
              </tr>
            ))}</tbody>
          </table>
        </section>
      ) : null}

      {data.tab === "group" ? (
        <section aria-label="Group" className="flex flex-col gap-4 text-sm">
          <p><Bi en="Savings balance (test ledger)" bn="সঞ্চয়ের ব্যালেন্স (পরীক্ষা লেজার)" />: <MoneyCell value={data.group.savingsBalanceBdt} /></p>
          <ul className="flex flex-col gap-2">{data.group.memberships.map((m) => (
            <li key={m.groupId} className="border-t border-kf-line pt-2">
              {m.groupName} · {m.role}{m.isChair ? " (chair)" : ""} · {m.status} · {m.groupStatus}
              {m.fundBalanceBdt !== null ? <> · fund <MoneyCell value={m.fundBalanceBdt} /></> : null}
            </li>
          ))}</ul>
          <ul className="flex flex-col gap-2">{data.group.advances.map((a) => (
            <li key={a.id} className="border-t border-kf-line pt-2">
              <Bi en="Fund advance" bn="তহবিল থেকে আগাম" />: <MoneyCell value={a.amountBdt} /> · repaid <MoneyCell value={a.repaidBdt} />
            </li>
          ))}</ul>
        </section>
      ) : null}

      {data.tab === "evidence" ? (
        <section aria-label="Evidence" className="flex flex-col gap-4 text-sm">
          <p className="text-xs text-kf-mute"><Bi en="Metadata only. No file contents are shown here." bn="শুধু মেটাডেটা। ফাইলের বিষয়বস্তু এখানে দেখানো হয় না।" /></p>
          <ul className="flex flex-col gap-1">{data.evidence.invoices.map((i) => (
            <li key={i.id}>Invoice · {i.fileName} · {i.mimeType} · {i.sizeBytes} B · <span className="font-mono text-xs">{i.sha256.slice(0, 16)}…</span></li>
          ))}</ul>
          <ul className="flex flex-col gap-1">{data.evidence.requestDocuments.map((r) => (
            <li key={r.id}>Request document · {r.fileName} · {r.mimeType} · {r.sizeBytes} B · <span className="font-mono text-xs">{r.sha256.slice(0, 16)}…</span></li>
          ))}</ul>
        </section>
      ) : null}

      {data.tab === "notifications" ? (
        <ul className="flex flex-col gap-2 text-sm">{data.notifications.map((n) => (
          <li key={n.id} className="border-t border-kf-line pt-2">
            <span className="font-medium">{n.titleEn}</span> · <span className="font-bn" lang="bn">{n.titleBn}</span>
            <span className="ml-2 text-kf-mute">{formatDhakaDateTime(n.createdAt, "en")}</span>
          </li>
        ))}</ul>
      ) : null}

      {data.tab === "activity" ? (
        <ul className="flex flex-col gap-2 text-sm">{data.activity.map((a) => (
          <li key={a.id} className="border-t border-kf-line pt-2">
            {a.action} · {a.adminRole ?? "system"} · {formatDhakaDateTime(a.createdAt, "en")}{a.reason ? ` · ${a.reason}` : ""}
          </li>
        ))}</ul>
      ) : null}
    </div>
  );
}
