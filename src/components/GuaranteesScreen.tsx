"use client";

import { useCallback, useEffect, useState } from "react";
import { Icon } from "@/components/Icons";
import { ExposureCard } from "@/components/ExposureCard";
import { loadErrorText } from "@/components/PeerBiddingRoom";
import type { UiLang } from "@/data/kendraData";

export type GuaranteeStatus = "PENDING" | "ACCEPTED" | "DECLINED" | "CANCELLED";
export type GuaranteeParty = { shopId: string; shopName: string; ownerName: string; shopAddress: string };
export type Guarantee = {
  id: string;
  amountBdt: number;
  tenorDays: number;
  message: string;
  status: GuaranteeStatus;
  responseNote: string | null;
  createdAt: string;
  respondedAt: string | null;
  loanRequestId: string | null;
  borrower: GuaranteeParty;
  guarantor: GuaranteeParty;
};
type Lists = { sent: Guarantee[]; received: Guarantee[]; hasShop: boolean };

export const GUARANTEE_STATUS: Record<GuaranteeStatus, { en: string; bn: string; tone: string }> = {
  PENDING: { en: "Waiting for answer", bn: "উত্তরের অপেক্ষায়", tone: "warn" },
  ACCEPTED: { en: "Accepted", bn: "রাজি হয়েছেন", tone: "valid" },
  DECLINED: { en: "Declined", bn: "রাজি হননি", tone: "danger" },
  CANCELLED: { en: "Cancelled", bn: "বাতিল", tone: "neutral" },
};

const ERRORS: Record<string, [string, string]> = {
  not_pending: ["This request was already answered or cancelled.", "এই অনুরোধের উত্তর আগেই দেওয়া হয়েছে বা বাতিল হয়েছে।"],
  forbidden: ["Only the shop owner can do this.", "শুধু দোকানের মালিক এটা করতে পারেন।"],
  not_found: ["This request no longer exists.", "এই অনুরোধটি আর নেই।"],
};

