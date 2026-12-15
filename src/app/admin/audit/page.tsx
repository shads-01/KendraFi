import Link from "next/link";
import { Bi } from "@/components/admin/Bi";
import { FilterBar } from "@/components/admin/FilterBar";
import { requireAdminPage } from "@/lib/admin/guard";
import { auditList } from "@/lib/admin/queries/audit";
import { AUDIT_ACTIONS } from "@/lib/admin/audit";
import { canAdmin } from "@/lib/admin/rbac";
import { formatDhakaDateTime } from "@/lib/format";

export const dynamic = "force-dynamic";

export default async function AuditPage({ searchParams }: {
  searchParams: Promise<{ action?: string; targetType?: string; targetId?: string; adminId?: string; from?: string; to?: string; cursor?: string }>;
}) {
  const ctx = await requireAdminPage("audit:read_own", "/admin/audit");
  const sp = await searchParams;
  const page = await auditList(sp, ctx, sp.cursor ?? null);
  const fullScope = canAdmin(ctx.role, "audit:read");
  const qs = new URLSearchParams(Object.entries(sp).filter(([k, v]) => v && k !== "cursor") as [string, string][]);
  return (
    <div className="flex flex-col gap-4">
      <h1 className="font-display text-2xl"><Bi en="Audit log" bn="অডিট লগ" /></h1>
      <p className="text-sm text-kf-mute">
        <Bi
          en={fullScope ? "Every admin action, newest first." : "Your own admin actions, newest first."}
          bn={fullScope ? "সব অ্যাডমিন কার্যক্রম, নতুন আগে।" : "আপনার নিজের অ্যাডমিন কার্যক্রম, নতুন আগে।"}
        />
      </p>
      <FilterBar
        action="/admin/audit"
        values={{ action: sp.action, targetType: sp.targetType, targetId: sp.targetId, from: sp.from, to: sp.to }}
        fields={[
          { name: "action", en: "Action", bn: "কার্যক্রম", options: AUDIT_ACTIONS.map((a) => ({ value: a, en: a, bn: a })) },
          { name: "targetId", en: "Target id", bn: "লক্ষ্য আইডি" },
          { name: "from", en: "From (ISO date)", bn: "থেকে (তারিখ)" },
          { name: "to", en: "To (ISO date)", bn: "পর্যন্ত (তারিখ)" },
        ]}
      />
      {page.items.length === 0 ? (
        <p className="text-sm text-kf-mute"><Bi en="No entries match." bn="কোনো এন্ট্রি মেলেনি।" /></p>
      ) : (
        <ol className="flex flex-col gap-3 text-sm">
          {page.items.map((r) => (
            <li key={r.id} className="rounded-kf-card border border-kf-line bg-kf-surface p-3">
              <p className="flex flex-wrap gap-x-3 gap-y-1">
                <span className="font-medium">{r.action}</span>
                <span className="text-kf-mute">{r.adminRole ?? "system"}</span>
                <span className="tabular-nums text-kf-mute">{formatDhakaDateTime(r.createdAt, "en")}</span>
              </p>
              {r.targetType ? <p className="text-xs text-kf-mute">{r.targetType} · {r.targetId}</p> : null}
              {r.reason ? <p className="mt-1">{r.reason}</p> : null}
              {r.changes.before || r.changes.after ? (
                <p className="mt-1 font-mono text-xs text-kf-mute">
                  {JSON.stringify(r.changes.before)} → {JSON.stringify(r.changes.after)}
                </p>
              ) : null}
              <p className="mt-1 font-mono text-[11px] text-kf-mute">request {r.requestId ?? "—"}</p>
            </li>
          ))}
        </ol>
      )}
      {page.nextCursor ? (
        <Link href={`/admin/audit?${new URLSearchParams([...qs, ["cursor", page.nextCursor]]).toString()}`} className="text-sm underline-offset-4 hover:underline">
          <Bi en="Next page" bn="পরের পাতা" />
        </Link>
      ) : null}
    </div>
  );
}
