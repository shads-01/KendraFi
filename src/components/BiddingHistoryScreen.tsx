"use client";

import { useCallback, useEffect, useState } from "react";
import { Icon } from "@/components/Icons";
import { BiddingLog } from "@/components/BiddingLog";
import { parseNegotiationLog, type LiveCnpMessage, type LivePeerVote } from "@/lib/execution-result";
import { loadErrorText, STATUS_LABEL, useLoanRequests, type LoanRequestView } from "@/components/PeerBiddingRoom";
import type { UiLang } from "@/data/kendraData";

type Summary = {
  id: string;
  facilityId: string;
  status: string;
  borrowerAgentId: string;
  principalBdt: number;
  tenorDays: number | null;
  supplierName: string | null;
  signerCount: number;
  createdAt: string;
  roundCount: number;
  messageCount: number;
  backerCount: number;
};
type Detail = { summary: Summary; cnpLog: LiveCnpMessage[]; peerVotes: LivePeerVote[] } | { summary: Summary; error: string };

const SETTLED = new Set(["ACTIVE", "OFFCHAIN_PAID", "REPAID", "GRACE_EXTENDED"]);
const STOPPED = new Set(["BLOCKED_ADVERSARIAL", "SYBIL_WASH_COLLUSION_HOLD", "INSUFFICIENT_EVIDENCE", "CHAIN_SETTLEMENT_FAILED", "NO_DEAL", "DEFAULTED"]);
const toneOf = (status: string) => (SETTLED.has(status) ? "valid" : STOPPED.has(status) ? "danger" : "neutral");

