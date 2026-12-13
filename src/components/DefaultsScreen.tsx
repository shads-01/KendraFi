"use client";

import { useCallback, useEffect, useState } from "react";
import { Icon } from "@/components/Icons";
import { loadErrorText } from "@/components/PeerBiddingRoom";
import { DefaultBreakdown, download, taka, type DefaultInfo } from "@/components/PeerSettlement";
import type { UiLang } from "@/data/kendraData";

// ---------------------------------------------------------------- GET /api/loan-requests/defaults (src/lib/loan-settlement.ts defaultsFor)

type Item = DefaultInfo & {
  loanRequestId: string;
  role: "BORROWER" | "GUARANTOR";
  borrowerName: string;
  supplierName: string | null;
  amountBdt: number;
  tenorDays: number;
  disbursedAt: string | null;
  mine: NonNullable<DefaultInfo["settlement"]>["guarantors"][number] | null;
};
type Data = { mode: string; fineBps: number; meaning: string; items: Item[]; hasShop: boolean };

/** Defaulted neighbour loans the shop borrowed or backed: what was owed, each guarantee called, the borrower's fine. */
export function DefaultsScreen({ lang, onOpenLoan }: { lang: UiLang; onOpenLoan: (id: string) => void }) {
  const bn = lang === "bn";
  const t = (en: string, bnText: string) => (bn ? bnText : en);
  const [data, setData] = useState<Data | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/loan-requests/defaults", { cache: "no-store" });
      const json = await res.json().catch(() => null);
      if (!res.ok) return setErr(String(json?.error ?? res.status));
      setErr(null);
      setData(json);
    } catch {
      setErr("network");
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const items = data?.items ?? [];
  const asGuarantor = items.filter((i) => i.role === "GUARANTOR");
  const exportJson = () => download("kendrafi-defaults.json", JSON.stringify(data, null, 2), "application/json");

  return (
    <main className="kf-page" aria-label="Defaults">
      <section className="kf-command-grid kf-command-grid--single">
        <article className="kf-stage-card" data-testid="defaults-page">
          <header className="kf-stage-head">
            <div className="kf-stage-title-wrap">
              <span className="kf-stage-num kf-tabular">{t("Defaults · Guarantees called", "খেলাপি · জামিন থেকে কর্তন")}</span>
              <h2 className="kf-stage-title">{t("Unpaid loans, guarantees and fines", "অপরিশোধিত ঋণ, জামিন ও জরিমানা")}</h2>
            </div>
            <div className="kf-shoploan-actions">
              {items.length > 0 && (
                <button type="button" className="kf-btn kf-btn--secondary kf-btn--sm" onClick={exportJson}>
                  <Icon name="fileText" size={15} /><span>JSON</span>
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
              <p>{t(
                `When a loan is still unpaid after its due date and grace days, each guarantor pays their share of the unpaid principal from their wallet, and the borrower is fined ${data ? (data.fineBps / 100).toFixed(2) : "…"}% of what is owed. The fine goes to the guarantors. Every figure is the rate engine's.`,
                `নির্ধারিত তারিখ ও গ্রেসের পরেও ঋণ বাকি থাকলে প্রত্যেক জামিনদার নিজের অংশের অপরিশোধিত আসল ওয়ালেট থেকে দেন, আর ঋণগ্রহীতাকে বাকির ${data ? (data.fineBps / 100).toFixed(2) : "…"}% জরিমানা করা হয়। জরিমানার টাকা জামিনদাররা পান। প্রতিটি সংখ্যা রেট ইঞ্জিনের।`,
              )}</p>
            </div>
          </div>

          {!data && !err && <p className="kf-custom-note" aria-live="polite">{t("Loading…", "লোড হচ্ছে…")}</p>}
          {err && <p className="kf-shoploan-error" role="alert">{loadErrorText(err, bn, { en: "defaults", bn: "খেলাপি তালিকা" })}</p>}

          {data && items.length === 0 && (
            <div className="kf-custom-note" data-testid="defaults-empty">
              {t("No defaulted loans. Nothing has been taken from any guarantee.", "কোনো খেলাপি ঋণ নেই। কোনো জামিন থেকে টাকা কাটা হয়নি।")}
            </div>
          )}

          {asGuarantor.length > 0 && (
            <dl className="kf-bidlog-stats" role="list" data-testid="defaults-totals">
              {/* Display only: sums of the engine's stored per-loan figures for this shop. */}
              <div role="listitem"><span>{t("Loans you backed that defaulted", "আপনার জামিনে খেলাপি ঋণ")}</span><strong className="kf-tabular">{asGuarantor.length}</strong></div>
              <div role="listitem"><span>{t("Taken from your wallet", "আপনার ওয়ালেট থেকে কাটা")}</span><strong className="kf-tabular kf-text-danger">{taka(asGuarantor.reduce((n, i) => n + (i.mine?.collected_bdt ?? 0), 0))}</strong></div>
              <div role="listitem"><span>{t("Fines you received", "জরিমানা থেকে পেয়েছেন")}</span><strong className="kf-tabular kf-text-valid">{taka(asGuarantor.reduce((n, i) => n + (i.mine?.fine_share_bdt ?? 0), 0))}</strong></div>
            </dl>
          )}

          {items.length > 0 && (
            <ul className="kf-history-loans" data-testid="defaults-list">
              {items.map((i) => (
                <li key={i.loanRequestId} className="kf-history-loan" data-testid="default-item" data-role={i.role}>
                  <div className="kf-history-loan-head">
                    <div>
                      <strong>{i.role === "BORROWER" ? t("Your loan", "আপনার ঋণ") : i.borrowerName}</strong>
                      <small>
                        {taka(i.amountBdt)} · {i.tenorDays} {t("days", "দিন")} · {t("defaulted", "খেলাপি")} {new Date(i.at).toLocaleDateString(bn ? "bn-BD" : "en-GB")}
                        {i.role === "BORROWER" && i.settlement
                          ? ` · ${t("your fine", "আপনার জরিমানা")} ${taka(i.settlement.fine.fine_bdt)}`
                          : i.mine ? ` · ${t("taken from you", "আপনার থেকে কাটা")} ${taka(i.mine.collected_bdt)}` : ""}
                      </small>
                    </div>
                    <span className="kf-badge kf-badge--danger">{i.role === "BORROWER" ? t("You defaulted", "আপনি খেলাপি") : t("Guarantee called", "জামিন কর্তন")}</span>
                  </div>
                  <DefaultBreakdown info={i} bn={bn} />
                  <div className="kf-shoploan-actions">
                    <button type="button" className="kf-btn kf-btn--secondary kf-btn--sm" onClick={() => onOpenLoan(i.loanRequestId)}>
                      <Icon name="arrowRight" size={15} /><span>{t("Open the repayment page", "কিস্তি পাতায় যান")}</span>
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </article>
      </section>
    </main>
  );
}
