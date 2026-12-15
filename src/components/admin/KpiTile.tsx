import { Bi } from "@/components/admin/Bi";

export function KpiTile({ en, bn, value, hint }: { en: string; bn: string; value: string | number; hint?: string }) {
  return (
    <div className="rounded-kf-card border border-kf-line bg-kf-surface p-4">
      <Bi en={en} bn={bn} className="text-sm text-kf-mute" />
      <p className="mt-2 font-display text-2xl tabular-nums text-kf-ink">{value}</p>
      {hint ? <p className="mt-1 text-xs text-kf-mute">{hint}</p> : null}
    </div>
  );
}
