"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Icon } from "@/components/Icons";
import { loadErrorText, useLoanRequests } from "@/components/PeerBiddingRoom";
import type { UiLang } from "@/data/kendraData";

// ---------------------------------------------------------------- API shape (src/lib/loan-settlement.ts settlementView)

type Gate = { key: string; en: string; bn: string; ok: boolean; detail: string };
type Plan = {
  version: string;
  principal_bdt: number;
  interest_bdt: number;
  gross_bdt: number;
  paid_bdt: number;
  outstanding_bdt: number;
  principal_repaid_bdt: number;
  interest_paid_bdt: number;
  principal_outstanding_bdt: number;
  installment_count: number;
  installment: { amount_bdt: number; principal_bdt: number; fees_bdt: number[] };
  guarantors: { guarantor_id: string; accepted_share_bps: number; fee_bdt: number; fee_earned_bdt: number; fee_pending_bdt: number; at_risk_bdt: number }[];
  schedule: { rows: { n: number; amount_bdt: number; due_at: number | null; status: string; outstanding_bdt?: number }[]; next_due_bdt: number; next_due_at: number | null };
  default_preview: { after_installments: number; paid_bdt: number; principal_outstanding_bdt: number; at_risk_bdt: number[] }[];
  standing: "CURRENT" | "LATE" | "DEFAULT" | "REPAID";
  arrears_bdt: number;
  due_at: number | null;
  grace_days: number;
  grace_ends_at: number | null;
};
type Settlement = {
  loanRequestId: string;
  status: string;
  mode: "SANDBOX_LEDGER";
  modeMeaning: string;
  graceDays: number;
  termsHash: string | null;
  amountBdt: number;
  tenorDays: number;
  supplierId: string;
  gates: Gate[];
  gatesFrom: "LIVE" | "AT_PAYOUT" | "NONE";
  supplier: { supplier_id: string; name: string; wallet: string } | null;
  canRelease: boolean;
  canRepay: boolean;
  disbursement: { amountBdt: number; supplierName: string; payeeWallet: string; receiptHash: string; releasedBy: string; createdAt: string } | null;
  repayments: { id: string; amountBdt: number; receiptHash: string; split: { amount_bdt: number; principal_bdt: number; fees_bdt: number[] } | null; createdAt: string }[];
  disbursedAt: string | null;
  graceEndsAt: string | null;
  guarantorNames: Record<string, string>;
  plan: Plan | null;
  planError: string | null;
  demo: boolean;
  defaultRules: { fineBps: number; meaning: string };
  default: DefaultInfo | null;
  reschedule: Reschedule | null;
};
/** ADR-0009 flexible loan (src/lib/loan-reschedule.ts rescheduleView). */
type Reschedule = {
  rules: { max_per_loan: number; min_extra_days: number; max_extra_days: number; vote_hours: number };
  rescheduledCount: number;
  originalTenorDays: number | null;
  canRequest: boolean;
  canVote: boolean;
  latest: {
    id: string; status: "PENDING" | "APPROVED" | "REJECTED" | "EXPIRED"; extraDays: number; reason: string; voteDeadline: string; decidedAt: string | null;
    votes: { guarantorId: string; name: string; isYou: boolean; vote: "YES" | "NO" | null; note: string | null }[];
  } | null;
};
/** A DEFAULTED event as the server shows it: the engine's guarantee call and fine (src/lib/loan-settlement.ts). */
export type DefaultInfo = {
  at: string;
  demo: boolean;
  evaluatedAsOf: string | null;
  outstandingBdt: number;
  settlement: {
    fine_bps: number;
    outstanding_bdt: number;
    principal_outstanding_bdt: number;
    called_bdt: number;
    collected_bdt: number;
    shortfall_bdt: number;
    fine: { fine_bdt: number; collected_bdt: number; unpaid_bdt: number };
    guarantors: { guarantor_id: string; name: string; accepted_share_bps: number; called_bdt: number; collected_bdt: number; shortfall_bdt: number; fee_lost_bdt: number; fine_share_bdt: number }[];
  } | null;
};

// ---------------------------------------------------------------- formatting only (every figure is the engine's)

