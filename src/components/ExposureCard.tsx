"use client";

import { useCallback, useEffect, useState } from "react";
import { Icon } from "@/components/Icons";
import { loadErrorText } from "@/components/PeerBiddingRoom";
import type { UiLang } from "@/data/kendraData";

// GET /api/guarantees/exposure (src/lib/loan-settlement.ts exposureFor): every figure is the engine's.
type Item = {
  loanRequestId: string; borrowerName: string; status: string; stage: string; stakeBdt: number; atRiskBdt: number;
  feeBdt: number; feeEarnedBdt: number; standing: string | null; shareBps: number; rateBps: number;
};
type Exposure = {
  items: Item[];
  summary: {
    totals: { stake_bdt: number; at_risk_bdt: number; fee_bdt: number; fee_earned_bdt: number };
    avg_30d_inflow_bdt: number | null;
    at_risk_to_30d_inflow: number | null;
  } | null;
  mode?: string;
};

const taka = (n: number) => `৳${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const pctBps = (bps: number) => `${(bps / 100).toFixed(2)}%`;
const STAGE: Record<string, { en: string; bn: string }> = {
  BIDDING: { en: "Bidding (provisional)", bn: "দর চলছে (অস্থায়ী)" },
  LOCKED: { en: "Locked · signing", bn: "চূড়ান্ত · সই চলছে" },
  AGREED: { en: "Agreed · not paid out", bn: "রাজি · পরিশোধ হয়নি" },
  DISBURSED: { en: "Paid out · repaying", bn: "পরিশোধ · কিস্তি চলছে" },
  REPAID: { en: "Repaid", bn: "পরিশোধিত" },
  DEFAULTED: { en: "Defaulted", bn: "খেলাপি" },
};

/** A shop's own guarantee exposure: what it has committed, what is at risk now, and what it has earned. */
export function ExposureCard({ lang, onOpenBidding }: { lang: UiLang; onOpenBidding?: (id: string) => void }) {
  const bn = lang === "bn";
  const t = (en: string, bnText: string) => (bn ? bnText : en);
  const [data, setData] = useState<Exposure | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/guarantees/exposure", { cache: "no-store" });
      const json = await res.json().catch(() => null);
      if (!res.ok) return setError(String(json?.error ?? res.status));
      setError(null);
      setData(json);
    } catch {
      setError("network");
    }
  }, []);
  useEffect(() => void load(), [load]);

  const s = data?.summary;
  return (
    <article className="kf-stage-card" data-testid="exposure-card" aria-label={t("My guarantee exposure", "আমার জামিনের ঝুঁকি")}>
      <header className="kf-stage-head">
        <div className="kf-stage-title-wrap">
          <span className="kf-stage-num kf-tabular">{t("Exposure · test ledger", "ঝুঁকি · টেস্ট লেজার")}</span>
          <h2 className="kf-stage-title">{t("What I have guaranteed", "আমি যা জামিন দিয়েছি")}</h2>
        </div>
        <button type="button" className="kf-btn kf-btn--secondary kf-btn--sm" onClick={() => void load()} aria-label={t("Refresh", "রিফ্রেশ")}>
          <Icon name="refresh" size={15} />
        </button>
      </header>
      {error && <p className="kf-shoploan-error" role="alert">{loadErrorText(error, bn, { en: "your exposure", bn: "আপনার ঝুঁকি" })}</p>}
      {data && data.items.length === 0 && (
        <p className="kf-custom-note">{t("You have no stake in a neighbour loan yet.", "এখনো কোনো প্রতিবেশী ঋণে আপনার জামিন নেই।")}</p>
      )}
      {s && data!.items.length > 0 && (
        <>
          <dl className="kf-bidlog-stats" role="list">
            <div role="listitem"><span>{t("Committed", "প্রতিশ্রুত")}</span><strong className="kf-tabular">{taka(s.totals.stake_bdt)}</strong></div>
            <div role="listitem"><span>{t("At risk now", "এখন ঝুঁকিতে")}</span><strong className="kf-tabular" data-testid="exposure-at-risk">{taka(s.totals.at_risk_bdt)}</strong></div>
            <div role="listitem"><span>{t("Fees earned / agreed", "আয় পেয়েছেন / চুক্তি")}</span><strong className="kf-tabular kf-text-valid">{taka(s.totals.fee_earned_bdt)} / {taka(s.totals.fee_bdt)}</strong></div>
            <div role="listitem">
              <span>{t("At risk vs your 30-day sales", "৩০ দিনের বিক্রির তুলনায় ঝুঁকি")}</span>
              <strong className="kf-tabular">{s.at_risk_to_30d_inflow === null ? "—" : `${(s.at_risk_to_30d_inflow * 100).toFixed(1)}%`}</strong>
            </div>
          </dl>
          <p className="kf-shoploan-muted">
            {s.avg_30d_inflow_bdt === null
              ? t("Upload your sales history to compare your risk with your own sales.", "নিজের বিক্রির সাথে তুলনা করতে বিক্রির হিসাব আপলোড করুন।")
              : t(`Shown for your own judgement, not a limit: your sales history averages ${taka(s.avg_30d_inflow_bdt)} in 30 days.`, `শুধু আপনার বিবেচনার জন্য, কোনো সীমা নয়: আপনার ৩০ দিনের গড় বিক্রি ${taka(s.avg_30d_inflow_bdt)}।`)}
          </p>
          <table className="kf-table">
            <thead>
              <tr>
                <th scope="col">{t("Borrower", "ঋণগ্রহীতা")}</th>
                <th scope="col">{t("Stage", "অবস্থা")}</th>
                <th scope="col">{t("Share · rate", "অংশ · রেট")}</th>
                <th scope="col">{t("Committed", "প্রতিশ্রুত")}</th>
                <th scope="col">{t("At risk", "ঝুঁকিতে")}</th>
                <th scope="col">{t("Earned", "আয়")}</th>
                <th scope="col"><span className="sr-only">{t("Open", "খুলুন")}</span></th>
              </tr>
            </thead>
            <tbody>
              {data!.items.map((i) => (
                <tr key={i.loanRequestId}>
                  <td className="kf-ellipsis">{i.borrowerName}</td>
                  <td>{bn ? STAGE[i.stage]?.bn ?? i.stage : STAGE[i.stage]?.en ?? i.stage}</td>
                  <td className="kf-tabular">{pctBps(i.shareBps)} · {pctBps(i.rateBps)}</td>
                  <td className="kf-tabular">{taka(i.stakeBdt)}</td>
                  <td className="kf-tabular">{taka(i.atRiskBdt)}</td>
                  <td className="kf-tabular kf-text-valid">{taka(i.feeEarnedBdt)} / {taka(i.feeBdt)}</td>
                  <td>{onOpenBidding && <button type="button" className="kf-btn kf-btn--secondary kf-btn--sm" onClick={() => onOpenBidding(i.loanRequestId)}>{t("Open", "খুলুন")}</button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </article>
  );
}
