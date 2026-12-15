// Taka and metric formatters in English or Bangla digits with Bangladesh lakh/crore grouping.
export type FormatLang = "en" | "bn";

const loc = (l: FormatLang) => (l === "bn" ? "bn-BD" : "en-BD");

export const taka = (n: number, l: FormatLang = "en", decimals = 0) =>
  "৳" +
  new Intl.NumberFormat(loc(l), {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(n);

export const pct = (n: number, l: FormatLang = "en", decimals = 2) =>
  new Intl.NumberFormat(loc(l), {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(n) + "%";

export const times = (n: number, l: FormatLang = "en", decimals = 2) =>
  new Intl.NumberFormat(loc(l), {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(n) + "×";

// ---------------------------------------------------------------- admin P0: exact decimals and Dhaka time
const BN_DIGITS = "০১২৩৪৫৬৭৮৯";
const toBnDigits = (s: string) => s.replace(/[0-9]/g, (d) => BN_DIGITS[Number(d)]);

/** Bangladesh grouping on a digit string: last three, then pairs (12,34,567). */
function groupBd(int: string): string {
  if (int.length <= 3) return int;
  const head = int.slice(0, -3);
  const tail = int.slice(-3);
  return head.replace(/\B(?=(\d{2})+$)/g, ",") + "," + tail;
}

/**
 * Format an exact decimal string (Prisma Decimal `.toFixed(2)`) as Taka without ever
 * converting through `Number`. Extra non-zero precision throws instead of rounding.
 */
export function takaDecimal(value: string, lang: FormatLang, decimals = 2): string {
  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(value);
  if (!match) throw new Error("takaDecimal: not an exact decimal string");
  const [, sign, rawInt, rawFrac = ""] = match;
  if (rawFrac.length > decimals && /[1-9]/.test(rawFrac.slice(decimals))) {
    throw new Error("takaDecimal: value has more precision than requested");
  }
  const frac = rawFrac.slice(0, decimals).padEnd(decimals, "0");
  const int = rawInt.replace(/^0+(?=\d)/, "");
  const body = groupBd(int) + (decimals > 0 ? "." + frac : "");
  const out = (sign && /[1-9]/.test(int + frac) ? "-" : "") + "৳" + body;
  return lang === "bn" ? toBnDigits(out) : out;
}

/** One Asia/Dhaka timestamp style for admin surfaces, independent of the browser or server timezone. */
export function formatDhakaDateTime(value: Date | string, lang: FormatLang): string {
  // Strings must carry an explicit offset so the instant never depends on the host timezone.
  if (typeof value === "string" && !/(Z|[+-]\d{2}:\d{2})$/.test(value)) throw new Error("formatDhakaDateTime: string needs a UTC offset");
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) throw new Error("formatDhakaDateTime: invalid date");
  return new Intl.DateTimeFormat(lang === "bn" ? "bn-BD" : "en-GB", {
    timeZone: "Asia/Dhaka",
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(date);
}