const taka = (n: number) => `৳${n.toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
const when = (iso: string, bn: boolean) =>
  new Date(iso).toLocaleString(bn ? "bn-BD" : "en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

/** Reads the caller's guarantee requests; `reload` re-reads after a change. */
export function useGuarantees() {
  const [lists, setLists] = useState<Lists | null>(null);
  const [error, setError] = useState<string | null>(null);
  const reload = useCallback(async () => {
    try {
      const res = await fetch("/api/guarantees", { cache: "no-store" });
      const body = await res.json().catch(() => null);
      if (!res.ok) return setError(String(body?.error ?? res.status));
      setError(null);
      setLists(body as Lists);
    } catch {
      setError("network");
    }
  }, []);
  useEffect(() => {
    void reload();
  }, [reload]);
  return { lists, error, reload };
}

export function StatusBadge({ status, bn }: { status: GuaranteeStatus; bn: boolean }) {
  const s = GUARANTEE_STATUS[status];
  return <span className={`kf-badge kf-badge--${s.tone}`} data-status={status}>{bn ? s.bn : s.en}</span>;
}

function Card({
  g,
  side,
  bn,
  onDone,
  onOpenBidding,
}: {
  g: Guarantee;
  side: "sent" | "received";
  bn: boolean;
  onDone: () => void;
  onOpenBidding?: (loanRequestId: string) => void;
}) {
  const t = (en: string, bnText: string) => (bn ? bnText : en);
  const other = side === "sent" ? g.guarantor : g.borrower;
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const act = async (action: "accept" | "decline" | "cancel") => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/guarantees/${g.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(action === "cancel" ? { action } : { action, note: note.trim() || null }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        const code = String(body?.error ?? res.status);
        setError(ERRORS[code] ? ERRORS[code][bn ? 1 : 0] : code);
      }
      onDone();
    } catch {
      setError(t("Could not reach the server.", "সার্ভারে পৌঁছানো যায়নি।"));
    }
    setBusy(false);
  };

  return (
    <li className="kf-guarantee-card" data-testid={`guarantee-${side}`}>
      <div className="kf-guarantee-head">
        <div className="kf-avatar kf-avatar--borrower" aria-hidden="true">
          {other.shopName.split(/\s+/).map((w) => w[0]).join("").slice(0, 2).toUpperCase()}
        </div>
        <div className="kf-guarantee-who">
          <strong>{other.shopName}</strong>
          <span>{other.ownerName} · {other.shopAddress}</span>
        </div>
        <StatusBadge status={g.status} bn={bn} />
      </div>

      <dl className="kf-guarantee-terms">
        <div><dt>{t("Loan", "ঋণ")}</dt><dd className="kf-tabular">{taka(g.amountBdt)}</dd></div>
        <div><dt>{t("Repay in", "শোধের সময়")}</dt><dd className="kf-tabular">{g.tenorDays} {t("days", "দিন")}</dd></div>
        <div><dt>{t("Asked", "অনুরোধ")}</dt><dd className="kf-tabular">{when(g.createdAt, bn)}</dd></div>
        {g.respondedAt && <div><dt>{t("Answered", "উত্তর")}</dt><dd className="kf-tabular">{when(g.respondedAt, bn)}</dd></div>}
      </dl>
      <blockquote className="kf-guarantee-message">{g.message}</blockquote>
      {g.responseNote && (
        <p className="kf-guarantee-note">
          <strong>{side === "sent" ? t("Their reply:", "তাঁদের উত্তর:") : t("Your reply:", "আপনার উত্তর:")}</strong> {g.responseNote}
        </p>
      )}

      {g.status === "PENDING" && side === "received" && (
        <div className="kf-guarantee-actions">
          <label className="kf-shoploan-field">
            <span>{t("Note to the shop (optional)", "দোকানের জন্য নোট (ঐচ্ছিক)")}</span>
            <textarea className="kf-custom-input" rows={2} maxLength={300} aria-label={`Reply to ${other.shopName}`}
              value={note} onChange={(e) => setNote(e.target.value)} />
          </label>
          <p className="kf-shoploan-muted">
            {g.loanRequestId
              ? t("Accepting puts you in this loan's group: you then bid how much of it you guarantee and the rate you want. It moves no money now.",
                "রাজি হলে আপনি এই ঋণের গ্রুপে যোগ দেবেন: তারপর কত অংশের জামিন দেবেন ও কত রেট চান তা দর দেবেন। এখন কোনো টাকা কাটা হবে না।")
              : t("Accepting records your consent to back this loan. It moves no money now.",
                "রাজি হলে এই ঋণের জামিনদার হিসেবে আপনার সম্মতি রেকর্ড হবে। এখন কোনো টাকা কাটা হবে না।")}
          </p>
          <div className="kf-shoploan-actions">
            <button type="button" className="kf-btn kf-btn--secondary kf-btn--sm" disabled={busy} onClick={() => act("decline")}>
              {t("Decline", "রাজি নই")}
            </button>
            <button type="button" className="kf-btn kf-btn--primary kf-btn--sm" disabled={busy} onClick={() => act("accept")}>
              <Icon name="check" size={15} />
              <span>{t("Accept", "রাজি")}</span>
            </button>
          </div>
        </div>
      )}
      {g.status === "PENDING" && side === "sent" && (
        <div className="kf-shoploan-actions">
          <button type="button" className="kf-btn kf-btn--secondary kf-btn--sm" disabled={busy} onClick={() => act("cancel")}
            aria-label={`Cancel request to ${other.shopName}`}>
            {t("Cancel request", "অনুরোধ বাতিল")}
          </button>
        </div>
      )}
      {g.loanRequestId && onOpenBidding && (g.status === "ACCEPTED" || (side === "sent" && g.status === "PENDING")) && (
        <div className="kf-shoploan-actions">
          <button type="button" className="kf-btn kf-btn--primary kf-btn--sm" onClick={() => onOpenBidding(g.loanRequestId!)}>
            <Icon name="arrowRight" size={15} />
            <span>{t("Go to bidding", "দরে যান")}</span>
          </button>
        </div>
      )}
      {error && <p className="kf-shoploan-error" role="alert">{error}</p>}
    </li>
  );
}

/** The Guarantees page: requests other shops sent you (answer them), requests you sent (follow them), and your exposure. */
export function GuaranteesScreen({
  lang,
  onRequestMoney,
  onOpenBidding,
}: {
  lang: UiLang;
  onRequestMoney: () => void;
  onOpenBidding?: (loanRequestId: string) => void;
}) {
  const bn = lang === "bn";
  const t = (en: string, bnText: string) => (bn ? bnText : en);
  const { lists, error, reload } = useGuarantees();
  const [tab, setTab] = useState<"received" | "sent">("received");
  const [filter, setFilter] = useState<"ALL" | GuaranteeStatus>("ALL");

  const pendingForYou = lists?.received.filter((g) => g.status === "PENDING").length ?? 0;
  const acceptedForYou = lists?.sent.filter((g) => g.status === "ACCEPTED").length ?? 0;
  const waiting = lists?.sent.filter((g) => g.status === "PENDING").length ?? 0;
  const all = lists ? lists[tab] : [];
  // Anything still waiting for an answer comes first, then newest first.
  const shown = all
    .filter((g) => filter === "ALL" || g.status === filter)
    .sort((x, y) => Number(y.status === "PENDING") - Number(x.status === "PENDING") || y.createdAt.localeCompare(x.createdAt));
  const counts = all.reduce<Record<string, number>>((m, g) => ((m[g.status] = (m[g.status] ?? 0) + 1), m), {});

  return (
    <main className="kf-page" aria-label="Guarantee requests">
      <section className="kf-command-grid kf-command-grid--single">
        <article className="kf-stage-card">
          <header className="kf-stage-head">
            <div className="kf-stage-title-wrap">
              <span className="kf-stage-num kf-tabular">{t("Guarantees · Your community", "জামিন · আপনার কমিউনিটি")}</span>
              <h2 className="kf-stage-title">{t("Guarantee requests", "জামিনের অনুরোধ")}</h2>
            </div>
            <button type="button" className="kf-btn kf-btn--secondary kf-btn--sm" onClick={() => void reload()}>
              <Icon name="refresh" size={15} />
              <span>{t("Refresh", "রিফ্রেশ")}</span>
            </button>
          </header>

          {error && <p className="kf-shoploan-error" role="alert">{loadErrorText(error, bn, { en: "guarantee requests", bn: "জামিনের অনুরোধ" })}</p>}
          {lists === null && !error && <p className="kf-custom-note" aria-live="polite">{t("Loading…", "লোড হচ্ছে…")}</p>}
          {lists && !lists.hasShop && (
            <p className="kf-custom-note">{t("Add your shop to ask for or give guarantees.", "জামিন চাইতে বা দিতে আপনার দোকান যোগ করুন।")}</p>
          )}

          {lists?.hasShop && (<>
            <div className="kf-guarantee-stats" role="list">
              <div role="listitem"><span>{t("Waiting for your answer", "আপনার উত্তরের অপেক্ষায়")}</span><strong className="kf-tabular" data-testid="stat-pending-for-you">{pendingForYou}</strong></div>
              <div role="listitem"><span>{t("Neighbours backing you", "আপনার জামিনদার")}</span><strong className="kf-tabular" data-testid="stat-accepted">{acceptedForYou}</strong></div>
              <div role="listitem"><span>{t("Your requests still open", "আপনার খোলা অনুরোধ")}</span><strong className="kf-tabular">{waiting}</strong></div>
            </div>

            <div className="kf-segmented kf-segmented--full" role="tablist" aria-label="Guarantee lists">
              <button type="button" role="tab" aria-selected={tab === "received"} className={tab === "received" ? "is-active" : ""}
                onClick={() => { setTab("received"); setFilter("ALL"); }}>
                {t("Asked of you", "আপনার কাছে চাওয়া")} ({lists.received.length})
              </button>
              <button type="button" role="tab" aria-selected={tab === "sent"} className={tab === "sent" ? "is-active" : ""}
                onClick={() => { setTab("sent"); setFilter("ALL"); }}>
                {t("You asked", "আপনি চেয়েছেন")} ({lists.sent.length})
              </button>
            </div>

            {all.length > 0 && (
              <div className="kf-bidlog-chips" role="group" aria-label={t("Filter by answer", "উত্তর দিয়ে ছাঁকুন")} data-testid="guarantee-filter">
                {(["ALL", "PENDING", "ACCEPTED", "DECLINED", "CANCELLED"] as const).filter((f) => f === "ALL" || counts[f]).map((f) => (
                  <button key={f} type="button" aria-pressed={filter === f} className={`kf-chip-btn ${filter === f ? "is-active" : ""}`} onClick={() => setFilter(f)}>
                    {f === "ALL" ? t("All", "সব") : bn ? GUARANTEE_STATUS[f].bn : GUARANTEE_STATUS[f].en} ({f === "ALL" ? all.length : counts[f]})
                  </button>
                ))}
              </div>
            )}

            {all.length > 0 && shown.length === 0 ? (
              <p className="kf-custom-note">{t("Nothing matches this filter.", "এই ছাঁকনিতে কিছু নেই।")}</p>
            ) : shown.length === 0 ? (
              <div className="kf-custom-note" data-testid="guarantees-empty">
                {tab === "received"
                  ? t("No shop has asked you to guarantee a loan yet.", "এখনো কোনো দোকান আপনার কাছে জামিন চায়নি।")
                  : t("You have not asked anyone yet. Ask from the Request money page.", "আপনি এখনো কারো কাছে জামিন চাননি। \"টাকা চাই\" পাতা থেকে চান।")}
                {tab === "sent" && (
                  <div className="kf-shoploan-actions">
                    <button type="button" className="kf-btn kf-btn--primary kf-btn--sm" onClick={onRequestMoney}>
                      <Icon name="arrowRight" size={15} />
                      <span>{t("Go to Request money", "টাকা চাই পাতায় যান")}</span>
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <ul className="kf-guarantee-list">
                {shown.map((g) => <Card key={g.id} g={g} side={tab} bn={bn} onDone={() => void reload()} onOpenBidding={onOpenBidding} />)}
              </ul>
            )}
          </>)}
        </article>
        {lists?.hasShop && <ExposureCard lang={lang} onOpenBidding={onOpenBidding} />}
      </section>
    </main>
  );
}
