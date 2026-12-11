"use client";

import { useEffect, useState } from "react";
import type { UiLang } from "@/data/kendraData";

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
const taka = (n?: number) => `৳${(n ?? 0).toLocaleString("en-US", { minimumFractionDigits: 2 })}`;

/** Facilities this browser ran, each re-read from the server ledger (never from a cached copy). */
export function HistoryScreen({ lang }: { lang: UiLang }) {
  const isBn = lang === "bn";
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

  const loaded = rows?.filter((r) => r.facility) ?? [];
  const totals = {
    borrowed: loaded.reduce((s, r) => s + (r.facility?.principal_bdt ?? 0), 0),
    paid: loaded.reduce((s, r) => s + (r.facility?.paid_bdt ?? 0), 0),
  };

  return (
    <main className="kf-page" aria-label="Facility history">
      <section className="kf-command-grid kf-command-grid--single">
        <article className="kf-stage-card">
          <header className="kf-stage-head">
            <div className="kf-stage-title-wrap">
              <span className="kf-stage-num kf-tabular">{isBn ? "ইতিহাস · লেনদেন" : "History · Transactions"}</span>
              <h2 className="kf-stage-title">{isBn ? "আপনার সব ঋণ ও কিস্তি" : "All your loans and installments"}</h2>
            </div>
          </header>
          <p className="kf-custom-note">
            {isBn
              ? "এই ব্রাউজার থেকে চালানো সুবিধাগুলো, প্রতিটি সার্ভারের লেজার থেকে নতুন করে পড়া।"
              : "Facilities run from this browser, each read fresh from the server ledger."}
          </p>

          {rows === null ? (
            <p className="kf-custom-note" aria-live="polite">{isBn ? "লোড হচ্ছে…" : "Loading…"}</p>
          ) : rows.length === 0 ? (
            <p className="kf-custom-note" data-testid="history-empty">
              {isBn ? "এখনো কোনো ঋণ নেই। \"টাকা চাই\" পাতা থেকে শুরু করুন।" : "No loans yet. Start from the \"Request money\" page."}
            </p>
          ) : (
            <>
              <dl className="kf-kv-list" aria-label="Totals">
                <div className="kf-row"><dt>{isBn ? "মোট ঋণ" : "Total borrowed"}</dt><dd className="kf-num">{taka(totals.borrowed)}</dd></div>
                <div className="kf-row"><dt>{isBn ? "মোট পরিশোধ" : "Total repaid"}</dt><dd className="kf-num">{taka(totals.paid)}</dd></div>
              </dl>
              <div className="overflow-x-auto" data-lenis-prevent>
                <table className="w-full text-[13px]" aria-label="Facilities">
                  <thead>
                    <tr className="text-left text-[var(--kf-mute)]">
                      <th className="py-2 pr-3">{isBn ? "সুবিধা" : "Facility"}</th>
                      <th className="py-2 pr-3">{isBn ? "তারিখ" : "Date"}</th>
                      <th className="py-2 pr-3">{isBn ? "অবস্থা" : "Status"}</th>
                      <th className="py-2 pr-3 text-right">{isBn ? "ঋণ" : "Principal"}</th>
                      <th className="py-2 pr-3 text-right">{isBn ? "পরিশোধ / মোট" : "Paid / gross"}</th>
                      <th className="py-2 pr-3">{isBn ? "কিস্তি" : "Installments"}</th>
                      <th className="py-2">{isBn ? "চেইন" : "Chain"}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map(({ id, facility: f, appeals, error }) => (
                      <tr key={id} className="border-t border-[var(--kf-line)] align-top" data-testid="history-row">
                        <td className="py-2 pr-3 font-mono">{id}</td>
                        {f ? (
                          <>
                            <td className="py-2 pr-3 kf-tabular">
                              {f.created_at ? new Date(f.created_at * 1000).toLocaleDateString(isBn ? "bn-BD" : "en-GB") : "—"}
                            </td>
                            <td className="py-2 pr-3 font-semibold">
                              {f.status}
                              {appeals.length > 0 && (
                                <span className="block text-[12px] font-normal text-[var(--kf-mute)]">
                                  {isBn ? "আপিল" : "Appeal"}: {appeals[0].status}
                                </span>
                              )}
                            </td>
                            <td className="py-2 pr-3 text-right kf-num">{taka(f.principal_bdt)}</td>
                            <td className="py-2 pr-3 text-right kf-num">
                              {taka(f.paid_bdt)} / {taka(f.gross_repayment_bdt)}
                            </td>
                            <td className="py-2 pr-3 kf-tabular">
                              {f.installments_count ?? 0} / {f.tenor_days ?? "—"}
                            </td>
                            <td className="py-2">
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
                          <td colSpan={6} className="py-2 text-[var(--kf-mute)]">
                            {isBn ? "সার্ভারে পাওয়া যায়নি" : "Not available on the server"} ({error})
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </article>
      </section>
    </main>
  );
}
