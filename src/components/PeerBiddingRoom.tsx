"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Icon } from "@/components/Icons";
import type { UiLang } from "@/data/kendraData";

// ---------------------------------------------------------------- API shapes (src/lib/loan-requests.ts toDetailView)

type EngineBid = {
  bid_id: string;
  guarantor_id: string;
  share_bps: number;
  rate_bps: number;
  bid_rate_bps?: number;
  accepted_share_bps: number;
  accepted: boolean;
  amount_bdt: number;
  fee_bdt: number;
  weighted_contribution_bps: number;
};
type Clearing = {
  status: "LOCKED" | "DEFICIT" | "OVER_RATE" | "NO_DEAL";
  round: number;
  covered_bps: number;
  weighted_rate_bps: number | null;
  total_rate_bps: number;
  borrower_interest_bdt: number;
  amount_bdt: number;
  bids: EngineBid[];
  next_round_hint: { deficit_bps?: number; excess_rate_bps?: number; ceiling_bps?: number | null } | null;
  method?: "BIDS" | "FAIR_SPLIT";
  adjustment?: { shares_scaled_from_bps?: number; rate_ceiling_bps?: number } | null;
  version: string;
};
type Member = {
  guaranteeId: string;
  shopId: string;
  shopName: string;
  shopAddress: string;
  isYou: boolean;
  inviteStatus: "PENDING" | "ACCEPTED" | "DECLINED" | "CANCELLED";
  latestBid: { id: string; round: number; shareBps: number; rateBps: number; status: string; createdAt: string } | null;
  bidThisRound: boolean;
  consented: boolean;
  autoBid: boolean;
  reputation: Reputation | null;
};
type Reputation = { loansAgreed: number; loansRepaid: number; loansDefaulted: number; bidsWon: number; invitesAccepted: number; invitesDeclined: number };
type BidRow = { id: string; shopId: string; shopName: string; round: number; shareBps: number; rateBps: number; status: string; source: "MANUAL" | "AUTO"; createdAt: string };
type EventRow = {
  id: string;
  round: number;
  actorKind: string;
  actorShopId: string | null;
  actorName: string | null;
  type: string;
  payload: Record<string, unknown>;
  createdAt: string;
};
export type LoanRequestView = {
  id: string;
  role: "BORROWER" | "MEMBER" | "INVITED" | null;
  status: "INVITING" | "BIDDING" | "LOCKED" | "AGREED" | "DISBURSED" | "REPAID" | "DEFAULTED" | "NO_DEAL" | "CANCELLED" | "EXPIRED";
  amountBdt: number;
  tenorDays: number;
  purpose: string;
  supplierId: string;
  documentCount: number;
  totalRateBps: number;
  rateBand: string;
  rateReasons: string[];
  rateDscr: number | null;
  rateEngineVersion: string;
  rateInputsHash: string;
  round: number;
  roundDeadline: string | null;
  expiresAt: string;
  clearedRateBps: number | null;
  clearing: Clearing | null;
  termsHash: string | null;
  createdAt: string;
  appealOfId: string | null;
  appealNote: string | null;
  appeals: { id: string; status: string; createdAt: string }[];
  disbursedAt: string | null;
  graceEndsAt: string | null;
  closedAt: string | null;
  myAutoBid: { maxShareBps: number; minRateBps: number; active: boolean } | null;
  rules: {
    single_guarantor_cap_bps: number;
    min_share_bps: number;
    max_bid_rate_bps: number;
    min_guarantors: number;
    max_guarantors: number;
    max_rounds: number;
    round_hours: number;
  };
  settlement: "NOT_PRODUCED";
  borrower: { shopId: string; shopName: string; shopAddress: string; isYou: boolean; reputation: Reputation | null };
  members: Member[];
  bids: BidRow[];
  events: EventRow[];
  consents: { shopId: string; shopName: string; role: string; createdAt: string }[];
  views: { shopId: string; shopName: string; viewCount: number; lastViewedAt: string }[];
  needsMyBid: boolean;
  needsMyConsent: boolean;
  waitingConsents: string[];
  /** Demo autopilot is on for this host and the viewer is the borrower. */
  autopilot?: boolean;
};

// ---------------------------------------------------------------- formatting only (no maths: every figure is the engine's)