/** Every bidding log of the signed-in shop's past requests, newest first, each one openable round by round. */
export function BiddingHistoryScreen({
  lang,
  onRequestMoney,
  onOpenBidding,
  onOpenSettlement,
}: {
  lang: UiLang;
  onRequestMoney: () => void;
  onOpenBidding?: (loanRequestId: string) => void;
  onOpenSettlement?: (loanRequestId: string, page: "safety" | "repayment") => void;
}) {
  const bn = lang === "bn";
  const t = (en: string, bnText: string) => (bn ? bnText : en);
  const { list: neighbourList } = useLoanRequests(0);
  const [list, setList] = useState<{ negotiations: Summary[]; hasShop: boolean } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [selected, setSelected] = useState<string | null>(null);
  const [detail, setDetail] = useState<Detail | null>(null);

  const reload = useCallback(async () => {
    try {
      const res = await fetch("/api/kendra/negotiations", { cache: "no-store" });
      const body = await res.json().catch(() => null);
      if (!res.ok) return setError(String(body?.error ?? res.status));
      setError(null);
      setList(body);
    } catch {
      setError("network");
    }
  }, []);
  useEffect(() => {
    void reload();
  }, [reload]);

  const rows = list?.negotiations ?? [];
  const current = rows.find((r) => r.id === selected) ?? rows[0];
  useEffect(() => {
    if (!current) return setDetail(null);
    let cancelled = false;
    void fetch(`/api/kendra/negotiations/${current.id}`, { cache: "no-store" })
      .then(async (res) => {
        const body = await res.json().catch(() => null);
        if (cancelled) return;
        if (!res.ok) return setDetail({ summary: current, error: String(body?.error ?? res.status) });
        try {
          setDetail({ summary: current, ...parseNegotiationLog(body.negotiation.cnpLog, body.negotiation.peerVotes) });
        } catch {
          setDetail({ summary: current, error: "invalid_log" });
        }
      })
      .catch(() => !cancelled && setDetail({ summary: current, error: "network" }));
    return () => {
      cancelled = true;
    };
  }, [current]);

  const statuses = Array.from(new Set(rows.map((r) => r.status)));
  const shown = statusFilter === "ALL" ? rows : rows.filter((r) => r.status === statusFilter);
  const date = (iso: string) =>
    new Date(iso).toLocaleString(bn ? "bn-BD" : "en-GB", { dateStyle: "medium", timeStyle: "short" });
  const money = (v: number) => `৳${v.toLocaleString("en-US", { maximumFractionDigits: 2 })}`;

  return (
    <main className="kf-page" aria-label="Bidding history">
      <section className="kf-command-grid kf-command-grid--single">
        {neighbourList && neighbourList.requests.length > 0 && (
          <NeighbourHistory requests={neighbourList.requests} bn={bn} onOpenBidding={onOpenBidding} onOpenSettlement={onOpenSettlement} />
        )}
        <article className="kf-stage-card">
          <header className="kf-stage-head">
            <div className="kf-stage-title-wrap">
              <span className="kf-stage-num kf-tabular">{t("AI backers · instant quotes", "AI জামিনদার · তাৎক্ষণিক কোট")}</span>
              <h2 className="kf-stage-title">{t("How the group bid on each request", "প্রতিটি অনুরোধে গ্রুপ কীভাবে দর দিয়েছে")}</h2>
            </div>
            <button type="button" className="kf-btn kf-btn--secondary kf-btn--sm" onClick={() => void reload()}>
              <Icon name="refresh" size={15} />
              <span>{t("Refresh", "রিফ্রেশ")}</span>
            </button>
          </header>

          {error && (
            <p className="kf-shoploan-error" role="alert">
              {loadErrorText(error, bn, { en: "the history", bn: "ইতিহাস" })}
            </p>
          )}
          {list === null && !error && <p className="kf-custom-note" aria-live="polite">{t("Loading…", "লোড হচ্ছে…")}</p>}
          {list && !list.hasShop && (
            <p className="kf-custom-note">{t("Add your shop to request money and see how the group bids.", "টাকা চাইতে ও গ্রুপের দর দেখতে আপনার দোকান যোগ করুন।")}</p>
          )}
          {list?.hasShop && rows.length === 0 && (
            <div className="kf-custom-note" data-testid="bids-empty">
              {t(
                "No bidding yet. Each request you sign is negotiated by the group and kept here.",
                "এখনো কোনো দর কষাকষি নেই। আপনার প্রতিটি স্বাক্ষরিত অনুরোধ গ্রুপ দর কষে এবং এখানে থাকে।",
              )}
              <div className="kf-shoploan-actions">
                <button type="button" className="kf-btn kf-btn--primary kf-btn--sm" onClick={onRequestMoney}>
                  <Icon name="arrowRight" size={15} />
                  <span>{t("Go to Request money", "টাকা চাই পাতায় যান")}</span>
                </button>
              </div>
            </div>
          )}

          {rows.length > 0 && (
            <>
              <div className="kf-guarantee-stats" role="list">
                <div role="listitem">
                  <span>{t("Requests negotiated", "দর কষা অনুরোধ")}</span>
                  <strong className="kf-tabular">{rows.length}</strong>
                </div>
                <div role="listitem">
                  <span>{t("Signed by the group", "গ্রুপ স্বাক্ষর করেছে")}</span>
                  <strong className="kf-tabular">{rows.filter((r) => r.signerCount > 0).length}</strong>
                </div>
                <div role="listitem">
                  <span>{t("Stopped", "আটকানো")}</span>
                  <strong className="kf-tabular">{rows.filter((r) => toneOf(r.status) === "danger").length}</strong>
                </div>
              </div>

              <div className="kf-bidhist">
                <nav aria-label={t("Past requests", "আগের অনুরোধ")}>
                  <div className="kf-bidlog-chips" role="group" aria-label={t("Filter by status", "অবস্থা দিয়ে ছাঁকুন")} style={{ marginBottom: 10 }}>
                    {["ALL", ...statuses].map((s) => (
                      <button
                        key={s}
                        type="button"
                        className={`kf-chip-btn ${statusFilter === s ? "is-active" : ""}`}
                        aria-pressed={statusFilter === s}
                        onClick={() => setStatusFilter(s)}
                      >
                        {s === "ALL" ? t("All", "সব") : s}
                      </button>
                    ))}
                  </div>
                  <ul className="kf-bidhist-list">
                    {shown.map((r) => (
                      <li key={r.id}>
                        <button type="button" aria-current={current?.id === r.id} onClick={() => setSelected(r.id)} data-testid="bid-history-item">
                          <span className="kf-bidhist-row">
                            <strong className="kf-tabular">{money(r.principalBdt)}</strong>
                            <span className={`kf-badge kf-badge--${toneOf(r.status)}`}>{r.status}</span>
                          </span>
                          <small className="kf-mono-id">{r.facilityId}</small>
                          <small>
                            {date(r.createdAt)} · {r.roundCount} {t("rounds", "রাউন্ড")} · {r.backerCount} {t("backers", "জামিনদার")}
                          </small>
                        </button>
                      </li>
                    ))}
                  </ul>
                </nav>

                <section aria-label={t("Bidding log", "দর কষাকষির লগ")}>
                  {current && (
                    <dl className="kf-kv-list" style={{ marginBottom: 12 }}>
                      <div>
                        <dt>{t("Facility", "ফ্যাসিলিটি")}</dt>
                        <dd className="kf-tabular">{current.facilityId}</dd>
                      </div>
                      <div>
                        <dt>{t("Amount", "পরিমাণ")}</dt>
                        <dd className="kf-tabular">
                          {money(current.principalBdt)}
                          {current.tenorDays ? ` · ${current.tenorDays} ${t("days", "দিন")}` : ""}
                        </dd>
                      </div>
                      {current.supplierName && (
                        <div>
                          <dt>{t("Supplier", "পাইকার")}</dt>
                          <dd>{current.supplierName}</dd>
                        </div>
                      )}
                      <div>
                        <dt>{t("Signatures", "স্বাক্ষর")}</dt>
                        <dd className="kf-tabular">{current.signerCount}</dd>
                      </div>
                    </dl>
                  )}
                  {!detail || detail.summary.id !== current?.id ? (
                    <p className="kf-custom-note" aria-live="polite">{t("Loading…", "লোড হচ্ছে…")}</p>
                  ) : "error" in detail ? (
                    <p className="kf-shoploan-error" role="alert">
                      {t("Could not open this log", "এই লগ খোলা যায়নি")} ({detail.error})
                    </p>
                  ) : detail.cnpLog.length === 0 ? (
                    <p className="kf-custom-note">
                      {t("This request was stopped before the group bid.", "গ্রুপ দর দেওয়ার আগেই এই অনুরোধ থেমে গেছে।")}
                    </p>
                  ) : (
                    <BiddingLog
                      cnpLog={detail.cnpLog}
                      peerVotes={detail.peerVotes}
                      lang={lang}
                      facilityId={detail.summary.facilityId}
                      nameFor={(id) =>
                        id === detail.summary.borrowerAgentId ? t("Your shop", "আপনার দোকান") : `${t("AI backer", "এআই জামিনদার")} ${id.replace(/^AGT-0*/, "")}`
                      }
                    />
                  )}
                </section>
              </div>
            </>
          )}
        </article>
      </section>
    </main>
  );
}

