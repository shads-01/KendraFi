"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Icon } from "@/components/Icons";
import { loadErrorText, STATUS_LABEL, type LoanRequestView } from "@/components/PeerBiddingRoom";
import { CopyHash, download, taka } from "@/components/PeerSettlement";
import type { UiLang } from "@/data/kendraData";

// ---------------------------------------------------------------- neighbour loans (GET /api/loan-requests/ledger)

type Entry = {
  id: string;
  at: string;
  kind: "PAYOUT" | "REPAYMENT" | "DEFAULT";
  loanRequestId: string;
  role: "BORROWER" | "GUARANTOR";
  borrowerName: string;
  supplierName: string | null;
  amountBdt: number;
  principalBdt: number | null;
  feesBdt: number[] | null;
  myPartBdt: number | null;
  outstandingBdt: number | null;
  receiptHash: string | null;
};
type Loan = {
  id: string;
  role: "BORROWER" | "GUARANTOR";
  status: LoanRequestView["status"];
  borrowerName: string;
  supplierName: string | null;
  amountBdt: number;
  tenorDays: number;
  clearedRateBps: number | null;
  myShareBps: number | null;
  myFeeBdt: number | null;
  paidBdt: number;
  outstandingBdt: number | null;
  payments: number;
  disbursedAt: string | null;
  closedAt: string | null;
  createdAt: string;
};
type Ledger = {
  mode: string;
  entries: Entry[];
  loans: Loan[];
  totals: { borrowedBdt: number; payouts: number; repaidBdt: number; repayments: number; backed: number } | null;
  hasShop: boolean;
};