const pctBps = (bps: number | null | undefined) => (bps === null || bps === undefined ? "—" : `${(bps / 100).toFixed(2)}%`);
const taka = (n: number) => `৳${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const OPEN = new Set(["INVITING", "BIDDING", "LOCKED"]);

export const STATUS_LABEL: Record<LoanRequestView["status"], { en: string; bn: string; tone: string }> = {
  INVITING: { en: "Waiting for neighbours", bn: "প্রতিবেশীদের অপেক্ষায়", tone: "warn" },
  BIDDING: { en: "Bidding open", bn: "দর চলছে", tone: "accent" },
  LOCKED: { en: "Locked · sign the terms", bn: "চূড়ান্ত · শর্তে সই করুন", tone: "valid" },
  AGREED: { en: "Agreed · ready for payout", bn: "সবাই রাজি · পরিশোধের অপেক্ষায়", tone: "valid" },
  DISBURSED: { en: "Paid out · repaying", bn: "পরিশোধ হয়েছে · কিস্তি চলছে", tone: "accent" },
  REPAID: { en: "Repaid in full", bn: "সম্পূর্ণ পরিশোধিত", tone: "valid" },
  DEFAULTED: { en: "Defaulted", bn: "খেলাপি", tone: "danger" },
  NO_DEAL: { en: "No deal", bn: "চুক্তি হয়নি", tone: "danger" },
  CANCELLED: { en: "Cancelled", bn: "বাতিল", tone: "neutral" },
  EXPIRED: { en: "Expired", bn: "মেয়াদ শেষ", tone: "neutral" },
};

function useNow(ms = 1000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), ms);
    return () => window.clearInterval(t);
  }, [ms]);
  return now;
}

function countdown(iso: string | null, now: number, bn: boolean) {
  if (!iso) return null;
  const left = Math.max(0, new Date(iso).getTime() - now);
  const h = Math.floor(left / 3_600_000);
  const m = Math.floor((left % 3_600_000) / 60_000);
  const s = Math.floor((left % 60_000) / 1000);
  if (left === 0) return bn ? "সময় শেষ" : "time is up";
  return `${h}${bn ? "ঘ" : "h"} ${String(m).padStart(2, "0")}${bn ? "মি" : "m"} ${String(s).padStart(2, "0")}${bn ? "সে" : "s"}`;
}

/** Signed-in shop's loan requests (as borrower or neighbour), polled so new bids show up live. */
/** A load failure in words: an ended session asks to sign in again; anything else names what failed and its code. */
export function loadErrorText(code: string, bn: boolean, what: { en: string; bn: string }) {
  if (code === "unauthorized" || code === "unauthenticated" || code === "401") {
    return bn ? "আপনার সেশন শেষ হয়েছে — আবার সাইন ইন করুন।" : "Your session has ended — please sign in again.";
  }
  if (code === "network") return bn ? `${what.bn} লোড হয়নি: সার্ভারে পৌঁছানো যায়নি।` : `Could not load ${what.en}: the server could not be reached.`;
  return bn ? `${what.bn} লোড হয়নি (${code})।` : `Could not load ${what.en} (${code}).`;
}

export function useLoanRequests(pollMs = 5000, enabled = true) {
  const [list, setList] = useState<{ requests: LoanRequestView[]; hasShop: boolean } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const reload = useCallback(async () => {
    try {
      const res = await fetch("/api/loan-requests", { cache: "no-store" });
      const body = await res.json().catch(() => null);
      if (!res.ok) return setError(String(body?.error ?? res.status));
      setError(null);
      setList(body);
    } catch {
      setError("network");
    }
  }, []);
  useEffect(() => {
    if (!enabled) return;
    void reload();
    if (!pollMs) return;
    const t = window.setInterval(() => {
      if (document.visibilityState === "visible") void reload();
    }, pollMs);
    return () => window.clearInterval(t);
  }, [reload, pollMs, enabled]);
  return { list, error, reload, setList };
}

// ---------------------------------------------------------------- the room

export function PeerBiddingRoom({
  lang,
  selectedId,
  onSelect,
  onRequestMoney,
  onOpenSettlement,
}: {
  lang: UiLang;
  selectedId: string | null;
  onSelect: (id: string) => void;
  onRequestMoney: () => void;
  onOpenSettlement?: (id: string) => void;
}) {
  const bn = lang === "bn";
  const t = (en: string, bnText: string) => (bn ? bnText : en);
  const { list, error, reload, setList } = useLoanRequests();
  const [tab, setTab] = useState<"map" | "log" | "privacy">("map");
  const now = useNow();

  const requests = useMemo(() => list?.requests ?? [], [list]);
  const current =
    requests.find((r) => r.id === selectedId) ??
    requests.find((r) => OPEN.has(r.status) && (r.needsMyBid || r.needsMyConsent)) ??
    requests.find((r) => OPEN.has(r.status)) ??
    requests[0];

  // Opening a request is recorded for its privacy access log.
  const viewed = useRef<string | null>(null);
  useEffect(() => {
    if (!current || viewed.current === current.id) return;
    viewed.current = current.id;
    void fetch(`/api/loan-requests/${current.id}`, { cache: "no-store" }).catch(() => undefined);
  }, [current]);

  const replace = (fresh: LoanRequestView) =>
    setList((l) => (l ? { ...l, requests: l.requests.map((r) => (r.id === fresh.id ? fresh : r)) } : l));
  // Autopilot may move on to another request (asking again): show it, adding it to the list if new.
  const showRequest = (fresh: LoanRequestView) => {
    setList((l) => (!l ? l : l.requests.some((r) => r.id === fresh.id)
      ? { ...l, requests: l.requests.map((r) => (r.id === fresh.id ? fresh : r)) }
      : { ...l, requests: [fresh, ...l.requests] }));
    if (fresh.id !== current?.id) onSelect(fresh.id);
  };

  return (
    <article className="kf-stage-card" aria-label={t("Peer backing", "জামিন")} data-testid="bidding-room">
      <header className="kf-stage-head">
        <div className="kf-stage-title-wrap">
          <span className="kf-stage-num kf-tabular">{t("Step 2 · Peer Backing", "ধাপ ২ · জামিন")}</span>
          <h2 className="kf-stage-title">
            {current
              ? t(`${current.members.filter((m) => m.inviteStatus === "ACCEPTED").length + 1}-shop group`, `${current.members.filter((m) => m.inviteStatus === "ACCEPTED").length + 1}-দোকানের গ্রুপ`)
              : t("Neighbour group", "প্রতিবেশী গ্রুপ")}
          </h2>
        </div>
        <div className="flex items-center gap-2">
          {current && (
            <span className={`kf-badge kf-badge--${STATUS_LABEL[current.status].tone}`} data-testid="request-status" data-status={current.status}>
              {bn ? STATUS_LABEL[current.status].bn : STATUS_LABEL[current.status].en}
            </span>
          )}
          <button type="button" className="kf-btn kf-btn--secondary kf-btn--sm" onClick={() => void reload()} aria-label={t("Refresh", "রিফ্রেশ")}>
            <Icon name="refresh" size={15} />
          </button>
        </div>
      </header>

      {error && <p className="kf-shoploan-error" role="alert">{loadErrorText(error, bn, { en: "your requests", bn: "অনুরোধ" })}</p>}
      {list === null && !error && <p className="kf-custom-note" aria-live="polite">{t("Loading…", "লোড হচ্ছে…")}</p>}
      {list && requests.length === 0 && (
        <div className="kf-custom-note" data-testid="bidding-empty">
          {t("Request money to start a group. The neighbours you ask bid here.", "টাকার অনুরোধ করে গ্রুপ শুরু করুন। যাঁদের বলবেন তাঁরা এখানে দর দেবেন।")}
          <div className="kf-shoploan-actions">
            <button type="button" className="kf-btn kf-btn--primary kf-btn--sm" onClick={onRequestMoney}>
              <Icon name="arrowRight" size={15} />
              <span>{t("Go to Request money", "টাকা চাই পাতায় যান")}</span>
            </button>
          </div>
        </div>
      )}

      {requests.length > 1 && (
        <div className="kf-bidlog-chips kf-room-picker" role="group" aria-label={t("Your requests", "আপনার অনুরোধ")}>
          {requests.map((r) => (
            <button
              key={r.id}
              type="button"
              className={`kf-chip-btn ${current?.id === r.id ? "is-active" : ""}`}
              aria-pressed={current?.id === r.id}
              onClick={() => onSelect(r.id)}
            >
              {r.role === "BORROWER" ? t("You", "আপনি") : r.borrower.shopName} · {taka(r.amountBdt)} ·{" "}
              {bn ? STATUS_LABEL[r.status].bn : STATUS_LABEL[r.status].en}
              {(r.needsMyBid || r.needsMyConsent) && <span className="kf-nav-count" aria-label={t("needs you", "আপনাকে দরকার")}>!</span>}
            </button>
          ))}
        </div>
      )}

      {current && (
        <>
          <RequestSummary
            r={current}
            bn={bn}
            now={now}
            onChanged={replace}
            onOpenSettlement={onOpenSettlement}
            onSelect={onSelect}
            onAppealed={(fresh) => {
              setList((l) => (l ? { ...l, requests: [fresh, ...l.requests] } : l));
              onSelect(fresh.id);
            }}
          />
          {current.autopilot && (
            <AutopilotBar r={current} bn={bn} onStart={() => setTab("log")} onStep={showRequest} />
          )}

          <div className="kf-segmented kf-segmented--full" role="tablist" aria-label="Syndicate view">
            {([
              ["map", t("Group map", "গ্রুপ ম্যাপ")],
              ["log", `${t("Bidding log", "দর কষাকষি")} (${current.bids.length})`],
              ["privacy", t("Privacy check", "গোপনীয়তা যাচাই")],
            ] as const).map(([id, label]) => (
              <button key={id} type="button" role="tab" aria-selected={tab === id} className={tab === id ? "is-active" : ""} onClick={() => setTab(id)}>
                {label}
              </button>
            ))}
          </div>

          {tab === "map" && <GroupMap r={current} bn={bn} now={now} />}
          {tab === "log" && <BidLog r={current} bn={bn} onChanged={replace} />}
          {tab === "privacy" && <PrivacyPanel r={current} bn={bn} />}
        </>
      )}
    </article>
  );
}

// ---------------------------------------------------------------- summary + borrower / consent actions

async function post(url: string, body: unknown, method = "POST") {
  const res = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: method === "DELETE" ? undefined : JSON.stringify(body) });
  const json = await res.json().catch(() => null);
  return { ok: res.ok, json };
}

function repLine(rep: Reputation | null, bn: boolean) {
  if (!rep) return null;
  return bn
    ? `ঋণ ${rep.loansAgreed} · পরিশোধ ${rep.loansRepaid} · খেলাপি ${rep.loansDefaulted} · জয়ী দর ${rep.bidsWon} · রাজি ${rep.invitesAccepted}/${rep.invitesAccepted + rep.invitesDeclined}`
    : `Loans ${rep.loansAgreed} · repaid ${rep.loansRepaid} · defaulted ${rep.loansDefaulted} · bids won ${rep.bidsWon} · said yes ${rep.invitesAccepted}/${rep.invitesAccepted + rep.invitesDeclined}`;
}

const SETTLE_STATUSES = new Set(["AGREED", "DISBURSED", "REPAID", "DEFAULTED"]);

function RequestSummary({ r, bn, now, onChanged, onOpenSettlement, onSelect, onAppealed }: {
  r: LoanRequestView;
  bn: boolean;
  now: number;
  onChanged: (v: LoanRequestView) => void;
  onOpenSettlement?: (id: string) => void;
  onSelect: (id: string) => void;
  onAppealed: (v: LoanRequestView) => void;
}) {
  const t = (en: string, bnText: string) => (bn ? bnText : en);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const accepted = r.members.filter((m) => m.inviteStatus === "ACCEPTED").length;
  const act = async (action: "open" | "cancel" | "consent") => {
    setBusy(true);
    setErr(null);
    const { ok, json } = await post(`/api/loan-requests/${r.id}`, { action, terms_hash: r.termsHash });
    if (ok) onChanged(json.request);
    else setErr(String(json?.error ?? "error"));
    setBusy(false);
  };
  const left = r.status === "BIDDING" ? countdown(r.roundDeadline, now, bn) : OPEN.has(r.status) ? countdown(r.expiresAt, now, bn) : null;

  return (
    <div className="kf-room-summary">
      <dl className="kf-bidlog-stats" role="list">
        <div role="listitem"><span>{t("Borrower", "ঋণগ্রহীতা")}</span><strong title={r.borrower.shopName} className="kf-ellipsis">{r.borrower.isYou ? t("You", "আপনি") : r.borrower.shopName}</strong></div>
        <div role="listitem"><span>{t("Amount", "পরিমাণ")}</span><strong className="kf-tabular">{taka(r.amountBdt)} · {r.tenorDays}{t("d", "দিন")}</strong></div>
        <div role="listitem"><span>{t("Total rate (engine)", "মোট রেট (ইঞ্জিন)")}</span><strong className="kf-tabular" data-testid="total-rate">{pctBps(r.totalRateBps)}</strong></div>
        <div role="listitem">
          <span>{r.status === "BIDDING" ? t(`Round ${r.round} of ${r.rules.max_rounds} closes in`, `রাউন্ড ${r.round}/${r.rules.max_rounds} শেষ হবে`) : t("Time left", "বাকি সময়")}</span>
          <strong className="kf-tabular" data-testid="round-countdown">{left ?? "—"}</strong>
        </div>
      </dl>
      <p className="kf-inspector-note">
        <strong>{t("For:", "কাজ:")}</strong> {r.purpose}
      </p>
      {r.borrower.reputation && (
        <p className="kf-shoploan-muted kf-tabular" data-testid="borrower-reputation">
          {t("Borrower record:", "ঋণগ্রহীতার রেকর্ড:")} {repLine(r.borrower.reputation, bn)}
        </p>
      )}
      {r.appealOfId && (
        <p className="kf-custom-note">
          {t("Asked again after an earlier request ended:", "আগের অনুরোধ শেষ হওয়ার পর আবার চাওয়া:")} “{r.appealNote}”{" "}
          <button type="button" className="kf-link-btn" onClick={() => onSelect(r.appealOfId!)}>{t("see the earlier one", "আগেরটা দেখুন")}</button>
        </p>
      )}
      {SETTLE_STATUSES.has(r.status) && onOpenSettlement && (
        <div className="kf-shoploan-actions">
          <button type="button" className="kf-btn kf-btn--primary kf-btn--sm" onClick={() => onOpenSettlement(r.id)} data-testid="open-settlement">
            <Icon name="arrowRight" size={15} />
            <span>{r.status === "AGREED"
              ? t("Go to Safety & Payment", "নিরাপত্তা ও পরিশোধে যান")
              : t("See payout & repayment", "পরিশোধ ও কিস্তি দেখুন")}</span>
          </button>
        </div>
      )}
      {(r.status === "NO_DEAL" || r.status === "EXPIRED") && r.role === "BORROWER" && (
        r.appeals.length
          ? (
            <p className="kf-custom-note">
              {t("You asked again.", "আপনি আবার চেয়েছেন।")}{" "}
              <button type="button" className="kf-link-btn" onClick={() => onSelect(r.appeals[0].id)}>{t("Open the new request", "নতুন অনুরোধ খুলুন")}</button>
            </p>
          )
          : <AppealForm r={r} bn={bn} onAppealed={onAppealed} />
      )}

      {r.status === "INVITING" && r.role === "BORROWER" && (
        <p className="kf-shoploan-muted">
          {t(
            `${accepted} of ${r.members.length} neighbours agreed. Bidding starts by itself when everyone has answered, or start it now with at least ${r.rules.min_guarantors}.`,
            `${r.members.length} জনের ${accepted} জন রাজি। সবাই উত্তর দিলে দর নিজে থেকেই শুরু হবে, অথবা অন্তত ${r.rules.min_guarantors} জন হলে এখনই শুরু করুন।`,
          )}
        </p>
      )}
      {r.needsMyBid && <p className="kf-custom-note" role="status">{t("Your bid is needed for this round — open the Bidding log.", "এই রাউন্ডে আপনার দর দরকার — দর কষাকষি খুলুন।")}</p>}

      {r.needsMyConsent && r.clearing && (
        <div className="kf-room-consent" data-testid="consent-box">
          <strong>{t("Sign the locked terms", "চূড়ান্ত শর্তে সই করুন")}</strong>
          <p className="kf-shoploan-muted">
            {t(
              `The group locked at ${pctBps(r.clearing.weighted_rate_bps)} (borrower pays ${taka(r.clearing.borrower_interest_bdt)} interest). This is a signed promise between your shops; nothing moves on-chain.`,
              `গ্রুপ ${pctBps(r.clearing.weighted_rate_bps)} রেটে চূড়ান্ত (ঋণগ্রহীতা ${taka(r.clearing.borrower_interest_bdt)} সুদ দেবেন)। এটা দোকানগুলোর মধ্যে সই করা প্রতিশ্রুতি; চেইনে কিছু যায় না।`,
            )}
          </p>
          <code className="kf-signer-hex" title={r.termsHash ?? ""}>{r.termsHash}</code>
          <button type="button" className="kf-btn kf-btn--primary kf-btn--sm" disabled={busy} onClick={() => void act("consent")}>
            <Icon name="signature" size={15} />
            <span>{t("Sign these terms", "এই শর্তে সই করুন")}</span>
          </button>
        </div>
      )}
      {r.status === "LOCKED" && !r.needsMyConsent && r.waitingConsents.length > 0 && (
        <p className="kf-shoploan-muted">{t("Waiting for signatures from:", "সইয়ের অপেক্ষায়:")} {r.waitingConsents.join(", ")}</p>
      )}

      {r.role === "BORROWER" && OPEN.has(r.status) && (
        <div className="kf-shoploan-actions">
          {r.status === "INVITING" && (
            <button type="button" className="kf-btn kf-btn--primary kf-btn--sm" disabled={busy || accepted < r.rules.min_guarantors} onClick={() => void act("open")}>
              <Icon name="play" size={15} />
              <span>{t("Start bidding now", "এখনই দর শুরু করুন")}</span>
            </button>
          )}
          <button type="button" className="kf-btn kf-btn--secondary kf-btn--sm" disabled={busy}
            onClick={() => { if (window.confirm(t("Cancel this request for everyone?", "সবার জন্য এই অনুরোধ বাতিল করবেন?"))) void act("cancel"); }}>
            {t("Cancel request", "অনুরোধ বাতিল")}
          </button>
        </div>
      )}
      {err && <p className="kf-shoploan-error" role="alert">{err}</p>}
    </div>
  );
}

// ---------------------------------------------------------------- demo autopilot

const AUTOPILOT_FROM = new Set(["INVITING", "BIDDING", "LOCKED", "NO_DEAL", "EXPIRED"]);
const AUTOPILOT_STEP: Record<string, [string, string]> = {
  ASKED_AGAIN: ["Asked again with the same neighbours", "একই প্রতিবেশীদের কাছে আবার চাওয়া হলো"],
  FOLLOWED_APPEAL: ["Moved to the request you asked again", "আবার চাওয়া অনুরোধে যাওয়া হলো"],
  ACCEPTED: ["A neighbour agreed to join", "একজন প্রতিবেশী রাজি হলেন"],
  OPENED: ["Bidding opened", "দর শুরু হলো"],
  BID: ["A neighbour bid", "একজন প্রতিবেশী দর দিলেন"],
  SETTLED: ["The engine closed the round", "ইঞ্জিন রাউন্ড শেষ করল"],
  SIGNED: ["A party signed the terms", "একজন শর্তে সই করলেন"],
  DONE: ["Agreed", "চুক্তি হয়েছে"],
};
const AUTOPILOT_DELAY_MS = 900;
const AUTOPILOT_MAX_STEPS = 60;

/** One click runs the whole negotiation to AGREED, a step at a time so the log fills in front of the judges. */
function AutopilotBar({ r, bn, onStart, onStep }: {
  r: LoanRequestView;
  bn: boolean;
  onStart: () => void;
  onStep: (v: LoanRequestView) => void;
}) {
  const t = (en: string, bnText: string) => (bn ? bnText : en);
  const [running, setRunning] = useState(false);
  const [last, setLast] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const stop = useRef(false);
  useEffect(() => () => { stop.current = true; }, []);

  if (!running && !AUTOPILOT_FROM.has(r.status)) return null;

  const run = async () => {
    stop.current = false;
    setRunning(true);
    setErr(null);
    onStart();
    let id = r.id;
    for (let i = 0; i < AUTOPILOT_MAX_STEPS && !stop.current; i++) {
      const { ok, json } = await post(`/api/loan-requests/${id}`, { action: "autopilot" }).catch(() => ({ ok: false, json: null }));
      if (!ok || !json?.request) {
        setErr(String(json?.error ?? "network_error"));
        break;
      }
      onStep(json.request);
      setLast(json.step);
      id = json.request.id;
      if (json.done) break;
      await new Promise((res) => window.setTimeout(res, AUTOPILOT_DELAY_MS));
    }
    setRunning(false);
  };

  const label = last ? AUTOPILOT_STEP[last] : null;
  return (
    <div className="kf-room-consent" data-testid="autopilot">
      <strong>{t("Demo autopilot", "ডেমো অটোপাইলট")}</strong>
      <p className="kf-shoploan-muted">
        {t(
          "Runs the whole negotiation for you: neighbours accept, bid over the rounds and everyone signs. Every step it takes is marked Autopilot in the log; real shops did not choose these bids.",
          "পুরো দর কষাকষি নিজে চালায়: প্রতিবেশীরা রাজি হন, রাউন্ডে দর দেন, সবাই সই করেন। প্রতিটি ধাপ লগে অটোপাইলট লেখা থাকে; আসল দোকান এই দর বেছে নেয়নি।",
        )}
      </p>
      <div className="kf-shoploan-actions">
        {running ? (
          <button type="button" className="kf-btn kf-btn--secondary kf-btn--sm" onClick={() => { stop.current = true; }} data-testid="autopilot-stop">
            {t("Stop", "থামান")}
          </button>
        ) : (
          <button type="button" className="kf-btn kf-btn--primary kf-btn--sm" onClick={() => void run()} data-testid="autopilot-run">
            <Icon name="play" size={15} />
            <span>{t("Auto-run to agreement", "স্বয়ংক্রিয়ভাবে চুক্তি পর্যন্ত চালান")}</span>
          </button>
        )}
      </div>
      {label && (
        <p className="kf-shoploan-muted" role="status" aria-live="polite" data-testid="autopilot-step" data-step={last}>
          {running ? "… " : ""}{bn ? label[1] : label[0]}
        </p>
      )}
      {err && <p className="kf-shoploan-error" role="alert">{t(`Autopilot stopped: ${err}`, `অটোপাইলট থেমেছে: ${err}`)}</p>}
    </div>
  );
}

// ---------------------------------------------------------------- group map

function memberState(r: LoanRequestView, m: Member, bn: boolean) {
  const engine = r.clearing?.bids.find((b) => b.guarantor_id === m.shopId);
  if (m.inviteStatus === "PENDING") return { cls: "is-muted", label: bn ? "আমন্ত্রিত" : "Invited" };
  if (m.inviteStatus !== "ACCEPTED") return { cls: "is-abstained", label: m.inviteStatus === "DECLINED" ? (bn ? "রাজি নন" : "Declined") : bn ? "বাতিল" : "Cancelled" };
  if ((r.status === "LOCKED" || SETTLE_STATUSES.has(r.status)) && engine)
    return engine.accepted
      ? { cls: "is-guarantor", label: `${pctBps(engine.accepted_share_bps)} · ${pctBps(engine.rate_bps)}` }
      : { cls: "is-abstained", label: bn ? "বাদ পড়েছে" : "Not needed" };
  if (m.latestBid) return { cls: "is-guarantor", label: `${pctBps(m.latestBid.shareBps)} · ${pctBps(m.latestBid.rateBps)}` };
  if (m.latestBid === null && r.bids.some((b) => b.shopId === m.shopId && b.status === "WITHDRAWN")) return { cls: "is-abstained", label: bn ? "প্রত্যাহার" : "Withdrew" };
  return { cls: "is-muted", label: bn ? "রাজি · দর বাকি" : "Agreed · no bid" };
}

function ring(n: number) {
  return Array.from({ length: n }, (_, i) => {
    const a = -Math.PI / 2 + (i * 2 * Math.PI) / Math.max(n, 1);
    return { x: 50 + 36 * Math.cos(a), y: 47 + 33 * Math.sin(a) };
  });
}

function GroupMap({ r, bn, now }: { r: LoanRequestView; bn: boolean; now: number }) {
  const t = (en: string, bnText: string) => (bn ? bnText : en);
  const [sel, setSel] = useState<string | null>(null);
  const pts = ring(r.members.length + 1);
  const borrowerPt = pts[0];
  const c = r.clearing;
  const selected = r.members.find((m) => m.shopId === sel) ?? r.members.find((m) => m.isYou) ?? r.members[0];
  const engine = selected ? c?.bids.find((b) => b.guarantor_id === selected.shopId) : undefined;
  const history = selected ? r.bids.filter((b) => b.shopId === selected.shopId) : [];

  return (
    <div className="kf-arena-body" data-testid="group-map">
      <div className="kf-pentagon-stage">
        <svg viewBox="0 0 100 100" className="kf-pentagon-svg" aria-hidden="true">
          {pts.length > 2 && (
            <polygon points={pts.map((p) => `${p.x},${p.y}`).join(" ")} fill="color-mix(in srgb, var(--kf-peer) 7%, transparent)" stroke="var(--kf-line)" strokeWidth="0.6" />
          )}
          {r.members.map((m, i) => {
            const share = m.latestBid?.shareBps ?? 0;
            const to = pts[i + 1];
            if (!share || m.inviteStatus !== "ACCEPTED") return null;
            return (
              <g key={m.shopId}>
                <line x1={borrowerPt.x} y1={borrowerPt.y} x2={to.x} y2={to.y} className="kf-chord-active" style={{ strokeWidth: 0.4 + (share / 10000) * 3 }} />
                <text x={(borrowerPt.x + to.x) / 2} y={(borrowerPt.y + to.y) / 2} className="kf-edge-label" textAnchor="middle">
                  {pctBps(share)} · {pctBps(m.latestBid?.rateBps)}
                </text>
              </g>
            );
          })}
        </svg>

        <div className="kf-pnode is-borrower" style={{ left: `${borrowerPt.x}%`, top: `${borrowerPt.y}%` }} title={`${r.borrower.shopName} · ${r.borrower.shopAddress}`}>
          <span className="kf-pnode-orb kf-tabular">{r.borrower.shopName.split(/\s+/).map((w) => w[0]).join("").slice(0, 2).toUpperCase()}</span>
          <span className="kf-pnode-caption">
            <strong className="kf-ellipsis">{r.borrower.shopName}</strong>
            <small>{t("Borrower", "ঋণগ্রহীতা")}</small>
          </span>
        </div>

        {r.members.map((m, i) => {
          const st = memberState(r, m, bn);
          return (
            <button
              key={m.shopId}
              type="button"
              className={`kf-pnode ${st.cls} ${selected?.shopId === m.shopId ? "is-selected" : ""}`}
              style={{ left: `${pts[i + 1].x}%`, top: `${pts[i + 1].y}%` }}
              onClick={() => setSel(m.shopId)}
              aria-pressed={selected?.shopId === m.shopId}
              aria-label={`${m.shopName} · ${st.label}`}
              title={`${m.shopName} · ${m.shopAddress}`}
              data-testid="group-member"
            >
              <span className="kf-pnode-orb kf-tabular">{m.shopName.split(/\s+/).map((w) => w[0]).join("").slice(0, 2).toUpperCase()}</span>
              <span className="kf-pnode-caption">
                <strong className="kf-ellipsis">{m.isYou ? t("You", "আপনি") : m.shopName}</strong>
                <small className="kf-tabular">{st.label}</small>
              </span>
            </button>
          );
        })}

        <div className={`kf-quorum-hub is-${r.status === "LOCKED" || r.status === "AGREED" || r.status === "DISBURSED" || r.status === "REPAID" ? "valid" : r.status === "NO_DEAL" || r.status === "DEFAULTED" ? "danger" : "neutral"}`} data-testid="group-hub">
          <span className="kf-hub-label">{t("Covered", "জামিন")}</span>
          <strong className="kf-hub-val kf-tabular">{c ? pctBps(c.covered_bps) : "—"}</strong>
          <span className="kf-hub-sub kf-tabular">
            {c?.weighted_rate_bps !== null && c?.weighted_rate_bps !== undefined
              ? `${pctBps(c.weighted_rate_bps)} / ${pctBps(r.totalRateBps)} ${c.weighted_rate_bps <= r.totalRateBps ? "✓" : "✗"}`
              : `${t("limit", "সীমা")} ${pctBps(r.totalRateBps)}`}
          </span>
          {r.status === "BIDDING" && <span className="kf-hub-sub kf-tabular">R{r.round} · {countdown(r.roundDeadline, now, bn)}</span>}
        </div>
      </div>

      <div className="kf-group-legend" aria-hidden="true">
        <span><i style={{ background: "var(--kf-accent)" }} />{t("Borrower", "ঋণগ্রহীতা")}</span>
        <span><i style={{ background: "var(--kf-peer)" }} />{t("Bid placed", "দর দিয়েছে")}</span>
        <span><i style={{ background: "var(--kf-line)" }} />{t("Invited / no bid", "আমন্ত্রিত / দর নেই")}</span>
        <span><i style={{ background: "var(--status-danger-border, #c0392b)" }} />{t("Declined / out", "রাজি নন / বাদ")}</span>
      </div>

      {selected && (
        <div className="kf-node-inspector" aria-live="polite" data-testid="member-inspector">
          <div className="kf-inspector-head">
            <div>
              <span className="kf-mono-id">{selected.shopAddress}</span>
              <h3>{selected.shopName}{selected.isYou ? ` · ${t("you", "আপনি")}` : ""}</h3>
            </div>
            <span className="kf-badge kf-badge--neutral">{memberState(r, selected, bn).label}</span>
          </div>
          <div className="kf-inspector-metrics">
            <div>
              <span>{t("Latest bid", "সর্বশেষ দর")}</span>
              <strong className="kf-tabular">{selected.latestBid ? `${pctBps(selected.latestBid.shareBps)} · ${pctBps(selected.latestBid.rateBps)}` : "—"}</strong>
            </div>
            <div>
              <span>{t("Amount at risk", "ঝুঁকিতে টাকা")}</span>
              <strong className="kf-tabular">{engine ? taka(engine.amount_bdt) : "—"}</strong>
            </div>
            <div>
              <span>{t("Fee at that rate", "ওই রেটে আয়")}</span>
              <strong className="kf-tabular kf-text-valid">{engine ? taka(engine.fee_bdt) : "—"}</strong>
            </div>
            <div>
              <span>{t("Signed terms", "শর্তে সই")}</span>
              <strong>{selected.consented ? t("Yes", "হ্যাঁ") : "—"}</strong>
            </div>
            <div>
              <span>{t("Solvency proof", "সক্ষমতার প্রমাণ")}</span>
              <strong className="kf-tabular">NOT_PRODUCED</strong>
            </div>
          </div>
          {selected.reputation && (
            <p className="kf-shoploan-muted kf-tabular" data-testid="member-reputation">{repLine(selected.reputation, bn)}</p>
          )}
          {selected.autoBid && <p className="kf-shoploan-muted">{t("Bids by an auto-bid rule they set.", "নিজের ঠিক করা স্বয়ংক্রিয় দরের নিয়মে দর দেন।")}</p>}
          {history.length > 0 && (
            <div className="kf-inspector-history">
              <span className="kf-meta-label">{t("Bid history", "দরের ইতিহাস")}</span>
              <ol>
                {history.map((b) => (
                  <li key={b.id} className="kf-tabular">
                    <span>R{b.round} · {b.status}{b.source === "AUTO" ? " · AUTO" : ""}</span>
                    <span>{pctBps(b.shareBps)} · {pctBps(b.rateBps)}</span>
                  </li>
                ))}
              </ol>
            </div>
          )}
          <p className="kf-shoploan-muted">
            {t("Amounts and fees are the rate engine's figures for the current bids.", "টাকা ও আয় বর্তমান দরের উপর রেট ইঞ্জিনের হিসাব।")}
          </p>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- bidding log

/** Autopilot acts are labelled as such: the shop named did not take them itself. */
function sentence(e: EventRow, r: LoanRequestView, bn: boolean): string {
  const s = eventSentence(e, r, bn);
  return (e.payload as { autopilot?: boolean })?.autopilot ? (bn ? `অটোপাইলট: ${s}` : `Autopilot: ${s}`) : s;
}

function eventSentence(e: EventRow, r: LoanRequestView, bn: boolean): string {
  const t = (en: string, bnText: string) => (bn ? bnText : en);
  const who = e.actorName ?? (e.actorKind === "RATE_ENGINE" ? t("Rate engine", "রেট ইঞ্জিন") : e.actorKind === "CLEARING" ? t("Clearing", "নিষ্পত্তি") : t("System", "সিস্টেম"));
  const p = e.payload as Record<string, unknown>;
  const nameOf = (id: unknown) => r.members.find((m) => m.shopId === id)?.shopName ?? String(id);
  const cl = p.clearing as Clearing | undefined;
  switch (e.type) {
    case "RATE_SET": return t(`Rate engine set the total rate to ${pctBps(p.total_rate_bps as number)} (band ${p.band})`, `রেট ইঞ্জিন মোট রেট ${pctBps(p.total_rate_bps as number)} ঠিক করেছে (ব্যান্ড ${p.band})`);
    case "INVITED": return t(`${who} asked ${nameOf(p.guarantor_id)} to guarantee`, `${who} ${nameOf(p.guarantor_id)}-কে জামিনের অনুরোধ করেছেন`);
    case "ACCEPTED": return t(`${who} agreed to join the group`, `${who} গ্রুপে যোগ দিতে রাজি`);
    case "DECLINED": return t(`${who} declined`, `${who} রাজি হননি`);
    case "INVITE_CANCELLED": return t(`${who} withdrew an invitation`, `${who} একটি আমন্ত্রণ তুলে নিয়েছেন`);
    case "BIDDING_OPENED": return t(`Bidding opened with ${p.members} neighbours`, `${p.members} জন প্রতিবেশী নিয়ে দর শুরু`);
    case "BID_PLACED": return t(`${who} bid ${pctBps(p.share_bps as number)} at ${pctBps(p.rate_bps as number)}`, `${who} ${pctBps(p.share_bps as number)} অংশে ${pctBps(p.rate_bps as number)} দর দিয়েছেন`);
    case "BID_EDITED": return t(`${who} changed the bid to ${pctBps(p.share_bps as number)} at ${pctBps(p.rate_bps as number)}`, `${who} দর বদলে ${pctBps(p.share_bps as number)} অংশে ${pctBps(p.rate_bps as number)} করেছেন`);
    case "BID_WITHDRAWN": return t(`${who} withdrew the bid`, `${who} দর তুলে নিয়েছেন`);
    case "ROUND_CLOSED": return t(`Round ${e.round} closed: covered ${pctBps(cl?.covered_bps)}, weighted ${pctBps(cl?.weighted_rate_bps)}`, `রাউন্ড ${e.round} শেষ: জামিন ${pctBps(cl?.covered_bps)}, গড় রেট ${pctBps(cl?.weighted_rate_bps)}`);
    case "DEFICIT": return t(`Round ${e.round}: ${pctBps((p.hint as { deficit_bps?: number })?.deficit_bps)} of the amount still needs a guarantor`, `রাউন্ড ${e.round}: আরও ${pctBps((p.hint as { deficit_bps?: number })?.deficit_bps)} অংশের জামিন দরকার`);
    case "REPRICE": {
      const h = p.hint as { excess_rate_bps?: number; ceiling_bps?: number | null } | undefined;
      const at = h?.ceiling_bps != null ? pctBps(h.ceiling_bps) : null;
      return t(
        `Round ${e.round}: the weighted rate is ${pctBps(h?.excess_rate_bps)} over the limit — lower your rates${at ? ` (bids at or under ${at} would clear)` : ""}`,
        `রাউন্ড ${e.round}: গড় রেট সীমার ${pctBps(h?.excess_rate_bps)} বেশি — রেট কমান${at ? ` (${at} বা কম দর হলে চুক্তি হবে)` : ""}`,
      );
    }
    case "LOCKED": return t(`Locked at ${pctBps(cl?.weighted_rate_bps)}: the borrower pays ${taka(cl?.borrower_interest_bdt ?? 0)} interest`, `${pctBps(cl?.weighted_rate_bps)} রেটে চূড়ান্ত: ঋণগ্রহীতা ${taka(cl?.borrower_interest_bdt ?? 0)} সুদ দেবেন`);
    case "NO_DEAL": return t("No deal after the last round", "শেষ রাউন্ডেও চুক্তি হয়নি");
    case "SIGNED": return t(`${who} signed the terms`, `${who} শর্তে সই করেছেন`);
    case "AGREED": return t("Everyone signed: agreed off-chain (no on-chain settlement)", "সবাই সই করেছেন: অফ-চেইনে চুক্তি (চেইনে নিষ্পত্তি হয়নি)");
    case "CANCELLED": return t(`${who} cancelled the request`, `${who} অনুরোধ বাতিল করেছেন`);
    case "EXPIRED": return t("The request expired", "অনুরোধের মেয়াদ শেষ");
    case "AUTO_BID": return t(`${who}'s auto-bid rule bid ${pctBps(p.share_bps as number)} at ${pctBps(p.rate_bps as number)}`, `${who}-এর স্বয়ংক্রিয় নিয়মে ${pctBps(p.share_bps as number)} অংশে ${pctBps(p.rate_bps as number)} দর`);
    case "APPEALED": return t(`${who} asked again: “${p.note}”`, `${who} আবার চেয়েছেন: “${p.note}”`);
    case "APPEAL_OF": return t(`${who} asked again after an earlier request ended: “${p.note}”`, `${who} আগের অনুরোধ শেষে আবার চেয়েছেন: “${p.note}”`);
    case "DISBURSED": return t(`${who} released ${taka(p.amount_bdt as number)} to supplier ${p.supplier_id} (test ledger)`, `${who} পাইকার ${p.supplier_id}-কে ${taka(p.amount_bdt as number)} ছাড় দিয়েছেন (টেস্ট লেজার)`);
    case "REPAYMENT": return t(`${who} repaid ${taka(p.amount_bdt as number)} · ${taka(p.outstanding_bdt as number)} still owed`, `${who} ${taka(p.amount_bdt as number)} কিস্তি দিয়েছেন · বাকি ${taka(p.outstanding_bdt as number)}`);
    case "REPAID": return t("Repaid in full: every guarantor earned their fee", "সম্পূর্ণ পরিশোধ: প্রত্যেক জামিনদার নিজের আয় পেয়েছেন");
    case "DEFAULTED": return t(`Defaulted after the ${p.grace_days}-day grace: ${taka(p.principal_outstanding_bdt as number)} principal unpaid`, `${p.grace_days} দিনের গ্রেসের পর খেলাপি: ${taka(p.principal_outstanding_bdt as number)} আসল বাকি`);
    default: return `${who} · ${e.type}`;
  }
}

