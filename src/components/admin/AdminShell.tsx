import Link from "next/link";
import { Bi } from "@/components/admin/Bi";

// Five approved P0 pages only (design §5). Links are shown by the server-side permission check the layout passes in.
export function AdminShell({ links, children }: { links: { href: string; en: string; bn: string }[]; children: React.ReactNode }) {
  return (
    <div className="min-h-screen bg-kf-bg text-kf-ink">
      <header className="border-b border-kf-line bg-kf-surface">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-4 py-3">
          <p className="font-display text-base font-semibold">
            <Bi en="KendraFi operations" bn="কেন্দ্রা অপারেশন" />
          </p>
          <nav aria-label="Admin" className="flex flex-wrap gap-4 text-sm">
            {links.map((l) => (
              <Link key={l.href} href={l.href} className="text-kf-ink underline-offset-4 hover:underline">
                <Bi en={l.en} bn={l.bn} />
              </Link>
            ))}
          </nav>
        </div>
        <p className="bg-kf-warn/10 px-4 py-1 text-center text-xs text-kf-warn">
          <Bi en="Test ledger · no real money moves" bn="পরীক্ষামূলক লেজার · কোনো প্রকৃত টাকা লেনদেন হয় না" />
        </p>
      </header>
      <main id="main" className="mx-auto max-w-6xl px-4 py-6">{children}</main>
    </div>
  );
}
