// Parses a shop owner's MFS statement CSV (bKash / Nagad / Rocket export, or their own ledger).
// Pure: no DB, no network. Counterparties are hashed here, so raw phone numbers never leave the BFF.
import { createHash } from "node:crypto";

export const STATEMENT_MIN_DAYS = 30;
export const STATEMENT_MAX_DAYS = 180;
export const STATEMENT_MAX_ROWS = 20000;
export const STATEMENT_MAX_BYTES = 2 * 1024 * 1024;
export const STATEMENT_HEADER = "date,direction,amount,counterparty";

export interface StatementTransfer {
  date: string; // YYYY-MM-DD
  direction: "IN" | "OUT";
  amount_bdt: number;
  counterparty_ref: string;
}

export interface ParsedStatement {
  transfers: StatementTransfer[];
  firstDate: string;
  lastDate: string;
  days: number;
}

export type StatementError =
  | "statement_empty"
  | "statement_too_large"
  | "statement_header_missing"
  | "statement_too_many_rows"
  | "statement_too_short"
  | "statement_too_long"
  | "statement_future_date"
  | { line: number; error: "bad_date" | "bad_direction" | "bad_amount" | "bad_counterparty" };

const BANGLA_DIGITS: Record<string, string> = { "০": "0", "১": "1", "২": "2", "৩": "3", "৪": "4", "৫": "5", "৬": "6", "৭": "7", "৮": "8", "৯": "9" };
const toAscii = (s: string) => s.replace(/[০-৯]/g, (d) => BANGLA_DIGITS[d]);

const IN_WORDS = new Set(["in", "credit", "cr", "received", "cash in", "receive"]);
const OUT_WORDS = new Set(["out", "debit", "dr", "sent", "cash out", "payment", "send"]);

/** Split one CSV line, honouring double-quoted fields ("1,200"). */
function splitCsv(line: string): string[] {
  const out: string[] = [];
  let cur = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (quoted && line[i + 1] === '"') { cur += '"'; i++; } else quoted = !quoted;
    } else if (ch === "," && !quoted) { out.push(cur); cur = ""; } else cur += ch;
  }
  out.push(cur);
  return out.map((c) => c.trim());
}

function parseDate(raw: string): string | null {
  const s = toAscii(raw).trim().slice(0, 10);
  let y: number, m: number, d: number;
  let match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (match) [y, m, d] = [Number(match[1]), Number(match[2]), Number(match[3])];
  else if ((match = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(s))) [d, m, y] = [Number(match[1]), Number(match[2]), Number(match[3])];
  else return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return dt.toISOString().slice(0, 10);
}

const dayNumber = (iso: string) => Date.parse(`${iso}T00:00:00Z`) / 86_400_000;

/** A per-shop, salted reference: the same customer maps to the same ref inside one shop only. */
export const counterpartyRef = (salt: string, counterparty: string) =>
  "cp-" + createHash("sha256").update(`${salt}|${counterparty.trim().toLowerCase()}`).digest("hex").slice(0, 24);

export const shopRef = (organizationId: string) =>
  "shop-" + createHash("sha256").update(`kendrafi/shop|${organizationId}`).digest("hex").slice(0, 32);

export function parseStatementCsv(text: string, salt: string, today = new Date()): ParsedStatement | { error: StatementError } {
  if (!text.trim()) return { error: "statement_empty" };
  if (Buffer.byteLength(text, "utf8") > STATEMENT_MAX_BYTES) return { error: "statement_too_large" };
  const lines = text.replace(/^﻿/, "").split(/\r?\n/);
  const header = splitCsv(lines[0]).map((h) => h.toLowerCase());
  const col = (names: string[]) => header.findIndex((h) => names.includes(h));
  const iDate = col(["date"]);
  const iDir = col(["direction", "type"]);
  const iAmt = col(["amount", "amount_bdt"]);
  const iCp = col(["counterparty", "from/to", "account", "party"]);
  if ([iDate, iDir, iAmt, iCp].some((i) => i < 0)) return { error: "statement_header_missing" };

  const transfers: StatementTransfer[] = [];
  for (let n = 1; n < lines.length; n++) {
    if (!lines[n].trim()) continue;
    if (transfers.length >= STATEMENT_MAX_ROWS) return { error: "statement_too_many_rows" };
    const cells = splitCsv(lines[n]);
    const line = n + 1;
    const date = parseDate(cells[iDate] ?? "");
    if (!date) return { error: { line, error: "bad_date" } };
    const dirWord = (cells[iDir] ?? "").toLowerCase();
    const direction = IN_WORDS.has(dirWord) ? "IN" : OUT_WORDS.has(dirWord) ? "OUT" : null;
    if (!direction) return { error: { line, error: "bad_direction" } };
    const amount = Number(toAscii(cells[iAmt] ?? "").replace(/[,৳\s]|tk|bdt/gi, ""));
    if (!Number.isFinite(amount) || amount <= 0 || amount > 10_000_000) return { error: { line, error: "bad_amount" } };
    const cp = (cells[iCp] ?? "").trim();
    if (cp.length < 2 || cp.length > 120) return { error: { line, error: "bad_counterparty" } };
    transfers.push({ date, direction, amount_bdt: Math.round(amount * 100) / 100, counterparty_ref: counterpartyRef(salt, cp) });
  }
  if (transfers.length === 0) return { error: "statement_empty" };

  const dates = transfers.map((t) => t.date).sort();
  const firstDate = dates[0];
  const lastDate = dates[dates.length - 1];
  if (dayNumber(lastDate) > dayNumber(today.toISOString().slice(0, 10))) return { error: "statement_future_date" };
  const days = dayNumber(lastDate) - dayNumber(firstDate) + 1;
  if (days < STATEMENT_MIN_DAYS) return { error: "statement_too_short" };
  if (days > STATEMENT_MAX_DAYS) return { error: "statement_too_long" };
  transfers.sort((a, b) => a.date.localeCompare(b.date));
  return { transfers, firstDate, lastDate, days };
}
