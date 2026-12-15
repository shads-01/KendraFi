import { Bi } from "@/components/admin/Bi";

/** Plain GET form: filters live in the URL, so every filtered view is shareable and needs no client state. */
export function FilterBar({ action, fields, values }: {
  action: string;
  fields: { name: string; en: string; bn: string; options?: { value: string; en: string; bn: string }[] }[];
  values: Record<string, string | undefined>;
}) {
  return (
    <form action={action} method="get" className="flex flex-wrap items-end gap-3" role="search">
      {fields.map((f) => (
        <label key={f.name} className="flex flex-col gap-1 text-sm">
          <Bi en={f.en} bn={f.bn} className="text-kf-mute" />
          {f.options ? (
            <select name={f.name} defaultValue={values[f.name] ?? ""} className="rounded-kf-stamp border border-kf-line bg-kf-input px-2 py-1 text-kf-ink">
              <option value="">—</option>
              {f.options.map((o) => (
                <option key={o.value} value={o.value}>{o.en} / {o.bn}</option>
              ))}
            </select>
          ) : (
            <input name={f.name} defaultValue={values[f.name] ?? ""} className="rounded-kf-stamp border border-kf-line bg-kf-input px-2 py-1 text-kf-ink" />
          )}
        </label>
      ))}
      <button type="submit" className="rounded-kf-stamp bg-kf-act px-3 py-1.5 text-sm font-medium text-kf-on-accent">
        <Bi en="Apply" bn="প্রয়োগ" />
      </button>
    </form>
  );
}
