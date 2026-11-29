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
