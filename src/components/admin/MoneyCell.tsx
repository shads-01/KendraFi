import { takaDecimal } from "@/lib/format";

/** Exact two-decimal taka from a stored string. Shows Bangladesh grouping in both languages. */
export function MoneyCell({ value, label }: { value: string | null; label?: string }) {
  if (value === null) return <span className="text-kf-mute">—</span>;
  return (
    <span className="tabular-nums" aria-label={label}>
      <span lang="en">৳ {takaDecimal(value, "en")}</span>
      <span className="ml-1 font-bn text-[0.85em] text-kf-mute" lang="bn">({takaDecimal(value, "bn")})</span>
    </span>
  );
}