export const taka = (n: number) => `৳${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const pctBps = (bps: number) => `${(bps / 100).toFixed(2)}%`;
const day = (s: number | string | null, bn: boolean) =>
  s === null ? "—" : new Date(typeof s === "number" ? s * 1000 : s).toLocaleDateString(bn ? "bn-BD" : "en-GB", { day: "numeric", month: "short", year: "numeric" });
const SHOWN = new Set(["LOCKED", "AGREED", "DISBURSED", "REPAID", "DEFAULTED"]);

const STANDING: Record<Plan["standing"], { en: string; bn: string; tone: string }> = {
  CURRENT: { en: "On schedule", bn: "সময়মতো", tone: "valid" },
  LATE: { en: "Behind schedule", bn: "পিছিয়ে আছে", tone: "warn" },
  DEFAULT: { en: "Past grace · default", bn: "গ্রেসের পর · খেলাপি", tone: "danger" },
  REPAID: { en: "Repaid in full", bn: "সম্পূর্ণ পরিশোধিত", tone: "valid" },
};

export function download(name: string, text: string, type: string) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

/** A receipt or terms hash, shortened, with a copy button (the full value is in the title and the clipboard). */
export function CopyHash({ value, bn, chars = 14 }: { value: string; bn: boolean; chars?: number }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard blocked (insecure origin): the full hash stays selectable in the title.
    }
  };
  return (
    <span className="kf-hash">
      <code className="kf-signer-hex" title={value}>{value.length > chars + 2 ? `${value.slice(0, chars)}…` : value}</code>
      <button type="button" className="kf-hash-copy" onClick={() => void copy()} aria-label={bn ? "হ্যাশ কপি করুন" : "Copy hash"}>
        <Icon name={copied ? "check" : "receipt"} size={13} />
        <span aria-live="polite">{copied ? (bn ? "কপি হয়েছে" : "Copied") : (bn ? "কপি" : "Copy")}</span>
      </button>
    </span>
  );
}

const STEPS = [
  { en: "Everyone signs", bn: "সবাই সই করেন" },
  { en: "Safety checks", bn: "নিরাপত্তা যাচাই" },
  { en: "Paid to supplier", bn: "পাইকারকে পরিশোধ" },
  { en: "Repaying", bn: "কিস্তি চলছে" },
  { en: "Closed", bn: "বন্ধ" },
];
const STEP_AT: Record<string, number> = { LOCKED: 0, AGREED: 1, DISBURSED: 3, REPAID: 5, DEFAULTED: 4 };

/** Where this loan is in its life: signing → checks → payout → repaying → closed (or defaulted). */
function Stepper({ status, bn }: { status: string; bn: boolean }) {
  const at = STEP_AT[status] ?? 0;
  return (
    <ol className="kf-settle-steps" aria-label={bn ? "ঋণের ধাপ" : "Loan progress"} data-testid="settle-steps">
      {STEPS.map((step, i) => {
        const state = status === "DEFAULTED" && i === 4 ? "danger" : i < at ? "done" : i === at ? "current" : "todo";
        return (
          <li key={step.en} className={`is-${state}`} aria-current={state === "current" ? "step" : undefined}>
            <span className="kf-settle-dot">{state === "done" ? <Icon name="check" size={12} /> : i + 1}</span>
            <span>{status === "DEFAULTED" && i === 4 ? (bn ? "খেলাপি" : "Defaulted") : bn ? step.bn : step.en}</span>
          </li>
        );
      })}
    </ol>
  );
}

/** A backer's own line in the deal, straight from the engine plan. */
function MyStake({ plan, myId, bn }: { plan: Plan; myId: string; bn: boolean }) {
  const t = (en: string, bnText: string) => (bn ? bnText : en);
  const g = plan.guarantors.find((x) => x.guarantor_id === myId);
  if (!g) return null;
  return (
    <section className="kf-room-split kf-my-stake" aria-label={t("Your stake", "আপনার জামিন")} data-testid="my-stake">
      <span className="kf-meta-label">{t("Your stake in this loan", "এই ঋণে আপনার জামিন")}</span>
      <ul className="kf-split-list">
        <li><span>{t("Your share of the loan", "ঋণে আপনার অংশ")}</span><strong className="kf-tabular">{pctBps(g.accepted_share_bps)}</strong></li>
        <li><span>{t("Your fee when fully repaid", "পুরো পরিশোধে আপনার আয়")}</span><strong className="kf-tabular kf-text-valid">{taka(g.fee_bdt)}</strong></li>
        <li><span>{t("Earned so far", "এ পর্যন্ত পেয়েছেন")}</span><strong className="kf-tabular">{taka(g.fee_earned_bdt)}</strong></li>
        <li><span>{t("You would carry if it stopped now", "এখন বন্ধ হলে আপনি বহন করবেন")}</span><strong className="kf-tabular">{taka(g.at_risk_bdt)}</strong></li>
      </ul>
    </section>
  );
}

const ERRORS: Record<string, { en: string; bn: string }> = {
  SAFETY_GATE_FAILED: { en: "A safety check failed — nothing was paid.", bn: "একটি নিরাপত্তা যাচাই ব্যর্থ — কিছু পরিশোধ হয়নি।" },
  terms_changed: { en: "The terms changed. Reload and check again.", bn: "শর্ত বদলেছে। রিলোড করে আবার দেখুন।" },
  already_disbursed: { en: "Already paid out.", bn: "ইতিমধ্যে পরিশোধ হয়েছে।" },
  over_outstanding: { en: "That is more than is still owed.", bn: "এটা বাকি টাকার চেয়ে বেশি।" },
  insufficient_balance: { en: "Your wallet balance is too low for this payment. Add money from your profile first.", bn: "এই কিস্তির জন্য ওয়ালেটে যথেষ্ট টাকা নেই। আগে প্রোফাইল থেকে টাকা যোগ করুন।" },
  invalid_amount: { en: "Enter an amount in taka (up to 2 decimals).", bn: "টাকার পরিমাণ লিখুন (২ দশমিক পর্যন্ত)।" },
  not_repayable: { en: "This loan is not open for repayment.", bn: "এই ঋণে এখন পরিশোধ নেওয়া যাবে না।" },
  rate_engine_unavailable: { en: "The rate engine is unreachable. Try again.", bn: "রেট ইঞ্জিনে পৌঁছানো যাচ্ছে না। আবার চেষ্টা করুন।" },
  not_in_default: { en: "The engine does not see this loan in default.", bn: "ইঞ্জিন এই ঋণকে খেলাপি দেখছে না।" },
  demo_disabled: { en: "Demo buttons are switched off on this server.", bn: "এই সার্ভারে ডেমো বোতাম বন্ধ।" },
  reschedule_pending: { en: "A reschedule vote is open. Wait for the guarantors.", bn: "পুনর্নির্ধারণের ভোট চলছে। জামিনদারদের অপেক্ষা করুন।" },
  reschedule_limit: { en: "This loan has already been rescheduled.", bn: "এই ঋণ আগেই পুনর্নির্ধারিত হয়েছে।" },
  past_grace: { en: "Too late: the grace period has ended.", bn: "দেরি হয়ে গেছে: গ্রেসের সময় শেষ।" },
  invalid_extra_days: { en: "Choose a number of extra days within the limits.", bn: "সীমার মধ্যে অতিরিক্ত দিন বেছে নিন।" },
  invalid_reason: { en: "Say why in 5–300 characters.", bn: "৫–৩০০ অক্ষরে কারণ লিখুন।" },
  already_voted: { en: "You have already voted.", bn: "আপনি আগেই ভোট দিয়েছেন।" },
  no_open_reschedule: { en: "The vote is closed.", bn: "ভোট বন্ধ হয়ে গেছে।" },
};

export function PeerSettlement({
  lang,
  page,
  selectedId,
  onSelect,
  onNavigatePage,
}: {
  lang: UiLang;
  page: "safety" | "repayment";
  selectedId: string | null;
  onSelect: (id: string) => void;
  onNavigatePage: (page: "backing" | "safety" | "repayment" | "request" | "defaults") => void;
}) {
  const bn = lang === "bn";
  const t = (en: string, bnText: string) => (bn ? bnText : en);
  const { list, error: listErr } = useLoanRequests(30_000);
  const candidates = useMemo(() => (list?.requests ?? []).filter((r) => SHOWN.has(r.status)), [list]);
  const current = candidates.find((r) => r.id === selectedId) ?? candidates[0];

  const [s, setS] = useState<Settlement | null>(null);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const load = useCallback(async (id: string) => {
    try {
      const res = await fetch(`/api/loan-requests/${id}/settlement`, { cache: "no-store" });
      const json = await res.json().catch(() => null);
      if (!res.ok) return setLoadErr(String(json?.error ?? res.status));
      setLoadErr(null);
      setS(json.settlement);
    } catch {
      setLoadErr("network");
    }
  }, []);
  useEffect(() => {
    if (!current) return;
    void load(current.id);
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void load(current.id);
    }, 20_000);
    return () => window.clearInterval(timer);
  }, [current, load]);

  const shown = s && current && s.loanRequestId === current.id ? s : null;
  const myId = current?.members.find((m) => m.isYou)?.shopId ?? null;
  const nameOf = (id: string) => (id === myId ? t("You", "আপনি") : shown?.guarantorNames[id] ?? id);

  return (
    <article className="kf-stage-card" data-testid="peer-settlement" aria-label={page === "safety" ? t("Safety and payment", "নিরাপত্তা ও পরিশোধ") : t("Repayment", "কিস্তি পরিশোধ")}>
      <header className="kf-stage-head">
        <div className="kf-stage-title-wrap">
          <span className="kf-stage-num kf-tabular">
            {page === "safety" ? t("Step 3 · Safety & Payment", "ধাপ ৩ · নিরাপত্তা ও পরিশোধ") : t("Step 4 · Repayment", "ধাপ ৪ · কিস্তি পরিশোধ")}
          </span>
          <h2 className="kf-stage-title">
            {page === "safety" ? t("Checks & supplier payout", "যাচাই ও পাইকারকে পরিশোধ") : t("Instalments, fees & risk", "কিস্তি, আয় ও ঝুঁকি")}
          </h2>
        </div>
        <div className="flex items-center gap-2">
          {shown?.plan && shown.status !== "AGREED" && (
            <span className={`kf-badge kf-badge--${STANDING[shown.plan.standing].tone}`} data-testid="loan-standing" data-standing={shown.plan.standing}>
              {bn ? STANDING[shown.plan.standing].bn : STANDING[shown.plan.standing].en}
            </span>
          )}
          {current && (
            <button type="button" className="kf-btn kf-btn--secondary kf-btn--sm" onClick={() => void load(current.id)} aria-label={t("Refresh", "রিফ্রেশ")}>
              <Icon name="refresh" size={15} />
            </button>
          )}
        </div>
      </header>

      <div className="kf-alert-banner is-info kf-ledger-banner" role="note" data-testid="ledger-mode">
        <Icon name="lock" size={16} />
        <div>
          <strong>{t("Test ledger · no real money · not on-chain", "টেস্ট লেজার · আসল টাকা নয় · চেইনে নয়")}</strong>
          <p>{t(
            "Neighbour loans are agreed off-chain (ADR-0008). The payout and repayments below are KendraFi ledger rows with receipt hashes, not bank or blockchain transfers.",
            "প্রতিবেশী ঋণ অফ-চেইনে চুক্তি হয় (ADR-0008)। নিচের পরিশোধ ও কিস্তি KendraFi লেজারের রসিদ-হ্যাশসহ রেকর্ড, ব্যাংক বা ব্লকচেইন লেনদেন নয়।",
          )}</p>
        </div>
      </div>

      {list && candidates.length === 0 && (
        <div className="kf-custom-note" data-testid="settlement-empty">
          {t("No agreed neighbour loan yet. When your group locks and everyone signs, the safety checks and payout appear here.",
            "এখনো কোনো চুক্তি হওয়া প্রতিবেশী ঋণ নেই। গ্রুপ চূড়ান্ত হয়ে সবাই সই করলে যাচাই ও পরিশোধ এখানে দেখাবে।")}
          <div className="kf-shoploan-actions">
            <button type="button" className="kf-btn kf-btn--primary kf-btn--sm" onClick={() => onNavigatePage("backing")}>
              <Icon name="arrowRight" size={15} />
              <span>{t("Go to Peer backing", "জামিন পাতায় যান")}</span>
            </button>
          </div>
        </div>
      )}

      {candidates.length > 1 && (
        <div className="kf-bidlog-chips kf-room-picker" role="group" aria-label={t("Agreed loans", "চুক্তি হওয়া ঋণ")}>
          {candidates.map((r) => (
            <button key={r.id} type="button" className={`kf-chip-btn ${current?.id === r.id ? "is-active" : ""}`} aria-pressed={current?.id === r.id} onClick={() => onSelect(r.id)}>
              {r.role === "BORROWER" ? t("You", "আপনি") : r.borrower.shopName} · {taka(r.amountBdt)} · {r.status}
            </button>
          ))}
        </div>
      )}

      {!list && !listErr && <p className="kf-custom-note" aria-live="polite">{t("Loading…", "লোড হচ্ছে…")}</p>}
      {listErr && !list && <p className="kf-shoploan-error" role="alert" data-testid="settlement-load-error">{loadErrorText(listErr, bn, { en: "your loans", bn: "আপনার ঋণ" })}</p>}
      {loadErr && <p className="kf-shoploan-error" role="alert">{loadErrorText(loadErr, bn, { en: "the settlement", bn: "নিষ্পত্তি" })}</p>}
      {/* The settlement is fresher than the list (which polls every 30 s), e.g. right after a payout. */}
      {current && <Stepper status={shown?.status ?? current.status} bn={bn} />}

      {current?.status === "LOCKED" && (
        <div className="kf-room-consent" data-testid="awaiting-signatures">
          <strong>{t("Terms are locked — waiting for signatures", "শর্ত চূড়ান্ত — সইয়ের অপেক্ষা")}</strong>
          <p className="kf-shoploan-muted">
            {current.waitingConsents.length
              ? t(`Still to sign: ${current.waitingConsents.join(", ")}. The safety checks run once everyone has signed.`,
                `এখনো সই বাকি: ${current.waitingConsents.join(", ")}। সবাই সই করলে নিরাপত্তা যাচাই চলবে।`)
              : t("Every party has signed; the checks start in a moment.", "সবাই সই করেছেন; যাচাই এখনই শুরু হবে।")}
          </p>
          {current.needsMyConsent && (
            <div className="kf-shoploan-actions">
              <button type="button" className="kf-btn kf-btn--primary kf-btn--sm" onClick={() => { onSelect(current.id); onNavigatePage("backing"); }}>
                <Icon name="signature" size={15} />
                <span>{t("Sign the terms", "শর্তে সই করুন")}</span>
              </button>
            </div>
          )}
        </div>
      )}

      {shown && current && current.status !== "LOCKED" && (page === "safety"
        ? <SafetyAndPayout s={shown} bn={bn} borrowerName={current.borrower.shopName} isBorrower={current.role === "BORROWER"} myId={myId} nameOf={nameOf}
            onChanged={setS} onRecheck={() => load(current.id)} onNext={() => onNavigatePage("repayment")} />
        : <Repayment s={shown} bn={bn} myId={myId} nameOf={nameOf} onChanged={setS} onBack={() => onNavigatePage("safety")} onOpenDefaults={() => onNavigatePage("defaults")} />)}
    </article>
  );
}

async function send(url: string, body: unknown) {
  const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  return { ok: res.ok, json: await res.json().catch(() => null) };
}

// ---------------------------------------------------------------- Step 3

function SafetyAndPayout({ s, bn, borrowerName, isBorrower, myId, nameOf, onChanged, onRecheck, onNext }: {
  s: Settlement; bn: boolean; borrowerName: string; isBorrower: boolean; myId: string | null; nameOf: (id: string) => string;
  onChanged: (s: Settlement) => void; onRecheck: () => Promise<void>; onNext: () => void;
}) {
  const t = (en: string, bnText: string) => (bn ? bnText : en);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState(false);
  const recheck = async () => {
    setChecking(true);
    await onRecheck();
    setChecking(false);
  };
  const [err, setErr] = useState<{ code: string; gates?: Gate[] } | null>(null);
  const failing = s.gates.filter((g) => !g.ok);
  const plan = s.plan;

  const release = async () => {
    setBusy(true);
    setErr(null);
    const { ok, json } = await send(`/api/loan-requests/${s.loanRequestId}/disburse`, { terms_hash: s.termsHash, confirm: true });
    if (ok) onChanged(json.settlement);
    else setErr({ code: String(json?.error ?? "error"), gates: json?.gates });
    setBusy(false);
  };

  const receipt = () => download(`kendrafi-payout-${s.loanRequestId.slice(0, 8)}.json`, JSON.stringify({
    kind: "KENDRAFI_NEIGHBOUR_LOAN_PAYOUT", mode: s.mode, mode_meaning: s.modeMeaning, loan_request_id: s.loanRequestId,
    terms_hash: s.termsHash, payee: s.supplier, amount_bdt: s.disbursement?.amountBdt, receipt_hash: s.disbursement?.receiptHash,
    released_by: s.disbursement?.releasedBy, released_at: s.disbursement?.createdAt, gates: s.gates,
  }, null, 2), "application/json");

  return (
    <>
      <section aria-label={t("Safety checks", "নিরাপত্তা যাচাই")}>
        <div className="kf-cnp-toolbar">
          <span className="kf-meta-label">
            {s.gatesFrom === "LIVE" ? t(`${s.gates.length} checks · run just now`, `${s.gates.length}টি যাচাই · এইমাত্র চালানো`)
              : t(`${s.gates.length} checks · as passed at payout`, `${s.gates.length}টি যাচাই · পরিশোধের সময়ের ফল`)}
          </span>
          <div className="kf-shoploan-actions">
            <span className={`kf-badge kf-badge--${failing.length ? "danger" : "valid"}`} data-testid="gates-summary">
              {failing.length ? t(`${failing.length} failing`, `${failing.length}টি ব্যর্থ`) : t(`All ${s.gates.length} passed`, `${s.gates.length}টিই পাস`)}
            </span>
            {s.status === "AGREED" && (
              <button type="button" className="kf-btn kf-btn--secondary kf-btn--sm" onClick={() => void recheck()} disabled={checking} data-testid="recheck">
                <Icon name="refresh" size={15} />
                <span>{checking ? t("Checking…", "যাচাই হচ্ছে…") : t("Run checks again", "আবার যাচাই করুন")}</span>
              </button>
            )}
          </div>
        </div>
        <div className="kf-firewall-list" data-testid="safety-gates">
          {s.gates.map((g) => (
            <div key={g.key} className={`kf-gate-row is-${g.ok ? "pass" : "blocked"}`} data-gate={g.key} data-status={g.ok ? "pass" : "blocked"}>
              <div className="kf-gate-main">
                <span className="kf-mono-id">{g.key}</span>
                <div>
                  <strong>{bn ? g.bn : g.en}</strong>
                  <span>{g.detail}</span>
                </div>
              </div>
              <span className={`kf-badge ${g.ok ? "kf-badge--valid" : "kf-badge--danger"}`}>{g.ok ? t("Pass", "পাস") : t("Fail", "ব্যর্থ")}</span>
            </div>
          ))}
        </div>
      </section>

      <div className="kf-settlement-box" data-testid="payout-card">
        <div className="kf-settlement-row">
          <span>{t("Pay to (KYB supplier)", "যাকে দেওয়া হবে (যাচাইকৃত পাইকার)")}</span>
          <strong>{s.supplier?.name ?? s.supplierId}</strong>
        </div>
        <div className="kf-settlement-row">
          <span>{t("Supplier wallet (EIP-55)", "পাইকারের ওয়ালেট (EIP-55)")}</span>
          {s.supplier?.wallet ? <CopyHash value={s.supplier.wallet} bn={bn} chars={12} /> : <code className="kf-signer-hex">—</code>}
        </div>
        <div className="kf-settlement-row">
          <span>{t("Signed terms", "সই করা শর্ত")}</span>
          {s.termsHash ? <CopyHash value={s.termsHash} bn={bn} chars={16} /> : <code className="kf-signer-hex">—</code>}
        </div>
        {plan && (
          <div className="kf-settlement-row">
            <span>{t(`Borrower repays over ${s.tenorDays} days`, `${s.tenorDays} দিনে ঋণগ্রহীতা ফেরত দেবেন`)}</span>
            <strong className="kf-tabular">{taka(plan.gross_bdt)} <small>({taka(plan.principal_bdt)} + {taka(plan.interest_bdt)} {t("fees", "আয়")})</small></strong>
          </div>
        )}
        <div className="kf-settlement-total">
          <div>
            <span>{s.disbursement ? t("Paid straight to the supplier", "সরাসরি পাইকারকে পরিশোধ") : t("To be paid to the supplier", "পাইকারকে দেওয়া হবে")}</span>
            <small>{s.disbursement
              ? t(`Test ledger · ${day(s.disbursement.createdAt, bn)} · by ${s.disbursement.releasedBy}`, `টেস্ট লেজার · ${day(s.disbursement.createdAt, bn)} · ${s.disbursement.releasedBy}`)
              : t("Not paid yet", "এখনো পরিশোধ হয়নি")}</small>
          </div>
          <strong className="kf-tabular" data-testid="payout-amount">{taka(s.disbursement?.amountBdt ?? s.amountBdt)}</strong>
        </div>
      </div>

      {plan && (
        <section className="kf-room-split" aria-label={t("Each instalment splits like this", "প্রতিটি কিস্তির ভাগ")} data-testid="installment-split">
          <span className="kf-meta-label">{t(`Each daily instalment ${taka(plan.installment.amount_bdt)} splits into`, `প্রতিদিনের কিস্তি ${taka(plan.installment.amount_bdt)} এভাবে ভাগ হয়`)}</span>
          <ul className="kf-split-list">
            <li><span>{t("Principal (back to the group)", "আসল (গ্রুপে ফেরত)")}</span><strong className="kf-tabular">{taka(plan.installment.principal_bdt)}</strong></li>
            {plan.guarantors.map((g, i) => (
              <li key={g.guarantor_id}><span>{t("Fee to", "আয়")} {nameOf(g.guarantor_id)} · {pctBps(g.accepted_share_bps)}</span><strong className="kf-tabular kf-text-valid">{taka(plan.installment.fees_bdt[i])}</strong></li>
            ))}
          </ul>
        </section>
      )}

      {plan && myId && !isBorrower && <MyStake plan={plan} myId={myId} bn={bn} />}

      {s.status === "AGREED" && (isBorrower ? (
        <div className="kf-room-consent" data-testid="release-box">
          <strong>{t("Release the payout", "পরিশোধ ছাড় দিন")}</strong>
          {failing.length > 0 ? (
            <p className="kf-shoploan-error" role="alert">
              {t("Fix these before paying out: ", "পরিশোধের আগে ঠিক করুন: ")}{failing.map((g) => (bn ? g.bn : g.en)).join(" · ")}
            </p>
          ) : (
            <label className="kf-check-row">
              <input type="checkbox" checked={confirm} onChange={(e) => setConfirm(e.target.checked)} data-testid="release-confirm" />
              <span>{t(
                `The goods on my invoice are for my shop, and ${taka(s.amountBdt)} goes straight to ${s.supplier?.name ?? s.supplierId}, not to me.`,
                `ইনভয়েসের মাল আমার দোকানের জন্য, এবং ${taka(s.amountBdt)} সরাসরি ${s.supplier?.name ?? s.supplierId}-এর কাছে যাবে, আমার কাছে নয়।`,
              )}</span>
            </label>
          )}
          <button type="button" className="kf-btn kf-btn--primary kf-btn--sm" disabled={busy || !s.canRelease || !confirm} onClick={() => void release()} data-testid="release-payout">
            <Icon name="lock" size={15} />
            <span>{t("Release payout to supplier", "পাইকারকে পরিশোধ ছাড় দিন")}</span>
          </button>
        </div>
      ) : (
        <p className="kf-custom-note">{t(`Waiting for ${borrowerName} to release the payout. Your stake starts once it is paid out.`, `${borrowerName}-এর পরিশোধ ছাড়ের অপেক্ষা। পরিশোধ হলে আপনার জামিন শুরু হবে।`)}</p>
      ))}
      {err && (
        <p className="kf-shoploan-error" role="alert">
          {bn ? ERRORS[err.code]?.bn ?? err.code : ERRORS[err.code]?.en ?? err.code}
        </p>
      )}

      {plan && (s.status === "REPAID" || s.status === "DEFAULTED") && <Closed s={s} plan={plan} bn={bn} nameOf={nameOf} />}

      {s.disbursement && (
        <div className="kf-sweep-receipt" role="status" data-testid="payout-receipt">
          <div className="kf-sweep-head">
            <Icon name="check" size={16} />
            <strong>{t(`${taka(s.disbursement.amountBdt)} paid to ${s.disbursement.supplierName}`, `${s.disbursement.supplierName}-কে ${taka(s.disbursement.amountBdt)} পরিশোধ`)}</strong>
          </div>
          <p className="kf-tabular">{t("Receipt hash", "রসিদ হ্যাশ")}: <CopyHash value={s.disbursement.receiptHash} bn={bn} chars={22} /></p>
          <div className="kf-shoploan-actions">
            <button type="button" className="kf-btn kf-btn--secondary kf-btn--sm" onClick={receipt}>
              <Icon name="fileText" size={15} />
              <span>{t("Download payout receipt (.json)", "পরিশোধের রসিদ ডাউনলোড (.json)")}</span>
            </button>
            <button type="button" className="kf-btn kf-btn--primary kf-btn--sm" onClick={onNext}>
              <Icon name="arrowRight" size={15} />
              <span>{s.status === "DISBURSED" ? t("Go to repayment", "কিস্তি পাতায় যান") : t("See repayments", "কিস্তিগুলো দেখুন")}</span>
            </button>
          </div>
        </div>
      )}
      {s.planError && <p className="kf-shoploan-error" role="alert">{bn ? ERRORS.rate_engine_unavailable.bn : ERRORS.rate_engine_unavailable.en}</p>}
    </>
  );
}

/** The end of a loan: repaid in full, or defaulted after the grace days, with a statement to keep. */
function Closed({ s, plan, bn, nameOf, onOpenDefaults }: { s: Settlement; plan: Plan; bn: boolean; nameOf: (id: string) => string; onOpenDefaults?: () => void }) {
  const t = (en: string, bnText: string) => (bn ? bnText : en);
  const repaid = s.status === "REPAID";
  const statement = () => download(`kendrafi-loan-${repaid ? "closed" : "default"}-${s.loanRequestId.slice(0, 8)}.json`, JSON.stringify({
    kind: repaid ? "KENDRAFI_NEIGHBOUR_LOAN_CLOSED" : "KENDRAFI_NEIGHBOUR_LOAN_DEFAULTED", mode: s.mode, mode_meaning: s.modeMeaning,
    loan_request_id: s.loanRequestId, terms_hash: s.termsHash, payout: s.disbursement,
    principal_bdt: plan.principal_bdt, gross_bdt: plan.gross_bdt, paid_bdt: plan.paid_bdt, outstanding_bdt: plan.outstanding_bdt,
    guarantors: plan.guarantors.map((g) => ({ ...g, name: nameOf(g.guarantor_id) })),
    repayments: s.repayments.map((p) => ({ amount_bdt: p.amountBdt, at: p.createdAt, receipt_hash: p.receiptHash })),
    default: s.default,
  }, null, 2), "application/json");
  const d = s.default?.settlement ?? null;
  return (
    <div className={`kf-sweep-receipt ${repaid ? "" : "is-danger"}`} role="status" data-testid={repaid ? "loan-closed" : "loan-defaulted"}>
      <div className="kf-sweep-head">
        <Icon name={repaid ? "stamp" : "alert"} size={16} />
        <strong>
          {repaid
            ? t(`Repaid in full: ${taka(plan.paid_bdt)} over ${s.repayments.length} payments`, `${s.repayments.length}টি কিস্তিতে সম্পূর্ণ ${taka(plan.paid_bdt)} পরিশোধিত`)
            : t(`Defaulted with ${taka(plan.outstanding_bdt)} unpaid after the ${plan.grace_days}-day grace`, `${plan.grace_days} দিনের গ্রেসের পর ${taka(plan.outstanding_bdt)} অপরিশোধিত — খেলাপি`)}
        </strong>
      </div>
      {!repaid && d ? (
        <DefaultBreakdown info={s.default!} bn={bn} nameOf={nameOf} />
      ) : (
        <ul className="kf-split-list">
          {plan.guarantors.map((g) => (
            <li key={g.guarantor_id}>
              <span>{nameOf(g.guarantor_id)} · {repaid ? t("fee earned", "আয় পেয়েছেন") : t("carries", "বহন করবেন")}</span>
              <strong className={`kf-tabular ${repaid ? "kf-text-valid" : "kf-text-danger"}`}>{taka(repaid ? g.fee_earned_bdt : g.at_risk_bdt)}</strong>
            </li>
          ))}
        </ul>
      )}
      <div className="kf-shoploan-actions">
        {!repaid && onOpenDefaults && (
          <button type="button" className="kf-btn kf-btn--primary kf-btn--sm" onClick={onOpenDefaults} data-testid="open-defaults">
            <Icon name="arrowRight" size={15} />
            <span>{t("Open the Defaults page", "খেলাপি পাতায় যান")}</span>
          </button>
        )}
        <button type="button" className="kf-btn kf-btn--secondary kf-btn--sm" onClick={statement}>
          <Icon name="fileText" size={15} />
          <span>{t("Download statement (.json)", "বিবরণী ডাউনলোড (.json)")}</span>
        </button>
      </div>
    </div>
  );
}

/** What a default did: each guarantee called (taken / short), the borrower's fine and who received it. Engine values. */
export function DefaultBreakdown({ info, bn, nameOf }: { info: DefaultInfo; bn: boolean; nameOf?: (id: string) => string }) {
  const t = (en: string, bnText: string) => (bn ? bnText : en);
  const d = info.settlement;
  if (!d) return <p className="kf-shoploan-muted">{t(`${taka(info.outstandingBdt)} was unpaid. This default was recorded before guarantees were called automatically.`, `${taka(info.outstandingBdt)} বাকি ছিল। এই খেলাপি স্বয়ংক্রিয় জামিন-কর্তনের আগে রেকর্ড হয়েছে।`)}</p>;
  return (
    <div data-testid="default-breakdown">
      {info.demo && (
        <p className="kf-shoploan-muted" data-testid="default-demo-note">
          {t(`Demo: missed payments were simulated (engine asked about ${new Date(info.evaluatedAsOf ?? info.at).toLocaleDateString("en-GB")}). The wallet moves below are real test-ledger rows.`,
            `ডেমো: কিস্তি না দেওয়া অনুকরণ করা হয়েছে (ইঞ্জিনকে ${new Date(info.evaluatedAsOf ?? info.at).toLocaleDateString("bn-BD")} তারিখ ধরে জিজ্ঞেস করা হয়েছে)। নিচের ওয়ালেট লেনদেনগুলো টেস্ট লেজারের আসল রেকর্ড।`)}
        </p>
      )}
      <dl className="kf-bidlog-stats" role="list">
        <div role="listitem"><span>{t("Unpaid", "অপরিশোধিত")}</span><strong className="kf-tabular kf-text-danger">{taka(d.outstanding_bdt)}</strong></div>
        <div role="listitem"><span>{t("Taken from guarantees", "জামিন থেকে কাটা")}</span><strong className="kf-tabular">{taka(d.collected_bdt)}</strong></div>
        <div role="listitem"><span>{t(`Fine (${(d.fine_bps / 100).toFixed(2)}%)`, `জরিমানা (${(d.fine_bps / 100).toFixed(2)}%)`)}</span><strong className="kf-tabular kf-text-danger">{taka(d.fine.fine_bdt)}</strong></div>
        <div role="listitem"><span>{t("Fine still owed", "জরিমানা বাকি")}</span><strong className="kf-tabular">{taka(d.fine.unpaid_bdt)}</strong></div>
      </dl>
      <table className="kf-table" data-testid="default-guarantors">
        <thead>
          <tr>
            <th scope="col">{t("Guarantor", "জামিনদার")}</th>
            <th scope="col">{t("Called", "দাবি")}</th>
            <th scope="col">{t("Taken from wallet", "ওয়ালেট থেকে কাটা")}</th>
            <th scope="col">{t("Short", "ঘাটতি")}</th>
            <th scope="col">{t("Fee lost", "হারানো আয়")}</th>
            <th scope="col">{t("Fine received", "জরিমানা থেকে পেলেন")}</th>
          </tr>
        </thead>
        <tbody>
          {d.guarantors.map((g) => (
            <tr key={g.guarantor_id}>
              <td className="kf-ellipsis">{nameOf ? nameOf(g.guarantor_id) : g.name}</td>
              <td className="kf-tabular">{taka(g.called_bdt)}</td>
              <td className="kf-tabular kf-text-danger">{taka(g.collected_bdt)}</td>
              <td className="kf-tabular">{taka(g.shortfall_bdt)}</td>
              <td className="kf-tabular">{taka(g.fee_lost_bdt)}</td>
              <td className="kf-tabular kf-text-valid">{taka(g.fine_share_bdt)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="kf-shoploan-muted">{t("Every guarantor was notified.", "প্রত্যেক জামিনদারকে জানানো হয়েছে।")}</p>
    </div>
  );
}

const sleep = (ms: number) => new Promise((r) => window.setTimeout(r, ms));

/** Demo-only (DEMO_AUTOPILOT): pay every instalment one by one, or stop paying and let the real default run. */
function DemoRepayBar({ s, bn, onChanged, onDone }: { s: Settlement; bn: boolean; onChanged: (s: Settlement) => void; onDone: () => void }) {
  const t = (en: string, bnText: string) => (bn ? bnText : en);
  const [running, setRunning] = useState(false);
  const [confirmDefault, setConfirmDefault] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const stop = useRef(false);
  useEffect(() => () => { stop.current = true; }, []);

  const autopay = async () => {
    setRunning(true);
    setErr(null);
    stop.current = false;
    let cur = s;
    for (let i = 0; i < 400 && !stop.current; i++) {
      const due = cur.plan?.schedule.next_due_bdt ?? 0;
      if (cur.status !== "DISBURSED" || !due) break;
      const { ok, json } = await send(`/api/loan-requests/${cur.loanRequestId}/repayments`, { amount_bdt: due });
      if (!ok) { setErr(String(json?.error ?? "error")); break; }
      cur = json.settlement as Settlement;
      onChanged(cur);
      const paidRows = cur.plan?.schedule.rows.filter((r) => r.status === "PAID").length ?? 0;
      setNote(t(`Paid instalment ${paidRows} of ${cur.plan?.installment_count ?? "?"} (${taka(due)})`, `${cur.plan?.installment_count ?? "?"}টির মধ্যে ${paidRows}টি কিস্তি দেওয়া হয়েছে (${taka(due)})`));
      await sleep(350);
    }
    setRunning(false);
    onDone();
  };

  const missPayments = async () => {
    setRunning(true);
    setErr(null);
    const { ok, json } = await send(`/api/loan-requests/${s.loanRequestId}/default`, {});
    if (ok) onChanged(json.settlement);
    else setErr(String(json?.error ?? "error"));
    setConfirmDefault(false);
    setRunning(false);
    onDone();
  };

  return (
    <section className="kf-room-consent" data-testid="demo-repay">
      <strong>{t("Demo controls", "ডেমো নিয়ন্ত্রণ")}</strong>
      <p className="kf-shoploan-muted">{t(
        "For the demo only. Auto-pay records every remaining instalment from your wallet. Missing payments runs the real default as if the grace period had ended: guarantees are called, you are fined and every guarantor is notified. Both are logged as demo actions.",
        "শুধু ডেমোর জন্য। স্বয়ংক্রিয় পরিশোধ ওয়ালেট থেকে বাকি সব কিস্তি জমা দেয়। কিস্তি না দিলে গ্রেস শেষ ধরে আসল খেলাপি প্রক্রিয়া চলে: জামিন থেকে টাকা কাটা হয়, আপনাকে জরিমানা করা হয় এবং প্রত্যেক জামিনদারকে জানানো হয়। দুটোই ডেমো হিসেবে লগ হয়।",
      )}</p>
      {confirmDefault ? (
        <div className="kf-confirm-pay" role="group" data-testid="confirm-default">
          <p>{t("Stop paying and default this loan now? Guarantees will be called and a fine charged. This cannot be undone.", "এখনই কিস্তি বন্ধ করে ঋণ খেলাপি করবেন? জামিন থেকে টাকা কাটা হবে ও জরিমানা হবে। এটি ফেরানো যাবে না।")}</p>
          <div className="kf-shoploan-actions">
            <button type="button" className="kf-btn kf-btn--secondary kf-btn--sm" disabled={running} onClick={() => setConfirmDefault(false)}>{t("Cancel", "বাতিল")}</button>
            <button type="button" className="kf-btn kf-btn--primary kf-btn--sm" disabled={running} onClick={() => void missPayments()} data-testid="confirm-default-yes">
              <Icon name="alert" size={15} /><span>{running ? t("Defaulting…", "খেলাপি হচ্ছে…") : t("Yes, default it", "হ্যাঁ, খেলাপি করুন")}</span>
            </button>
          </div>
        </div>
      ) : (
        <div className="kf-shoploan-actions">
          {running ? (
            <button type="button" className="kf-btn kf-btn--secondary kf-btn--sm" onClick={() => { stop.current = true; }} data-testid="autopay-stop">{t("Stop", "থামান")}</button>
          ) : (
            <button type="button" className="kf-btn kf-btn--primary kf-btn--sm" onClick={() => void autopay()} data-testid="autopay-run">
              <Icon name="bolt" size={15} /><span>{t("Auto-pay every instalment", "সব কিস্তি স্বয়ংক্রিয়ভাবে দিন")}</span>
            </button>
          )}
          <button type="button" className="kf-btn kf-btn--secondary kf-btn--sm" disabled={running} onClick={() => setConfirmDefault(true)} data-testid="simulate-default">
            <Icon name="alert" size={15} /><span>{t("Miss payments → default", "কিস্তি না দিয়ে → খেলাপি")}</span>
          </button>
        </div>
      )}
      {note && <p className="kf-text-valid" role="status" aria-live="polite">{note}</p>}
      {err && <p className="kf-shoploan-error" role="alert">{bn ? ERRORS[err]?.bn ?? err : ERRORS[err]?.en ?? err}</p>}
    </section>
  );
}

const RESCHEDULE_STATUS: Record<NonNullable<Reschedule["latest"]>["status"], { en: string; bn: string; tone: string }> = {
  PENDING: { en: "Vote open", bn: "ভোট চলছে", tone: "warn" },
  APPROVED: { en: "Rescheduled", bn: "পুনর্নির্ধারিত", tone: "valid" },
  REJECTED: { en: "Declined", bn: "প্রত্যাখ্যাত", tone: "danger" },
  EXPIRED: { en: "Expired", bn: "মেয়াদ শেষ", tone: "neutral" },
};

/** Flexible loan (Grameen II): the borrower asks for more days before default; every guarantor votes. */
function ReschedulePanel({ s, bn, onChanged }: { s: Settlement; bn: boolean; onChanged: (s: Settlement) => void }) {
  const t = (en: string, bnText: string) => (bn ? bnText : en);
  const r = s.reschedule;
  const [days, setDays] = useState(String(r?.rules.min_extra_days ?? 7));
  const [reason, setReason] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  if (!r || (!r.latest && !r.canRequest)) return null;
  const submit = async (body: Record<string, unknown>) => {
    setBusy(true);
    setErr(null);
    const { ok, json } = await send(`/api/loan-requests/${s.loanRequestId}/reschedule`, body);
    if (ok) onChanged(json.settlement);
    else setErr(String(json?.error ?? "error"));
    setBusy(false);
  };
  const st = r.latest ? RESCHEDULE_STATUS[r.latest.status] : null;
  return (
    <section className="kf-room-consent" data-testid="reschedule">
      <div className="kf-cnp-toolbar">
        <strong>{t("Flexible loan: more days to repay", "নমনীয় ঋণ: শোধের জন্য আরও সময়")}</strong>
        {st && <span className={`kf-badge kf-badge--${st.tone}`} data-testid="reschedule-status">{bn ? st.bn : st.en}</span>}
      </div>
      {r.latest && (
        <>
          <p className="kf-shoploan-muted">
            {t(`Asked for ${r.latest.extraDays} more days: "${r.latest.reason}".`, `আরও ${r.latest.extraDays} দিন চাওয়া হয়েছে: "${r.latest.reason}"।`)}
            {r.latest.status === "PENDING" && ` ${t(`Vote closes ${new Date(r.latest.voteDeadline).toLocaleString("en-GB")}. The loan is not defaulted while the vote is open.`, `ভোট বন্ধ ${new Date(r.latest.voteDeadline).toLocaleString("bn-BD")}। ভোট চলাকালীন ঋণ খেলাপি হবে না।`)}`}
            {r.latest.status === "APPROVED" && r.originalTenorDays !== null && ` ${t(`Tenor ${r.originalTenorDays} → ${s.tenorDays} days; the amount owed did not change.`, `মেয়াদ ${r.originalTenorDays} → ${s.tenorDays} দিন; মোট পাওনা বদলায়নি।`)}`}
          </p>
          <ul className="kf-split-list" data-testid="reschedule-votes">
            {r.latest.votes.map((v) => (
              <li key={v.guarantorId}>
                <span>{v.isYou ? t("You", "আপনি") : v.name}{v.note ? ` · "${v.note}"` : ""}</span>
                <strong className={v.vote === "YES" ? "kf-text-valid" : v.vote === "NO" ? "kf-text-danger" : ""}>
                  {v.vote === "YES" ? t("Agrees", "রাজি") : v.vote === "NO" ? t("Declines", "রাজি নন") : t("Not voted", "ভোট দেননি")}
                </strong>
              </li>
            ))}
          </ul>
        </>
      )}
      {r.canVote && (
        <div className="kf-shoploan-field" data-testid="reschedule-vote">
          <span>{t("Your vote: every guarantor must agree. You carry the same share for longer; your fee stays the same.", "আপনার ভোট: সব জামিনদারকে রাজি হতে হবে। আপনার অংশের ঝুঁকি বেশি দিন থাকবে; আয় একই থাকবে।")}</span>
          <input className="kf-custom-input" maxLength={300} placeholder={t("Note (optional)", "মন্তব্য (ঐচ্ছিক)")} value={note} onChange={(e) => setNote(e.target.value)} aria-label="Vote note" />
          <div className="kf-shoploan-actions">
            <button type="button" className="kf-btn kf-btn--primary kf-btn--sm" disabled={busy} onClick={() => void submit({ action: "vote", approve: true, note })} data-testid="reschedule-yes">
              <Icon name="check" size={15} /><span>{t("Agree", "রাজি")}</span>
            </button>
            <button type="button" className="kf-btn kf-btn--secondary kf-btn--sm" disabled={busy} onClick={() => void submit({ action: "vote", approve: false, note })} data-testid="reschedule-no">
              {t("Decline", "রাজি নই")}
            </button>
          </div>
        </div>
      )}
      {r.canRequest && (
        <div className="kf-shoploan-field" data-testid="reschedule-request">
          <span>{t(`Can't keep up? Ask your guarantors for ${r.rules.min_extra_days}–${r.rules.max_extra_days} more days, once per loan. The amount owed stays the same; it is spread over more days.`,
            `কিস্তি দিতে পারছেন না? জামিনদারদের কাছে ${r.rules.min_extra_days}–${r.rules.max_extra_days} দিন বেশি সময় চান, প্রতি ঋণে একবার। মোট পাওনা একই থাকবে, শুধু বেশি দিনে ভাগ হবে।`)}</span>
          <div className="kf-shoploan-actions">
            <input type="number" className="kf-custom-input kf-repay-input" min={r.rules.min_extra_days} max={r.rules.max_extra_days} value={days} onChange={(e) => setDays(e.target.value)} aria-label="Extra days" />
            <span className="kf-shoploan-muted">{t("extra days", "অতিরিক্ত দিন")}</span>
          </div>
          <textarea className="kf-custom-input" rows={2} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} aria-label="Reason"
            placeholder={t("Why? e.g. flood closed the market for a week", "কেন? যেমন: বন্যায় এক সপ্তাহ বাজার বন্ধ ছিল")} />
          <div className="kf-shoploan-actions">
            <button type="button" className="kf-btn kf-btn--secondary kf-btn--sm" disabled={busy || reason.trim().length < 5}
              onClick={() => void submit({ action: "request", extra_days: Number(days), reason })} data-testid="reschedule-ask">
              <Icon name="calendar" size={15} /><span>{t("Ask my guarantors", "জামিনদারদের কাছে চাই")}</span>
            </button>
          </div>
        </div>
      )}
      {err && <p className="kf-shoploan-error" role="alert">{bn ? ERRORS[err]?.bn ?? err : ERRORS[err]?.en ?? err}</p>}
    </section>
  );
}