// ---------------------------------------------------------------- neighbour bidding (GET /api/loan-requests)

const SIGNED = new Set(["AGREED", "DISBURSED", "REPAID", "DEFAULTED"]);
const pct = (bps: number) => `${(bps / 100).toFixed(2)}%`;
const taka = (v: number) => `৳${v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** What happened to the viewer in one request: its own last bid and whether the clearing took it. */
function outcomeOf(r: LoanRequestView): { en: string; bn: string; tone: string; won: boolean } {
  const accepted = r.clearing?.bids.filter((b) => b.accepted) ?? [];
  if (r.role === "BORROWER") {
    return accepted.length
      ? { en: `${accepted.length} backers chosen`, bn: `${accepted.length} জন জামিনদার বাছাই`, tone: "valid", won: false }
      : { en: `${r.members.filter((m) => m.inviteStatus === "ACCEPTED").length} of ${r.members.length} joined`, bn: `${r.members.length} জনের মধ্যে ${r.members.filter((m) => m.inviteStatus === "ACCEPTED").length} জন যোগ দিয়েছেন`, tone: "neutral", won: false };
  }
  const me = r.members.find((m) => m.isYou);
  if (!me || me.inviteStatus !== "ACCEPTED") return { en: "Invited", bn: "আমন্ত্রিত", tone: "neutral", won: false };
  const mine = accepted.find((b) => b.guarantor_id === me.shopId);
  if (mine) return { en: `Won ${pct(mine.accepted_share_bps)} at ${pct(mine.rate_bps)}`, bn: `${pct(mine.rate_bps)} রেটে ${pct(mine.accepted_share_bps)} পেয়েছেন`, tone: "valid", won: true };
  if (!me.latestBid) return { en: "No bid yet", bn: "এখনো দর দেননি", tone: "warn", won: false };
  const bid = `${pct(me.latestBid.shareBps)} at ${pct(me.latestBid.rateBps)}`;
  if (r.status === "INVITING" || r.status === "BIDDING") return { en: `Bid ${bid}`, bn: `দর ${bid}`, tone: "accent", won: false };
  return { en: `Not chosen (bid ${bid})`, bn: `বাছাই হননি (দর ${bid})`, tone: "neutral", won: false };
}

function NeighbourHistory({ requests, bn, onOpenBidding, onOpenSettlement }: {
  requests: LoanRequestView[];
  bn: boolean;
  onOpenBidding?: (id: string) => void;
  onOpenSettlement?: (id: string, page: "safety" | "repayment") => void;
}) {
  const t = (en: string, bnText: string) => (bn ? bnText : en);
  const [role, setRole] = useState<"ALL" | "BORROWER" | "MEMBER">("ALL");
  const shown = requests.filter((r) => role === "ALL" || (role === "BORROWER" ? r.role === "BORROWER" : r.role !== "BORROWER"));
  const asBacker = requests.filter((r) => r.role !== "BORROWER");
  const won = asBacker.filter((r) => outcomeOf(r).won).length;

  return (
    <article className="kf-stage-card" data-testid="neighbour-bidding-history">
      <header className="kf-stage-head">
        <div className="kf-stage-title-wrap">
          <span className="kf-stage-num kf-tabular">{t("Neighbour bidding", "প্রতিবেশীদের দর")}</span>
          <h2 className="kf-stage-title">{t("Requests your shop was in", "যেসব অনুরোধে আপনার দোকান ছিল")}</h2>
        </div>
      </header>

      <dl className="kf-bidlog-stats" role="list">
        <div role="listitem"><span>{t("Your requests", "আপনার অনুরোধ")}</span><strong className="kf-tabular">{requests.length - asBacker.length}</strong></div>
        <div role="listitem"><span>{t("Agreed deals", "চুক্তি হয়েছে")}</span><strong className="kf-tabular">{requests.filter((r) => SIGNED.has(r.status)).length}</strong></div>
        <div role="listitem"><span>{t("Invited to back", "জামিনের আমন্ত্রণ")}</span><strong className="kf-tabular">{asBacker.length}</strong></div>
        <div role="listitem"><span>{t("Bids won", "জেতা দর")}</span><strong className="kf-tabular kf-text-valid" data-testid="bids-won">{won}</strong></div>
      </dl>

      <div className="kf-segmented" role="group" aria-label={t("Your role", "আপনার ভূমিকা")}>
        {(["ALL", "BORROWER", "MEMBER"] as const).map((v) => (
          <button key={v} type="button" aria-pressed={role === v} className={role === v ? "is-active" : ""} onClick={() => setRole(v)}>
            {v === "ALL" ? t("All", "সব") : v === "BORROWER" ? t("I asked", "আমি চেয়েছি") : t("I was asked", "আমার কাছে চাওয়া")}
          </button>
        ))}
      </div>

      <div className="overflow-x-auto" data-lenis-prevent>
        <table className="kf-table">
          <thead>
            <tr>
              <th scope="col">{t("Borrower", "ঋণগ্রহীতা")}</th>
              <th scope="col">{t("Amount", "পরিমাণ")}</th>
              <th scope="col">{t("Rate limit · cleared", "রেট সীমা · চূড়ান্ত")}</th>
              <th scope="col">{t("Rounds", "রাউন্ড")}</th>
              <th scope="col">{t("Your outcome", "আপনার ফল")}</th>
              <th scope="col">{t("Status", "অবস্থা")}</th>
              <th scope="col"><span className="sr-only">{t("Open", "খুলুন")}</span></th>
            </tr>
          </thead>
          <tbody>
            {shown.map((r) => {
              const s = STATUS_LABEL[r.status];
              const o = outcomeOf(r);
              const settle = SIGNED.has(r.status) && onOpenSettlement;
              return (
                <tr key={r.id} data-testid="neighbour-history-row" data-status={r.status}>
                  <td>
                    {r.role === "BORROWER" ? t("You", "আপনি") : r.borrower.shopName}
                    <small className="block">{new Date(r.createdAt).toLocaleDateString(bn ? "bn-BD" : "en-GB", { day: "numeric", month: "short" })} · {r.tenorDays} {t("days", "দিন")}</small>
                  </td>
                  <td className="kf-tabular">{taka(r.amountBdt)}</td>
                  <td className="kf-tabular">{pct(r.totalRateBps)} · {r.clearedRateBps === null ? "—" : pct(r.clearedRateBps)}</td>
                  <td className="kf-tabular">{r.round}</td>
                  <td><span className={`kf-badge kf-badge--${o.tone}`}>{bn ? o.bn : o.en}</span></td>
                  <td><span className={`kf-badge kf-badge--${s.tone}`}>{bn ? s.bn : s.en}</span></td>
                  <td>
                    {settle ? (
                      <button type="button" className="kf-btn kf-btn--secondary kf-btn--sm" onClick={() => onOpenSettlement(r.id, r.status === "AGREED" ? "safety" : "repayment")}>
                        {r.status === "AGREED" ? t("Payout", "পরিশোধ") : t("Repayment", "কিস্তি")}
                      </button>
                    ) : onOpenBidding ? (
                      <button type="button" className="kf-btn kf-btn--secondary kf-btn--sm" onClick={() => onOpenBidding(r.id)}>{t("Open", "খুলুন")}</button>
                    ) : null}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </article>
  );
}