const KIND: Record<Entry["kind"], { en: string; bn: string; icon: "truck" | "taka" | "alert" }> = {
  PAYOUT: { en: "Payout to supplier", bn: "পাইকারকে পরিশোধ", icon: "truck" },
  REPAYMENT: { en: "Repayment", bn: "কিস্তি পরিশোধ", icon: "taka" },
  DEFAULT: { en: "Default after grace", bn: "গ্রেসের পর খেলাপি", icon: "alert" },
};
const pct = (bps: number | null) => (bps === null ? "—" : `${(bps / 100).toFixed(2)}%`);
const date = (iso: string, bn: boolean) =>
  new Date(iso).toLocaleString(bn ? "bn-BD" : "en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });

/** History: every test-ledger movement on the shop's neighbour loans, plus the AI-demo runs from this browser. */
export function HistoryScreen({ lang, onOpenLoan }: { lang: UiLang; onOpenLoan?: (loanRequestId: string, page: "safety" | "repayment") => void }) {
  const bn = lang === "bn";
  const t = (en: string, bnText: string) => (bn ? bnText : en);
  const [ledger, setLedger] = useState<Ledger | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [side, setSide] = useState<"ALL" | "BORROWER" | "GUARANTOR">("ALL");
  const [kind, setKind] = useState<"ALL" | Entry["kind"]>("ALL");

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/loan-requests/ledger", { cache: "no-store" });
      const body = await res.json().catch(() => null);
      if (!res.ok) return setError(String(body?.error ?? res.status));
      setError(null);
      setLedger(body as Ledger);
    } catch {
      setError("network");
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const loans = useMemo(() => (ledger?.loans ?? []).filter((l) => side === "ALL" || l.role === side), [ledger, side]);
  const entries = useMemo(
    () => (ledger?.entries ?? []).filter((e) => (side === "ALL" || e.role === side) && (kind === "ALL" || e.kind === kind)),
    [ledger, side, kind],
  );

  const exportCsv = () => {
    const head = ["date", "kind", "role", "borrower", "supplier", "amount_bdt", "principal_bdt", "fees_bdt", "my_part_bdt", "outstanding_after_bdt", "receipt_hash", "loan_request_id"];
    const cell = (v: unknown) => (v === null || v === undefined ? "" : /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
    const lines = entries.map((e) =>
      [e.at, e.kind, e.role, e.borrowerName, e.supplierName, e.amountBdt.toFixed(2), e.principalBdt?.toFixed(2), e.feesBdt?.map((f) => f.toFixed(2)).join(" / "),
        e.myPartBdt?.toFixed(2), e.outstandingBdt?.toFixed(2), e.receiptHash, e.loanRequestId].map(cell).join(","),
    );
    download(`kendrafi-history-${new Date().toISOString().slice(0, 10)}.csv`, [`# mode,${ledger?.mode ?? "SANDBOX_LEDGER"}`, head.join(","), ...lines].join("\n"), "text/csv");
  };
  const openPage = (l: Pick<Loan, "status">) => (l.status === "AGREED" ? "safety" : "repayment");

  return (
    <main className="kf-page" aria-label="History">
      <section className="kf-command-grid kf-command-grid--single">
        <article className="kf-stage-card" data-testid="ledger-history">
          <header className="kf-stage-head">
            <div className="kf-stage-title-wrap">
              <span className="kf-stage-num kf-tabular">{t("History · Neighbour loans", "ইতিহাস · প্রতিবেশী ঋণ")}</span>
              <h2 className="kf-stage-title">{t("Every payout and repayment", "প্রতিটি পরিশোধ ও কিস্তি")}</h2>
            </div>
            <div className="kf-shoploan-actions">
              {entries.length > 0 && (
                <button type="button" className="kf-btn kf-btn--secondary kf-btn--sm" onClick={exportCsv} data-testid="history-csv">
                  <Icon name="fileText" size={15} />
                  <span>CSV</span>
                </button>
              )}
              <button type="button" className="kf-btn kf-btn--secondary kf-btn--sm" onClick={() => void load()} aria-label={t("Refresh", "রিফ্রেশ")}>
                <Icon name="refresh" size={15} />
              </button>
            </div>
          </header>

          <div className="kf-alert-banner is-info kf-ledger-banner" role="note">
            <Icon name="lock" size={16} />
            <div>
              <strong>{t("Test ledger · no real money · not on-chain", "টেস্ট লেজার · আসল টাকা নয় · চেইনে নয়")}</strong>
              <p>{t("Each row is a KendraFi ledger record with its receipt hash. Splits are the rate engine's, saved when the row was written.",
                "প্রতিটি সারি রসিদ-হ্যাশসহ KendraFi লেজারের রেকর্ড। ভাগগুলো রেট ইঞ্জিনের, সারি লেখার সময় সংরক্ষিত।")}</p>
            </div>
          </div>

          {error && <p className="kf-shoploan-error" role="alert">{loadErrorText(error, bn, { en: "your history", bn: "ইতিহাস" })}</p>}
          {ledger === null && !error && <p className="kf-custom-note" aria-live="polite">{t("Loading…", "লোড হচ্ছে…")}</p>}
          {ledger && !ledger.hasShop && (
            <p className="kf-custom-note">{t("Add your shop to borrow from or back your neighbours.", "প্রতিবেশীদের কাছ থেকে ঋণ নিতে বা জামিন দিতে আপনার দোকান যোগ করুন।")}</p>
          )}
          {ledger?.hasShop && ledger.loans.length === 0 && (
            <p className="kf-custom-note" data-testid="ledger-empty">
              {t("No agreed neighbour loan yet. Once a group signs, its payout and every repayment are listed here.",
                "এখনো কোনো চুক্তি হওয়া প্রতিবেশী ঋণ নেই। গ্রুপ সই করলে পরিশোধ ও প্রতিটি কিস্তি এখানে দেখাবে।")}
            </p>
          )}

          {ledger?.totals && ledger.loans.length > 0 && (
            <>
              <dl className="kf-bidlog-stats" role="list" data-testid="history-totals">
                <div role="listitem">
                  <span>{t("Borrowed (paid to suppliers)", "ঋণ (পাইকারকে পরিশোধ)")}</span>
                  <strong className="kf-tabular">{taka(ledger.totals.borrowedBdt)}</strong>
                  <small>{ledger.totals.payouts} {ledger.totals.payouts === 1 ? t("payout", "পরিশোধ") : t("payouts", "পরিশোধ")}</small>
                </div>
                <div role="listitem">
                  <span>{t("You repaid", "আপনি ফেরত দিয়েছেন")}</span>
                  <strong className="kf-tabular kf-text-valid">{taka(ledger.totals.repaidBdt)}</strong>
                  <small>{ledger.totals.repayments} {ledger.totals.repayments === 1 ? t("payment", "কিস্তি") : t("payments", "কিস্তি")}</small>
                </div>
                <div role="listitem">
                  <span>{t("Loans you back", "যে ঋণে আপনি জামিনদার")}</span>
                  <strong className="kf-tabular">{ledger.totals.backed}</strong>
                  <small>{t("fees on the Guarantees page", "আয় জামিন পাতায়")}</small>
                </div>
              </dl>

              <div className="kf-history-filters">
                <div className="kf-segmented" role="group" aria-label={t("Whose loans", "কার ঋণ")}>
                  {(["ALL", "BORROWER", "GUARANTOR"] as const).map((v) => (
                    <button key={v} type="button" aria-pressed={side === v} className={side === v ? "is-active" : ""} onClick={() => setSide(v)}>
                      {v === "ALL" ? t("All", "সব") : v === "BORROWER" ? t("I borrowed", "আমার ঋণ") : t("I backed", "আমার জামিন")}
                    </button>
                  ))}
                </div>
                <div className="kf-bidlog-chips" role="group" aria-label={t("Kind", "ধরন")}>
                  {(["ALL", "PAYOUT", "REPAYMENT", "DEFAULT"] as const).map((v) => (
                    <button key={v} type="button" aria-pressed={kind === v} className={`kf-chip-btn ${kind === v ? "is-active" : ""}`} onClick={() => setKind(v)}>
                      {v === "ALL" ? t("Everything", "সব") : bn ? KIND[v].bn : KIND[v].en}
                    </button>
                  ))}
                </div>
              </div>

              <section aria-label={t("Loans", "ঋণসমূহ")}>
                <span className="kf-meta-label">{t("Loans", "ঋণসমূহ")} · {loans.length}</span>
                <ul className="kf-history-loans">
                  {loans.map((l) => {
                    const s = STATUS_LABEL[l.status];
                    const total = l.outstandingBdt === null ? null : l.paidBdt + l.outstandingBdt;
                    return (
                      <li key={l.id} className="kf-history-loan" data-testid="history-loan" data-status={l.status}>
                        <div className="kf-history-loan-head">
                          <div>
                            <strong>{l.role === "BORROWER" ? t("Your loan", "আপনার ঋণ") : l.borrowerName}</strong>
                            <small>
                              {l.role === "BORROWER"
                                ? `${t("to", "পাইকার")} ${l.supplierName ?? "—"}`
                                : `${t("You back", "আপনার জামিন")} ${pct(l.myShareBps)} · ${t("fee", "আয়")} ${l.myFeeBdt === null ? "—" : taka(l.myFeeBdt)}`}
                            </small>
                          </div>
                          <span className={`kf-badge kf-badge--${s.tone}`}>{bn ? s.bn : s.en}</span>
                        </div>
                        <dl className="kf-guarantee-terms">
                          <div><dt>{t("Loan", "ঋণ")}</dt><dd className="kf-tabular">{taka(l.amountBdt)}</dd></div>
                          <div><dt>{t("Rate", "রেট")}</dt><dd className="kf-tabular">{pct(l.clearedRateBps)}</dd></div>
                          <div><dt>{t("Repaid", "পরিশোধ")}</dt><dd className="kf-tabular">{taka(l.paidBdt)}</dd></div>
                          <div>
                            <dt>{t("Still owed", "বাকি")}</dt>
                            <dd className="kf-tabular">{l.status === "REPAID" ? taka(0) : l.outstandingBdt === null ? t("Not started", "শুরু হয়নি") : taka(l.outstandingBdt)}</dd>
                          </div>
                        </dl>
                        {total !== null && total > 0 && (
                          // Display only: the bar's width is the stored paid / (paid + outstanding), both engine values.
                          <div className="kf-bar-track" role="img" aria-label={t(`${l.payments} payments made`, `${l.payments}টি কিস্তি জমা`)}>
                            <span style={{ width: `${Math.min(100, (l.paidBdt / total) * 100)}%` }} />
                          </div>
                        )}
                        <div className="kf-history-loan-foot">
                          <small className="kf-tabular">
                            {l.disbursedAt ? `${t("Paid out", "পরিশোধ")} ${date(l.disbursedAt, bn)}` : t("Not paid out yet", "এখনো পরিশোধ হয়নি")}
                            {l.closedAt ? ` · ${t("closed", "বন্ধ")} ${date(l.closedAt, bn)}` : ""}
                          </small>
                          {onOpenLoan && (
                            <button type="button" className="kf-btn kf-btn--secondary kf-btn--sm" onClick={() => onOpenLoan(l.id, openPage(l))}>
                              <Icon name="arrowRight" size={15} />
                              <span>{openPage(l) === "safety" ? t("Safety & payment", "নিরাপত্তা ও পরিশোধ") : t("Repayment", "কিস্তি")}</span>
                            </button>
                          )}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </section>

              <section aria-label={t("Transactions", "লেনদেন")}>
                <span className="kf-meta-label">{t("Transactions", "লেনদেন")} · {entries.length}</span>
                {entries.length === 0 ? (
                  <p className="kf-custom-note">{t("Nothing matches these filters.", "এই ছাঁকনিতে কিছু নেই।")}</p>
                ) : (
                  <div className="overflow-x-auto" data-lenis-prevent>
                    <table className="kf-table" data-testid="history-entries">
                      <thead>
                        <tr>
                          <th scope="col">{t("When", "কখন")}</th>
                          <th scope="col">{t("What", "কী")}</th>
                          <th scope="col">{t("Loan", "ঋণ")}</th>
                          <th scope="col" className="text-right">{t("Amount", "পরিমাণ")}</th>
                          <th scope="col" className="text-right">{t("Your part", "আপনার অংশ")}</th>
                          <th scope="col">{t("Receipt", "রসিদ")}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {entries.map((e) => (
                          <tr key={e.id} data-kind={e.kind} data-testid="history-entry">
                            <td className="kf-tabular">{date(e.at, bn)}</td>
                            <td>
                              <span className={`kf-history-kind is-${e.kind.toLowerCase()}`}>
                                <Icon name={KIND[e.kind].icon} size={14} />
                                {bn ? KIND[e.kind].bn : KIND[e.kind].en}
                              </span>
                              {e.kind === "REPAYMENT" && e.principalBdt !== null && (
                                <small className="block kf-tabular">
                                  {t("principal", "আসল")} {taka(e.principalBdt)} + {t("fees", "আয়")} {e.feesBdt?.map(taka).join(" / ")}
                                </small>
                              )}
                            </td>
                            <td>
                              {e.role === "BORROWER" ? t("Your loan", "আপনার ঋণ") : e.borrowerName}
                              {e.kind === "PAYOUT" && e.supplierName && <small className="block">→ {e.supplierName}</small>}
                            </td>
                            <td className="kf-tabular text-right">{taka(e.amountBdt)}</td>
                            <td className="kf-tabular text-right">
                              {e.myPartBdt === null ? (
                                "—"
                              ) : (
                                <span className={e.kind === "DEFAULT" ? "kf-text-danger" : "kf-text-valid"}>
                                  {e.kind === "DEFAULT" ? `${t("carry", "বহন")} ${taka(e.myPartBdt)}` : `+${taka(e.myPartBdt)}`}
                                </span>
                              )}
                            </td>
                            <td>{e.receiptHash ? <CopyHash value={e.receiptHash} bn={bn} chars={10} /> : "—"}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            </>
          )}
        </article>

        {/* Open unless the shop has real neighbour loans to look at first. */}
        <DemoFacilities bn={bn} defaultOpen={!ledger?.loans.length} />
      </section>
    </main>
  );
}

// ---------------------------------------------------------------- AI-demo facilities run from this browser

type Facility = {
  facility_id: string;
  status: string;
  principal_bdt?: number;
  gross_repayment_bdt?: number;
  paid_bdt?: number;
  tenor_days?: number;
  installments_count?: number;
  created_at?: number | null;
  settlement_mode?: string | null;
  tx_result?: { tx_hash?: string | null; explorer_url?: string | null } | null;
};
type Appeal = { appeal_id: string; status: string; endorsements?: unknown[] };
type Row = { facility: Facility | null; appeals: Appeal[]; id: string; error?: string };

const HISTORY_KEY = "kendrafi:facility-history";

/** Facilities this browser ran in the AI demo, each re-read from the server ledger (never from a cached copy). */
function DemoFacilities({ bn, defaultOpen }: { bn: boolean; defaultOpen: boolean }) {
  const t = (en: string, bnText: string) => (bn ? bnText : en);
  const [rows, setRows] = useState<Row[] | null>(null);

  useEffect(() => {
    let ids: string[] = [];
    try {
      ids = JSON.parse(window.localStorage.getItem(HISTORY_KEY) ?? "[]") as string[];
    } catch {
      ids = [];
    }
    let cancelled = false;
    Promise.all(
      ids.map(async (id): Promise<Row> => {
        try {
          const res = await fetch(`/api/kendra/ledger?facility_id=${encodeURIComponent(id)}`);
          const body = await res.json().catch(() => null);
          if (!res.ok || !body?.facility) return { id, facility: null, appeals: [], error: body?.error ?? `HTTP ${res.status}` };
          return { id, facility: body.facility as Facility, appeals: (body.appeals ?? []) as Appeal[] };
        } catch {
          return { id, facility: null, appeals: [], error: "network" };
        }
      }),
    ).then((r) => !cancelled && setRows(r));
    return () => {
      cancelled = true;
    };
  }, []);

  const money = (n?: number) => taka(n ?? 0);
  // A shop with real loans and no demo runs: nothing to show.
  if (!defaultOpen && rows !== null && rows.length === 0) return null;

  return (
    <article className="kf-stage-card" aria-label="Facility history">
      <details open={defaultOpen} className="kf-history-demo">
        <summary>
          <span className="kf-stage-num kf-tabular">{t("AI demo · this browser", "AI ডেমো · এই ব্রাউজার")}</span>
          <h2 className="kf-stage-title">{t("AI-agent facilities you ran", "আপনার চালানো AI-এজেন্ট সুবিধা")}</h2>
        </summary>
        <p className="kf-custom-note">
          {t("Facilities run from this browser in the guided demo, each read fresh from the server ledger.",
            "গাইডেড ডেমোতে এই ব্রাউজার থেকে চালানো সুবিধাগুলো, প্রতিটি সার্ভারের লেজার থেকে নতুন করে পড়া।")}
        </p>
        {rows === null ? (
          <p className="kf-custom-note" aria-live="polite">{t("Loading…", "লোড হচ্ছে…")}</p>
        ) : rows.length === 0 ? (
          <p className="kf-custom-note" data-testid="history-empty">
            {t("No loans yet. Start from the \"Request money\" page.", "এখনো কোনো ঋণ নেই। \"টাকা চাই\" পাতা থেকে শুরু করুন।")}
          </p>
        ) : (
          <div className="overflow-x-auto" data-lenis-prevent>
            <table className="kf-table" aria-label="Facilities">
              <thead>
                <tr>
                  <th scope="col">{t("Facility", "সুবিধা")}</th>
                  <th scope="col">{t("Date", "তারিখ")}</th>
                  <th scope="col">{t("Status", "অবস্থা")}</th>
                  <th scope="col" className="text-right">{t("Principal", "ঋণ")}</th>
                  <th scope="col" className="text-right">{t("Paid / gross", "পরিশোধ / মোট")}</th>
                  <th scope="col">{t("Installments", "কিস্তি")}</th>
                  <th scope="col">{t("Chain", "চেইন")}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map(({ id, facility: f, appeals, error }) => (
                  <tr key={id} data-testid="history-row">
                    <td className="font-mono">{id}</td>
                    {f ? (
                      <>
                        <td className="kf-tabular">{f.created_at ? new Date(f.created_at * 1000).toLocaleDateString(bn ? "bn-BD" : "en-GB") : "—"}</td>
                        <td className="font-semibold">
                          {f.status}
                          {appeals.length > 0 && <small className="block font-normal">{t("Appeal", "আপিল")}: {appeals[0].status}</small>}
                        </td>
                        <td className="kf-tabular text-right">{money(f.principal_bdt)}</td>
                        <td className="kf-tabular text-right">{money(f.paid_bdt)} / {money(f.gross_repayment_bdt)}</td>
                        <td className="kf-tabular">{f.installments_count ?? 0} / {f.tenor_days ?? "—"}</td>
                        <td>
                          {f.tx_result?.explorer_url && f.tx_result.tx_hash ? (
                            <a href={f.tx_result.explorer_url} target="_blank" rel="noreferrer" className="text-[var(--kf-peer)] underline">
                              {f.tx_result.tx_hash.slice(0, 10)}…
                            </a>
                          ) : (
                            f.settlement_mode ?? "—"
                          )}
                        </td>
                      </>
                    ) : (
                      <td colSpan={6}>{t("Not available on the server", "সার্ভারে পাওয়া যায়নি")} ({error})</td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </details>
    </article>
  );
}