function BidLog({ r, bn, onChanged }: { r: LoanRequestView; bn: boolean; onChanged: (v: LoanRequestView) => void }) {
  const t = (en: string, bnText: string) => (bn ? bnText : en);
  const [roundFilter, setRoundFilter] = useState<number | "ALL">("ALL");
  const [shopFilter, setShopFilter] = useState("ALL");

  // The engine's figures for each bid, from every round's clearing (the log keeps them as returned).
  const engineByBid = useMemo(() => {
    const map = new Map<string, EngineBid>();
    const add = (c?: Clearing | null) => c?.bids.forEach((b) => map.set(b.bid_id, b));
    r.events.forEach((e) => add((e.payload as { clearing?: Clearing }).clearing));
    add(r.clearing);
    return map;
  }, [r]);
  const rounds = Array.from(new Set(r.bids.map((b) => b.round))).sort((a, b) => a - b);
  const events = r.events.filter(
    (e) => (roundFilter === "ALL" || e.round === roundFilter) && (shopFilter === "ALL" || e.actorShopId === shopFilter),
  );
  const c = r.clearing;

  const download = (name: string, type: string, body: string) => {
    const url = URL.createObjectURL(new Blob([body], { type }));
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };
  const exportCsv = () => {
    const esc = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const rows = [["round", "shop", "share_bps", "rate_bps", "status", "placed_at", "engine_amount_bdt", "engine_fee_bdt"],
      ...r.bids.map((b) => [b.round, b.shopName, b.shareBps, b.rateBps, b.status, b.createdAt, engineByBid.get(b.id)?.amount_bdt ?? "", engineByBid.get(b.id)?.fee_bdt ?? ""])];
    download(`kendrafi-bids-${r.id}.csv`, "text/csv;charset=utf-8", rows.map((x) => x.map(esc).join(",")).join("\n"));
  };

  return (
    <div className="kf-bidlog" data-testid="bid-log">
      <section className="kf-room-rate" aria-label={t("Rate engine", "রেট ইঞ্জিন")}>
        <div className="kf-cnp-toolbar">
          <span className="kf-meta-label">{t("Rule-based total rate", "নিয়মভিত্তিক মোট রেট")} · {r.rateEngineVersion}</span>
          <span className="kf-badge kf-badge--accent kf-tabular">{pctBps(r.totalRateBps)} · {r.rateBand}</span>
        </div>
        <ul className="kf-room-reasons">{r.rateReasons.map((x) => <li key={x}>{x}</li>)}</ul>
        <p className="kf-shoploan-muted">
          {t(
            "Each guarantor earns their own rate on their own share for the whole term; the borrower pays the share-weighted average, which must not exceed the total rate.",
            "প্রত্যেক জামিনদার নিজের অংশে নিজের রেট পান (পুরো মেয়াদে); ঋণগ্রহীতা অংশ-অনুপাতে গড় রেট দেন, যা মোট রেটের বেশি হতে পারবে না।",
          )}
        </p>
        <p className="kf-shoploan-muted" data-testid="fair-split-rule">
          {t(
            `If round ${r.rules.max_rounds} still does not fit, the engine settles it: short cover grows every share pro rata to 100% (max ${pctBps(r.rules.single_guarantor_cap_bps)} each), and one rate ceiling is set so the average meets the limit — bids under it keep their rate, bids above are paid it. Everyone then signs the settled terms.`,
            `রাউন্ড ${r.rules.max_rounds}-এও না মিললে ইঞ্জিন নিজেই মিলিয়ে দেবে: জামিন কম থাকলে সবার অংশ একই অনুপাতে বেড়ে ১০০% হবে (প্রত্যেকে সর্বোচ্চ ${pctBps(r.rules.single_guarantor_cap_bps)}), আর একটি রেট-সীমা বসবে যাতে গড় রেট সীমার মধ্যে থাকে — তার নিচের দর অপরিবর্তিত, ওপরের দর সেই সীমায় নামবে। তারপর সবাই চূড়ান্ত শর্তে সই করবেন।`,
          )}
        </p>
      </section>

      {c && (
        <div className="kf-bidlog-stats" role="list" data-testid="clearing-totals">
          <div role="listitem"><span>{t("Covered", "জামিন")}</span><strong className="kf-tabular">{pctBps(c.covered_bps)} {c.covered_bps >= 10000 ? "✓" : "✗"}</strong></div>
          <div role="listitem"><span>{t("Weighted rate", "গড় রেট")}</span><strong className="kf-tabular">{pctBps(c.weighted_rate_bps)} {c.weighted_rate_bps !== null && c.weighted_rate_bps <= c.total_rate_bps ? "✓" : "✗"}</strong></div>
          <div role="listitem"><span>{t("Borrower pays", "ঋণগ্রহীতা দেবেন")}</span><strong className="kf-tabular">{taka(c.borrower_interest_bdt)}</strong></div>
          <div role="listitem"><span>{t("Engine verdict", "ইঞ্জিনের রায়")}</span><strong>{c.status}</strong></div>
        </div>
      )}

      {c?.method === "FAIR_SPLIT" && c.adjustment && (
        <p className="kf-shoploan-muted" role="note" data-testid="fair-split-note">
          {c.adjustment.shares_scaled_from_bps != null && t(
            `Fair split: the bids covered ${pctBps(c.adjustment.shares_scaled_from_bps)}, so every share grew pro rata to 100%. `,
            `ন্যায্য ভাগ: দরে ${pctBps(c.adjustment.shares_scaled_from_bps)} জামিন ছিল, তাই সবার অংশ একই অনুপাতে বেড়ে ১০০% হয়েছে। `,
          )}
          {c.adjustment.rate_ceiling_bps != null && t(
            `Fair split: rates were capped at ${pctBps(c.adjustment.rate_ceiling_bps)} so the average fits the ${pctBps(c.total_rate_bps)} limit; bids under it keep their own rate.`,
            `ন্যায্য ভাগ: গড় রেট ${pctBps(c.total_rate_bps)} সীমায় রাখতে রেট ${pctBps(c.adjustment.rate_ceiling_bps)}-এ বেঁধে দেওয়া হয়েছে; এর নিচের দর অপরিবর্তিত।`,
          )}
        </p>
      )}

      {r.role === "MEMBER" && r.status === "BIDDING" && <BidForm r={r} bn={bn} onChanged={onChanged} />}
      {r.role === "MEMBER" && (r.status === "INVITING" || r.status === "BIDDING") && <AutoBidForm r={r} bn={bn} onChanged={onChanged} />}

      {rounds.map((round) => (
        <table key={round} className="kf-table" aria-label={`${t("Round", "রাউন্ড")} ${round}`}>
          <caption className="kf-meta-label">{t("Round", "রাউন্ড")} {round}</caption>
          <thead>
            <tr>
              <th scope="col">{t("Shop", "দোকান")}</th>
              <th scope="col">{t("Share", "অংশ")}</th>
              <th scope="col">{t("Rate", "রেট")}</th>
              <th scope="col">{t("Amount", "টাকা")}</th>
              <th scope="col">{t("Fee", "আয়")}</th>
              <th scope="col">{t("Weighted", "গড়ে অবদান")}</th>
              <th scope="col">{t("Status", "অবস্থা")}</th>
            </tr>
          </thead>
          <tbody>
            {r.bids.filter((b) => b.round === round).map((b) => {
              const e = engineByBid.get(b.id);
              return (
                <tr key={b.id} data-testid="bid-row">
                  <td>{b.shopName}{b.source === "AUTO" && <span className="kf-badge kf-badge--neutral kf-auto-tag" title={t("Placed by the member's auto-bid rule", "সদস্যের স্বয়ংক্রিয় দরের নিয়মে")}> AUTO</span>}</td>
                  <td className="kf-tabular">{pctBps(b.shareBps)}{e?.accepted && e.accepted_share_bps !== b.shareBps && <> → <strong>{pctBps(e.accepted_share_bps)}</strong></>}</td>
                  <td className="kf-tabular">{pctBps(b.rateBps)}{e?.accepted && e.rate_bps !== b.rateBps && <> → <strong>{pctBps(e.rate_bps)}</strong></>}</td>
                  <td className="kf-tabular">{e ? taka(e.amount_bdt) : "—"}</td>
                  <td className="kf-tabular">{e ? taka(e.fee_bdt) : "—"}</td>
                  <td className="kf-tabular">{e ? pctBps(e.weighted_contribution_bps) : "—"}</td>
                  <td>{b.status}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      ))}

      <div className="kf-bidlog-filters">
        <label>
          <span className="kf-meta-label">{t("Round", "রাউন্ড")}</span>
          <select className="kf-custom-input" value={String(roundFilter)} aria-label={t("Filter by round", "রাউন্ড দিয়ে ছাঁকুন")}
            onChange={(e) => setRoundFilter(e.target.value === "ALL" ? "ALL" : Number(e.target.value))}>
            <option value="ALL">{t("All rounds", "সব রাউন্ড")}</option>
            {Array.from(new Set(r.events.map((e) => e.round))).sort().map((x) => <option key={x} value={x}>{x === 0 ? t("Invites", "আমন্ত্রণ") : `R${x}`}</option>)}
          </select>
        </label>
        <label>
          <span className="kf-meta-label">{t("Shop", "দোকান")}</span>
          <select className="kf-custom-input" value={shopFilter} aria-label={t("Filter by shop", "দোকান দিয়ে ছাঁকুন")} onChange={(e) => setShopFilter(e.target.value)}>
            <option value="ALL">{t("Everyone", "সবাই")}</option>
            <option value={r.borrower.shopId}>{r.borrower.shopName}</option>
            {r.members.map((m) => <option key={m.shopId} value={m.shopId}>{m.shopName}</option>)}
          </select>
        </label>
        <div className="kf-bidlog-export">
          <button type="button" className="kf-btn kf-btn--secondary kf-btn--sm" onClick={exportCsv}>CSV</button>
          <button type="button" className="kf-btn kf-btn--secondary kf-btn--sm"
            onClick={() => download(`kendrafi-bidding-${r.id}.json`, "application/json", JSON.stringify({ request: r.id, bids: r.bids, events: r.events }, null, 2))}>
            JSON
          </button>
        </div>
      </div>

      <ol className="kf-room-timeline" aria-label={t("Bidding timeline", "দরের সময়রেখা")}>
        {events.slice().reverse().map((e) => (
          <li key={e.id} data-testid="bid-event" data-type={e.type}>
            <span className="kf-mono-id kf-tabular">{e.round === 0 ? "—" : `R${e.round}`} · {new Date(e.createdAt).toLocaleString(bn ? "bn-BD" : "en-GB", { dateStyle: "short", timeStyle: "short" })}</span>
            <span>{sentence(e, r, bn)}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}

function BidForm({ r, bn, onChanged }: { r: LoanRequestView; bn: boolean; onChanged: (v: LoanRequestView) => void }) {
  const t = (en: string, bnText: string) => (bn ? bnText : en);
  const me = r.members.find((m) => m.isYou);
  const [share, setShare] = useState(me?.latestBid?.shareBps ?? Math.min(r.rules.single_guarantor_cap_bps, 3000));
  const [rate, setRate] = useState(me?.latestBid?.rateBps ?? r.totalRateBps);
  const [preview, setPreview] = useState<Clearing | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  // Live preview from the engine (dry run): what the group looks like with this bid. Nothing is stored.
  useEffect(() => {
    const ctl = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const res = await fetch(`/api/loan-requests/${r.id}/bids?dry_run=1`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ share_bps: share, rate_bps: rate }),
          signal: ctl.signal,
        });
        const json = await res.json().catch(() => null);
        setPreview(res.ok ? json.preview : null);
      } catch {
        /* aborted or offline: keep the last preview */
      }
    }, 400);
    return () => {
      ctl.abort();
      window.clearTimeout(timer);
    };
  }, [r.id, share, rate]);

  const mine = preview?.bids.find((b) => b.bid_id === "preview");
  const submit = async () => {
    setBusy(true);
    setErr(null);
    const { ok, json } = await post(`/api/loan-requests/${r.id}/bids`, { share_bps: share, rate_bps: rate });
    if (ok) onChanged(json.request);
    else setErr(String(json?.error ?? "error"));
    setBusy(false);
  };
  const withdraw = async () => {
    setBusy(true);
    setErr(null);
    const { ok, json } = await post(`/api/loan-requests/${r.id}/bids`, null, "DELETE");
    if (ok) onChanged(json.request);
    else setErr(String(json?.error ?? "error"));
    setBusy(false);
  };

  return (
    <section className="kf-room-bidform" aria-label={t("Your bid", "আপনার দর")} data-testid="bid-form">
      <div className="kf-cnp-toolbar">
        <span className="kf-meta-label">{t(`Your bid · round ${r.round}`, `আপনার দর · রাউন্ড ${r.round}`)}</span>
        {me?.bidThisRound && <span className="kf-badge kf-badge--valid">{t("Bid placed — you can still change it", "দর দেওয়া হয়েছে — এখনো বদলাতে পারেন")}</span>}
      </div>
      <div className="kf-shoploan-grid">
        <label className="kf-shoploan-field">
          <span>{t("Share of the amount", "টাকার অংশ")} <strong className="kf-tabular">{pctBps(share)}</strong></span>
          <input type="range" aria-label="Share of the amount" min={r.rules.min_share_bps} max={r.rules.single_guarantor_cap_bps} step={100}
            value={share} onChange={(e) => setShare(Number(e.target.value))} />
          <small className="kf-shoploan-muted kf-tabular">{pctBps(r.rules.min_share_bps)} – {pctBps(r.rules.single_guarantor_cap_bps)}</small>
        </label>
        <label className="kf-shoploan-field">
          <span>{t("Your rate", "আপনার রেট")} <strong className="kf-tabular">{pctBps(rate)}</strong></span>
          <input type="range" aria-label="Your rate" min={0} max={r.rules.max_bid_rate_bps} step={25}
            value={rate} onChange={(e) => setRate(Number(e.target.value))} />
          <small className="kf-shoploan-muted kf-tabular">0.00% – {pctBps(r.rules.max_bid_rate_bps)} · {t("group limit", "গ্রুপ সীমা")} {pctBps(r.totalRateBps)}</small>
        </label>
      </div>
      <div className="kf-bidlog-stats" role="list" aria-live="polite" data-testid="bid-preview">
        <div role="listitem"><span>{t("You guarantee", "আপনার জামিন")}</span><strong className="kf-tabular">{mine ? taka(mine.amount_bdt) : "—"}</strong></div>
        <div role="listitem"><span>{t("You earn", "আপনার আয়")}</span><strong className="kf-tabular kf-text-valid">{mine ? taka(mine.fee_bdt) : "—"}</strong></div>
        <div role="listitem"><span>{t("Group would cover", "গ্রুপের জামিন হবে")}</span><strong className="kf-tabular">{preview ? pctBps(preview.covered_bps) : "—"}</strong></div>
        <div role="listitem"><span>{t("Group weighted rate", "গ্রুপের গড় রেট")}</span><strong className="kf-tabular">{preview ? `${pctBps(preview.weighted_rate_bps)} ${preview.status === "LOCKED" ? "✓" : ""}` : "—"}</strong></div>
      </div>
      {mine && !mine.accepted && (
        <p className="kf-shoploan-muted">{t("With this rate your bid would not be needed: cheaper bids already cover the amount.", "এই রেটে আপনার দর লাগবে না: কম রেটের দরেই পুরো টাকা হয়ে যায়।")}</p>
      )}
      {err && <p className="kf-shoploan-error" role="alert">{err}</p>}
      <div className="kf-shoploan-actions">
        {me?.latestBid && (
          <button type="button" className="kf-btn kf-btn--secondary kf-btn--sm" disabled={busy} onClick={() => void withdraw()}>
            {t("Withdraw my bid", "দর তুলে নিন")}
          </button>
        )}
        <button type="button" className="kf-btn kf-btn--primary kf-btn--sm" disabled={busy} onClick={() => void submit()} data-testid="place-bid">
          <Icon name="check" size={15} />
          <span>{me?.bidThisRound ? t("Update my bid", "দর বদলান") : t("Place my bid", "দর দিন")}</span>
        </button>
      </div>
    </section>
  );
}

// ---------------------------------------------------------------- auto-bid rule

function AutoBidForm({ r, bn, onChanged }: { r: LoanRequestView; bn: boolean; onChanged: (v: LoanRequestView) => void }) {
  const t = (en: string, bnText: string) => (bn ? bnText : en);
  const rule = r.myAutoBid;
  const [share, setShare] = useState(rule?.maxShareBps ?? Math.min(r.rules.single_guarantor_cap_bps, 3000));
  const [rate, setRate] = useState(rule?.minRateBps ?? r.totalRateBps);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const on = !!rule?.active;
  const save = async (method: "PUT" | "DELETE") => {
    setBusy(true);
    setErr(null);
    const res = await fetch(`/api/loan-requests/${r.id}/auto-bid`, {
      method,
      headers: { "Content-Type": "application/json" },
      body: method === "PUT" ? JSON.stringify({ share_bps: share, rate_bps: rate }) : undefined,
    });
    const json = await res.json().catch(() => null);
    if (res.ok) onChanged(json.request);
    else setErr(String(json?.error ?? res.status));
    setBusy(false);
  };
  return (
    <details className="kf-room-bidform" open={on} data-testid="auto-bid">
      <summary className="kf-meta-label">
        {t("Auto-bid rule", "স্বয়ংক্রিয় দর")} · {on ? t(`on: ${pctBps(rule!.maxShareBps)} at ${pctBps(rule!.minRateBps)}`, `চালু: ${pctBps(rule!.maxShareBps)} অংশে ${pctBps(rule!.minRateBps)}`) : t("off", "বন্ধ")}
      </summary>
      <p className="kf-shoploan-muted">
        {t("In every round you have not bid yourself, the system bids this share at this rate for you. Each one is marked AUTO in the log; a bid you type always replaces it.",
          "যে রাউন্ডে আপনি নিজে দর দেননি, সেখানে সিস্টেম আপনার হয়ে এই অংশে এই রেটে দর দেবে। লগে প্রতিটি AUTO চিহ্নিত থাকে; নিজে দর দিলে সেটাই থাকবে।")}
      </p>
      <div className="kf-shoploan-grid">
        <label className="kf-shoploan-field">
          <span>{t("Share", "অংশ")} <strong className="kf-tabular">{pctBps(share)}</strong></span>
          <input type="range" aria-label="Auto-bid share" min={r.rules.min_share_bps} max={r.rules.single_guarantor_cap_bps} step={100} value={share} onChange={(e) => setShare(Number(e.target.value))} />
        </label>
        <label className="kf-shoploan-field">
          <span>{t("Rate", "রেট")} <strong className="kf-tabular">{pctBps(rate)}</strong></span>
          <input type="range" aria-label="Auto-bid rate" min={0} max={r.rules.max_bid_rate_bps} step={25} value={rate} onChange={(e) => setRate(Number(e.target.value))} />
        </label>
      </div>
      {err && <p className="kf-shoploan-error" role="alert">{err}</p>}
      <div className="kf-shoploan-actions">
        {on && <button type="button" className="kf-btn kf-btn--secondary kf-btn--sm" disabled={busy} onClick={() => void save("DELETE")}>{t("Turn off", "বন্ধ করুন")}</button>}
        <button type="button" className="kf-btn kf-btn--primary kf-btn--sm" disabled={busy} onClick={() => void save("PUT")} data-testid="save-auto-bid">
          {on ? t("Update rule", "নিয়ম বদলান") : t("Turn on auto-bid", "স্বয়ংক্রিয় দর চালু করুন")}
        </button>
      </div>
    </details>
  );
}

// ---------------------------------------------------------------- ask again after NO_DEAL / EXPIRED

const APPEAL_ERRORS: Record<string, { en: string; bn: string }> = {
  invalid_appeal_note: { en: "Say in 10–500 characters what changed.", bn: "১০–৫০০ অক্ষরে লিখুন কী বদলেছে।" },
  open_request_exists: { en: "You already have an open request.", bn: "আপনার একটি অনুরোধ এখনো খোলা আছে।" },
  NOT_ELIGIBLE: { en: "The rate engine cannot price this amount and tenor.", bn: "এই পরিমাণ ও মেয়াদে রেট ইঞ্জিন রেট দিতে পারছে না।" },
  INVOICE_ALREADY_FINANCED: { en: "This invoice has already been financed.", bn: "এই ইনভয়েসে ইতিমধ্যে ঋণ হয়েছে।" },
  guarantor_not_available: { en: "One of these neighbours is no longer available.", bn: "এদের একজন আর পাওয়া যাচ্ছে না।" },
  invalid_guarantors: { en: "Pick 2 to 4 neighbours.", bn: "২ থেকে ৪ জন প্রতিবেশী বাছুন।" },
};

function AppealForm({ r, bn, onAppealed }: { r: LoanRequestView; bn: boolean; onAppealed: (v: LoanRequestView) => void }) {
  const t = (en: string, bnText: string) => (bn ? bnText : en);
  const previous = r.members.filter((m) => m.inviteStatus === "ACCEPTED").map((m) => m.shopId);
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState("");
  const [amount, setAmount] = useState(String(r.amountBdt));
  const [tenor, setTenor] = useState(String(r.tenorDays));
  const [picked, setPicked] = useState<string[]>(previous.length >= r.rules.min_guarantors ? previous : r.members.map((m) => m.shopId).slice(0, r.rules.max_guarantors));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const submit = async () => {
    setBusy(true);
    setErr(null);
    const { ok, json } = await post(`/api/loan-requests/${r.id}`, {
      action: "appeal", note, amount_bdt: Number(amount), tenor_days: Number(tenor), guarantor_ids: picked,
    });
    if (ok) onAppealed(json.request);
    else setErr(String(json?.error ?? "error"));
    setBusy(false);
  };
  if (!open) {
    return (
      <div className="kf-shoploan-actions">
        <button type="button" className="kf-btn kf-btn--primary kf-btn--sm" onClick={() => setOpen(true)} data-testid="appeal-open">
          <Icon name="refresh" size={15} />
          <span>{t("Ask again with changes", "বদলে আবার চান")}</span>
        </button>
      </div>
    );
  }
  return (
    <section className="kf-room-consent" data-testid="appeal-form">
      <strong>{t("Ask the group again", "গ্রুপকে আবার বলুন")}</strong>
      <p className="kf-shoploan-muted">{t("A new request on the same invoice: the engine prices it again and the neighbours get a fresh invite. Both requests stay in the log.",
        "একই ইনভয়েসে নতুন অনুরোধ: ইঞ্জিন আবার রেট ঠিক করবে আর প্রতিবেশীরা নতুন আমন্ত্রণ পাবেন। দুটো অনুরোধই লগে থাকবে।")}</p>
      <label className="kf-shoploan-field">
        <span>{t("What changed? (10–500 characters)", "কী বদলেছে? (১০–৫০০ অক্ষর)")}</span>
        <textarea className="kf-custom-input" rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
      </label>
      <div className="kf-shoploan-grid">
        <label className="kf-shoploan-field">
          <span>{t("Amount (৳)", "পরিমাণ (৳)")}</span>
          <input className="kf-custom-input" type="number" min={1000} max={500000} step={100} value={amount} onChange={(e) => setAmount(e.target.value)} />
        </label>
        <label className="kf-shoploan-field">
          <span>{t("Days", "দিন")}</span>
          <input className="kf-custom-input" type="number" min={7} max={90} value={tenor} onChange={(e) => setTenor(e.target.value)} />
        </label>
      </div>
      <fieldset className="kf-shoploan-field">
        <legend>{t("Neighbours to ask", "যাঁদের বলবেন")}</legend>
        {r.members.map((m) => (
          <label key={m.shopId} className="kf-check-row">
            <input type="checkbox" checked={picked.includes(m.shopId)}
              onChange={(e) => setPicked((p) => (e.target.checked ? [...p, m.shopId] : p.filter((x) => x !== m.shopId)))} />
            <span>{m.shopName} <small className="kf-shoploan-muted">({m.inviteStatus})</small></span>
          </label>
        ))}
      </fieldset>
      {err && <p className="kf-shoploan-error" role="alert">{bn ? APPEAL_ERRORS[err]?.bn ?? err : APPEAL_ERRORS[err]?.en ?? err}</p>}
      <div className="kf-shoploan-actions">
        <button type="button" className="kf-btn kf-btn--secondary kf-btn--sm" disabled={busy} onClick={() => setOpen(false)}>{t("Back", "ফিরে যান")}</button>
        <button type="button" className="kf-btn kf-btn--primary kf-btn--sm" disabled={busy || note.trim().length < 10 || picked.length < r.rules.min_guarantors}
          onClick={() => void submit()} data-testid="appeal-submit">
          {t("Send the new request", "নতুন অনুরোধ পাঠান")}
        </button>
      </div>
    </section>
  );
}

// ---------------------------------------------------------------- privacy check

function PrivacyPanel({ r, bn }: { r: LoanRequestView; bn: boolean }) {
  const t = (en: string, bnText: string) => (bn ? bnText : en);
  const yes = "✓";
  const no = "✗";
  const rows: [string, string, string, string][] = [
    [t("Borrower's raw sales statement", "ঋণগ্রহীতার আসল বিক্রির হিসাব"), yes, `${no} (${t("DSCR band only", "শুধু DSCR ব্যান্ড")})`, no],
    [t("Engine total rate + reasons", "ইঞ্জিনের মোট রেট ও কারণ"), yes, yes, no],
    [t("Each bid (share, rate)", "প্রতিটি দর (অংশ, রেট)"), yes, yes, no],
    [t("A guarantor's cash balance", "জামিনদারের নগদ টাকা"), no, t("own only", "শুধু নিজের"), no],
    [t("Solvency proof result", "সক্ষমতা প্রমাণের ফল"), yes, yes, no],
  ];
  return (
    <div className="kf-tab-panel" data-testid="privacy-panel">
      <table className="kf-table" aria-label={t("Who sees what", "কে কী দেখে")}>
        <thead>
          <tr>
            <th scope="col">{t("Data", "তথ্য")}</th>
            <th scope="col">{t("Borrower", "ঋণগ্রহীতা")}</th>
            <th scope="col">{t("Guarantors in group", "গ্রুপের জামিনদার")}</th>
            <th scope="col">{t("Other shops", "অন্য দোকান")}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row[0]}>{row.map((cell, i) => (i === 0 ? <th key={i} scope="row">{cell}</th> : <td key={i}>{cell}</td>))}</tr>
          ))}
        </tbody>
      </table>
      <p className="kf-shoploan-muted">
        {t("The server keeps the statement and serves this request only to the borrower and its group; any other shop gets \"not found\".",
          "সার্ভার হিসাব রাখে এবং এই অনুরোধ শুধু ঋণগ্রহীতা ও গ্রুপকে দেখায়; অন্য দোকান \"পাওয়া যায়নি\" পায়।")}
      </p>

      <dl className="kf-kv-list">
        <div><dt>{t("Borrower DSCR band (from the rate engine)", "ঋণগ্রহীতার DSCR ব্যান্ড (রেট ইঞ্জিন)")}</dt><dd className="kf-tabular">{r.rateBand}</dd></div>
        <div><dt>{t("Evidence fingerprint", "প্রমাণের ফিঙ্গারপ্রিন্ট")}</dt><dd className="kf-tabular" title={r.rateInputsHash}>{r.rateInputsHash.slice(0, 18)}…</dd></div>
        <div><dt>{t("On-chain settlement", "চেইনে নিষ্পত্তি")}</dt><dd className="kf-tabular">{r.settlement}</dd></div>
        {r.termsHash && <div><dt>{t("Signed terms hash", "সই করা শর্তের হ্যাশ")}</dt><dd className="kf-tabular" title={r.termsHash}>{r.termsHash.slice(0, 18)}…</dd></div>}
      </dl>

      <table className="kf-table" aria-label={t("Solvency proofs", "সক্ষমতার প্রমাণ")}>
        <caption className="kf-meta-label">{t("Can each guarantor cover their share?", "প্রত্যেক জামিনদার কি নিজের অংশ দিতে পারবেন?")}</caption>
        <thead><tr><th scope="col">{t("Shop", "দোকান")}</th><th scope="col">{t("Proof", "প্রমাণ")}</th></tr></thead>
        <tbody>
          {r.members.filter((m) => m.inviteStatus === "ACCEPTED").map((m) => (
            <tr key={m.shopId}><td>{m.shopName}</td><td className="kf-tabular">NOT_PRODUCED</td></tr>
          ))}
        </tbody>
      </table>
      <p className="kf-shoploan-muted">
        {t("No proof is shown until a shop's balance can be committed to the zero-knowledge range proof; nothing here is a sample ✓.",
          "দোকানের ব্যালান্স জিরো-নলেজ প্রমাণে না যাওয়া পর্যন্ত কোনো প্রমাণ দেখানো হয় না; এখানে কোনো নমুনা ✓ নেই।")}
      </p>

      <table className="kf-table" aria-label={t("Access log", "দেখার লগ")}>
        <caption className="kf-meta-label">{t("Who opened this request", "কে এই অনুরোধ দেখেছেন")}</caption>
        <thead><tr><th scope="col">{t("Shop", "দোকান")}</th><th scope="col">{t("Times", "বার")}</th><th scope="col">{t("Last", "শেষ")}</th></tr></thead>
        <tbody>
          {r.views.map((v) => (
            <tr key={v.shopId}>
              <td>{v.shopName}</td>
              <td className="kf-tabular">{v.viewCount}</td>
              <td className="kf-tabular">{new Date(v.lastViewedAt).toLocaleString(bn ? "bn-BD" : "en-GB", { dateStyle: "short", timeStyle: "short" })}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