// ---------------------------------------------------------------- Step 4

function Repayment({ s, bn, myId, nameOf, onChanged, onBack, onOpenDefaults }: {
  s: Settlement; bn: boolean; myId: string | null; nameOf: (id: string) => string; onChanged: (s: Settlement) => void; onBack: () => void; onOpenDefaults: () => void;
}) {
  const t = (en: string, bnText: string) => (bn ? bnText : en);
  const plan = s.plan;
  const [amount, setAmount] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [pending, setPending] = useState<{ value: number; label: string } | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [stopAfter, setStopAfter] = useState(0);
  const [allRows, setAllRows] = useState(false);
  const [balance, setBalance] = useState<number | null>(null);
  const loadBalance = () =>
    fetch("/api/wallet", { cache: "no-store" }).then((r) => (r.ok ? r.json() : null))
      .then((j) => setBalance(j?.wallet ? Number(j.wallet.balanceBdt) : null)).catch(() => setBalance(null));
  useEffect(() => { void loadBalance(); }, [s.loanRequestId]);

  useEffect(() => {
    if (plan) setStopAfter(plan.schedule.rows.filter((r) => r.status === "PAID").length);
  }, [plan]);

  if (s.status === "AGREED") {
    return (
      <div className="kf-custom-note">
        {t("Repayment starts after the payout is released on Step 3.", "ধাপ ৩-এ পরিশোধ ছাড়ের পর কিস্তি শুরু হবে।")}
        <div className="kf-shoploan-actions">
          <button type="button" className="kf-btn kf-btn--primary kf-btn--sm" onClick={onBack}>
            <Icon name="arrowRight" size={15} /><span>{t("Go to Safety & Payment", "নিরাপত্তা ও পরিশোধে যান")}</span>
          </button>
        </div>
      </div>
    );
  }
  if (!plan) return <p className="kf-shoploan-error" role="alert">{bn ? ERRORS.rate_engine_unavailable.bn : ERRORS.rate_engine_unavailable.en}</p>;

  const pay = async (value: number) => {
    setBusy(true);
    setErr(null);
    setDone(null);
    const { ok, json } = await send(`/api/loan-requests/${s.loanRequestId}/repayments`, { amount_bdt: value });
    if (ok) {
      onChanged(json.settlement);
      setAmount("");
      setDone(t(`${taka(value)} paid from your wallet. Receipt saved below.`, `ওয়ালেট থেকে ${taka(value)} পরিশোধ হয়েছে। রসিদ নিচে আছে।`));
    } else setErr(String(json?.error ?? "error"));
    void loadBalance();
    setPending(null);
    setBusy(false);
  };
  const typed = Number(amount);
  // Trust-boundary checks are on the server; these only stop an obviously wrong entry before the confirm step.
  const typedErr = amount === "" ? null
    : !(typed > 0) || !/^\d+(\.\d{1,2})?$/.test(amount.trim()) ? "invalid_amount"
    : typed > plan.outstanding_bdt ? "over_outstanding" : null;
  const paidRows = plan.schedule.rows.filter((r) => r.status === "PAID").length;
  const receiptOf = (p: Settlement["repayments"][number]) => download(`kendrafi-repayment-${p.id.slice(0, 8)}.json`, JSON.stringify({
    kind: "KENDRAFI_NEIGHBOUR_LOAN_REPAYMENT", mode: s.mode, mode_meaning: s.modeMeaning, loan_request_id: s.loanRequestId,
    terms_hash: s.termsHash, amount_bdt: p.amountBdt, split: p.split, receipt_hash: p.receiptHash, at: p.createdAt,
  }, null, 2), "application/json");
  const preview = plan.default_preview[Math.min(stopAfter, plan.default_preview.length - 1)];
  const rows = allRows ? plan.schedule.rows : plan.schedule.rows.filter((r) => r.status !== "PAID").slice(0, 7);

  const statement = () => {
    const head = ["n", "due", "amount_bdt", "status"];
    const lines = plan.schedule.rows.map((r) => [r.n, r.due_at ? new Date(r.due_at * 1000).toISOString().slice(0, 10) : "", r.amount_bdt.toFixed(2), r.status].join(","));
    const pays = s.repayments.map((p) => `# payment,${p.createdAt},${p.amountBdt.toFixed(2)},${p.receiptHash}`);
    download(`kendrafi-repayment-${s.loanRequestId.slice(0, 8)}.csv`,
      [`# mode,${s.mode}`, `# terms_hash,${s.termsHash}`, head.join(","), ...lines, ...pays].join("\n"), "text/csv");
  };

  return (
    <>
      <dl className="kf-bidlog-stats" role="list" data-testid="repayment-totals">
        <div role="listitem"><span>{t("Paid", "পরিশোধিত")}</span><strong className="kf-tabular kf-text-valid">{taka(plan.paid_bdt)}</strong></div>
        <div role="listitem"><span>{t("Still owed", "বাকি")}</span><strong className="kf-tabular" data-testid="outstanding">{taka(plan.outstanding_bdt)}</strong></div>
        <div role="listitem"><span>{t("Next instalment", "পরের কিস্তি")}</span><strong className="kf-tabular">{plan.schedule.next_due_bdt ? `${taka(plan.schedule.next_due_bdt)} · ${day(plan.schedule.next_due_at, bn)}` : "—"}</strong></div>
        <div role="listitem"><span>{t(`Default after (${plan.grace_days}-day grace)`, `খেলাপি হবে (${plan.grace_days} দিনের গ্রেস)`)}</span><strong className="kf-tabular">{day(plan.grace_ends_at, bn)}</strong></div>
      </dl>
      <div className="kf-repay-progress" data-testid="repay-progress">
        {/* Display only: instalments the engine marks PAID out of its schedule. */}
        <div className="kf-bar-track" role="progressbar" aria-valuemin={0} aria-valuemax={plan.installment_count} aria-valuenow={paidRows}
          aria-label={t("Instalments paid", "পরিশোধিত কিস্তি")}>
          <span style={{ width: `${plan.installment_count ? (paidRows / plan.installment_count) * 100 : 0}%` }} />
        </div>
        <small className="kf-tabular">{t(`${paidRows} of ${plan.installment_count} instalments paid`, `${plan.installment_count}টির মধ্যে ${paidRows}টি কিস্তি পরিশোধিত`)}</small>
      </div>

      {(s.status === "REPAID" || s.status === "DEFAULTED") && <Closed s={s} plan={plan} bn={bn} nameOf={nameOf} onOpenDefaults={onOpenDefaults} />}
      {myId && s.status === "DISBURSED" && <MyStake plan={plan} myId={myId} bn={bn} />}
      <ReschedulePanel s={s} bn={bn} onChanged={onChanged} />
      {s.demo && <DemoRepayBar s={s} bn={bn} onChanged={onChanged} onDone={() => void loadBalance()} />}

      {plan.arrears_bdt > 0 && plan.standing !== "REPAID" && (
        <p className="kf-shoploan-error" role="alert">{t(`Behind schedule by ${taka(plan.arrears_bdt)}.`, `${taka(plan.arrears_bdt)} পিছিয়ে আছে।`)}</p>
      )}

      {s.canRepay && (
        <section className="kf-room-consent" data-testid="repay-box">
          <strong>{t("Record a repayment", "কিস্তি জমা দিন")}</strong>
          <p className="kf-wallet-line" data-testid="repay-wallet">
            <span>{t("Paid from your wallet · balance", "ওয়ালেট থেকে কাটা হবে · ব্যালেন্স")}</span>
            <strong className="kf-tabular">{balance === null ? "—" : taka(balance)}</strong>
            <a className="kf-btn kf-btn--secondary kf-btn--sm" href={`/profile?lang=${bn ? "bn" : "en"}&action=topup`}>{t("Add money", "টাকা যোগ করুন")}</a>
          </p>
          {pending ? (
            <div className="kf-confirm-pay" role="group" aria-label={t("Confirm payment", "পরিশোধ নিশ্চিত করুন")} data-testid="confirm-pay">
              <p>{t(`Pay ${pending.label} from your wallet (test ledger)? This cannot be undone.`, `ওয়ালেট থেকে ${pending.label} পরিশোধ করবেন (টেস্ট লেজার)? এটি ফেরানো যাবে না।`)}</p>
              {balance !== null && balance < pending.value && (
                <p className="kf-shoploan-error" role="alert">{t(ERRORS.insufficient_balance.en, ERRORS.insufficient_balance.bn)}</p>
              )}
              <div className="kf-shoploan-actions">
                <button type="button" className="kf-btn kf-btn--secondary kf-btn--sm" disabled={busy} onClick={() => setPending(null)}>{t("Cancel", "বাতিল")}</button>
                <button type="button" className="kf-btn kf-btn--primary kf-btn--sm" disabled={busy} onClick={() => void pay(pending.value)} data-testid="confirm-pay-yes">
                  <Icon name="check" size={15} /><span>{busy ? t("Recording…", "জমা হচ্ছে…") : t(`Confirm ${taka(pending.value)}`, `${taka(pending.value)} নিশ্চিত`)}</span>
                </button>
              </div>
            </div>
          ) : (
            <>
              <div className="kf-shoploan-actions">
                <button type="button" className="kf-btn kf-btn--primary kf-btn--sm" disabled={busy || !plan.schedule.next_due_bdt}
                  onClick={() => setPending({ value: plan.schedule.next_due_bdt, label: t(`the next instalment of ${taka(plan.schedule.next_due_bdt)}`, `পরের কিস্তি ${taka(plan.schedule.next_due_bdt)}`) })} data-testid="pay-next">
                  <Icon name="check" size={15} /><span>{t(`Pay next instalment ${taka(plan.schedule.next_due_bdt)}`, `পরের কিস্তি ${taka(plan.schedule.next_due_bdt)} দিন`)}</span>
                </button>
                {plan.arrears_bdt > 0 && plan.arrears_bdt < plan.outstanding_bdt && (
                  <button type="button" className="kf-btn kf-btn--secondary kf-btn--sm" disabled={busy}
                    onClick={() => setPending({ value: plan.arrears_bdt, label: t(`the ${taka(plan.arrears_bdt)} you are behind`, `পিছিয়ে থাকা ${taka(plan.arrears_bdt)}`) })} data-testid="pay-arrears">
                    {t(`Catch up ${taka(plan.arrears_bdt)}`, `বকেয়া ${taka(plan.arrears_bdt)} দিন`)}
                  </button>
                )}
                <button type="button" className="kf-btn kf-btn--secondary kf-btn--sm" disabled={busy}
                  onClick={() => setPending({ value: plan.outstanding_bdt, label: t(`everything still owed, ${taka(plan.outstanding_bdt)}`, `বাকি সব ${taka(plan.outstanding_bdt)}`) })} data-testid="pay-all">
                  {t(`Pay all ${taka(plan.outstanding_bdt)}`, `সব ${taka(plan.outstanding_bdt)} দিন`)}
                </button>
              </div>
              <label className="kf-shoploan-field">
                <span>{t("Or another amount (৳)", "অথবা অন্য পরিমাণ (৳)")}</span>
                <div className="kf-shoploan-actions">
                  <input type="number" className="kf-custom-input kf-repay-input" inputMode="decimal" min={0.01} step={0.01} max={plan.outstanding_bdt} value={amount} onChange={(e) => setAmount(e.target.value)}
                    aria-label="Repayment amount" aria-invalid={!!typedErr} aria-describedby={typedErr ? "repay-amount-err" : undefined} />
                  <button type="button" className="kf-btn kf-btn--secondary kf-btn--sm" disabled={busy || amount === "" || !!typedErr}
                    onClick={() => setPending({ value: typed, label: taka(typed) })}>{t("Pay", "জমা দিন")}</button>
                </div>
                {typedErr && <small id="repay-amount-err" className="kf-text-danger">{bn ? ERRORS[typedErr].bn : ERRORS[typedErr].en}</small>}
              </label>
            </>
          )}
          {done && <p className="kf-text-valid" role="status" data-testid="repay-done">{done}</p>}
          {err && <p className="kf-shoploan-error" role="alert">{bn ? ERRORS[err]?.bn ?? err : ERRORS[err]?.en ?? err}</p>}
        </section>
      )}

      <section aria-label={t("Guarantors", "জামিনদার")}>
        <span className="kf-meta-label">{t("Each guarantor right now (engine)", "এই মুহূর্তে প্রত্যেক জামিনদার (ইঞ্জিন)")}</span>
        <table className="kf-table" data-testid="guarantor-split">
          <thead>
            <tr>
              <th scope="col">{t("Shop", "দোকান")}</th>
              <th scope="col">{t("Share", "অংশ")}</th>
              <th scope="col">{t("Fee", "আয়")}</th>
              <th scope="col">{t("Earned", "পেয়েছেন")}</th>
              <th scope="col">{t("At risk now", "এখন ঝুঁকিতে")}</th>
            </tr>
          </thead>
          <tbody>
            {plan.guarantors.map((g) => (
              <tr key={g.guarantor_id} className={g.guarantor_id === myId ? "is-you" : undefined}>
                <td className="kf-ellipsis">{nameOf(g.guarantor_id)}</td>
                <td className="kf-tabular">{pctBps(g.accepted_share_bps)}</td>
                <td className="kf-tabular">{taka(g.fee_bdt)}</td>
                <td className="kf-tabular kf-text-valid">{taka(g.fee_earned_bdt)}</td>
                <td className="kf-tabular">{taka(g.at_risk_bdt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      {plan.default_preview.length > 1 && (
        <section className="kf-room-split" aria-label={t("Default-risk preview", "খেলাপি ঝুঁকির পূর্বাভাস")} data-testid="default-preview">
          <label className="kf-shoploan-field">
            <span>{t(`If payments stop after instalment ${stopAfter} of ${plan.installment_count}`, `${plan.installment_count}টির মধ্যে ${stopAfter}টি কিস্তির পর পরিশোধ বন্ধ হলে`)}</span>
            <input type="range" min={0} max={plan.installment_count} value={stopAfter} onChange={(e) => setStopAfter(Number(e.target.value))} aria-label="Payments stop after instalment" />
          </label>
          <ul className="kf-split-list">
            <li><span>{t("Principal left unpaid", "অপরিশোধিত আসল")}</span><strong className="kf-tabular">{taka(preview.principal_outstanding_bdt)}</strong></li>
            {plan.guarantors.map((g, i) => (
              <li key={g.guarantor_id}><span>{nameOf(g.guarantor_id)} {t("would carry", "বহন করবেন")}</span><strong className="kf-tabular">{taka(preview.at_risk_bdt[i])}</strong></li>
            ))}
          </ul>
          <p className="kf-shoploan-muted">{t("Each guarantor carries unpaid principal in proportion to their share. Fees not yet paid are simply not earned.", "প্রত্যেক জামিনদার নিজের অংশ অনুযায়ী অপরিশোধিত আসল বহন করেন। না পাওয়া আয় আর পাওয়া হয় না।")}</p>
        </section>
      )}

      <section aria-label={t("Schedule", "কিস্তির তালিকা")}>
        <div className="kf-cnp-toolbar">
          <span className="kf-meta-label">{t(`${plan.installment_count} daily instalments`, `${plan.installment_count}টি দৈনিক কিস্তি`)}</span>
          <div className="kf-shoploan-actions">
            <button type="button" className="kf-btn kf-btn--secondary kf-btn--sm" onClick={() => setAllRows((v) => !v)}>{allRows ? t("Show upcoming", "আসন্নগুলো দেখুন") : t("Show all", "সব দেখুন")}</button>
            <button type="button" className="kf-btn kf-btn--secondary kf-btn--sm" onClick={statement}><Icon name="fileText" size={15} /><span>CSV</span></button>
          </div>
        </div>
        <table className="kf-table" data-testid="schedule">
          <thead><tr><th scope="col">#</th><th scope="col">{t("Due", "তারিখ")}</th><th scope="col">{t("Amount", "পরিমাণ")}</th><th scope="col">{t("Status", "অবস্থা")}</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.n}>
                <td className="kf-tabular">{r.n}</td>
                <td className="kf-tabular">{day(r.due_at, bn)}</td>
                <td className="kf-tabular">{taka(r.amount_bdt)}</td>
                <td>{r.status === "PAID" ? t("Paid", "পরিশোধিত") : r.status === "DUE" ? t("Due next", "পরেরটি") : t("Upcoming", "আসন্ন")}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      {s.repayments.length > 0 && (
        <section aria-label={t("Payments", "পরিশোধ")} data-testid="repayment-history">
          <span className="kf-meta-label">{t("Payments recorded (test ledger)", "জমা হওয়া কিস্তি (টেস্ট লেজার)")}</span>
          <ol className="kf-split-list">
            {[...s.repayments].reverse().map((p) => (
              <li key={p.id}>
                <span>
                  {day(p.createdAt, bn)} · {p.split ? `${t("principal", "আসল")} ${taka(p.split.principal_bdt)} + ${t("fees", "আয়")} ${p.split.fees_bdt.map(taka).join(" / ")}` : ""}
                  <CopyHash value={p.receiptHash} bn={bn} chars={12} />
                  <button type="button" className="kf-link-btn" onClick={() => receiptOf(p)}>{t("Receipt", "রসিদ")}</button>
                </span>
                <strong className="kf-tabular">{taka(p.amountBdt)}</strong>
              </li>
            ))}
          </ol>
        </section>
      )}
    </>
  );
}
