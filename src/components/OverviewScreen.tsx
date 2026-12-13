"use client";

import { useEffect, useState } from "react";
import {
  KENDRA_AGENTS,
  SCENARIOS,
  type ScenarioId,
  type UiLang,
  type ViewId,
} from "../data/kendraData";
import { Icon } from "./Icons";
import { SigningMark } from "./SigningMark";
import { StackedBarChart, type BarRow, type LegendItem } from "./StackedBarChart";
import { pct, taka, times } from "@/lib/format";
import { STATUS_LABEL, useLoanRequests, type LoanRequestView } from "./PeerBiddingRoom";

interface OverviewScreenProps {
  onNavigate: (view: ViewId) => void;
  onLaunchScenario: (scenario: ScenarioId) => void;
  lang?: UiLang;
  /** Signed in with a shop: the hero shows the shop's own neighbour loans instead of the demo. */
  signedIn?: boolean;
  onOpenLoan?: (loanRequestId: string, view: "backing" | "safety" | "repayment" | "history") => void;
}

// ---------------------------------------------------------------- live hero (the shop's own neighbour loans)

const LIVE = new Set(["INVITING", "BIDDING", "LOCKED", "AGREED", "DISBURSED"]);
// good and gold are both warm in the dark theme, so they never sit next to each other.
const SEGMENT_COLORS = ["var(--kf-good)", "var(--kf-peer)", "var(--kf-accent)", "var(--kf-gold)"];
const PAID_OUT = new Set(["DISBURSED", "REPAID", "DEFAULTED"]);

/** The loans worth showing first: the shop's own live loan, then loans it backs, newest first (the list is newest first). */
function featured(requests: LoanRequestView[]) {
  const rank = (r: LoanRequestView) => (r.role === "BORROWER" ? 0 : 2) + (LIVE.has(r.status) ? 0 : 1);
  return requests.filter((r) => r.role !== "INVITED").map((r, i) => ({ r, i })).sort((a, b) => rank(a.r) - rank(b.r) || a.i - b.i).map((x) => x.r).slice(0, 3);
}

/** Display model for one loan. No maths: shares, amounts and fees are the clearing engine's stored values. */
function liveModel(r: LoanRequestView, lang: UiLang) {
  const bn = lang === "bn";
  const t = (en: string, bnText: string) => (bn ? bnText : en);
  const accepted = r.clearing?.bids.filter((b) => b.accepted) ?? [];
  const nameOf = (id: string) => r.members.find((m) => m.shopId === id)?.shopName ?? id.slice(0, 6);
  const locked = accepted.length > 0;
  // Before the clearing: each joined member's latest bid, shown as provisional.
  const segments = locked
    ? accepted.map((b) => ({ id: b.guarantor_id, name: nameOf(b.guarantor_id), bps: b.accepted_share_bps, bdt: b.amount_bdt as number | null, rateBps: b.rate_bps }))
    : r.members.filter((m) => m.latestBid).map((m) => ({ id: m.shopId, name: m.shopName, bps: m.latestBid!.shareBps, bdt: null, rateBps: m.latestBid!.rateBps }));
  const joined = r.members.filter((m) => m.inviteStatus === "ACCEPTED").length;
  const parties = locked ? accepted.length + 1 : joined + 1;
  const signed = r.status === "LOCKED" ? r.consents.length : ["AGREED", ...PAID_OUT].includes(r.status) ? parties : 0;
  const status = STATUS_LABEL[r.status];
  const tone = status.tone === "danger" ? "bad" : status.tone === "valid" ? "good" : "peer";
  const rateBps = r.clearedRateBps ?? r.totalRateBps;
  const cta: { en: string; bn: string; view: "backing" | "safety" | "repayment" | "history" } =
    r.status === "AGREED" ? { en: r.role === "BORROWER" ? "Release payout to supplier" : "See the safety checks", bn: r.role === "BORROWER" ? "পাইকারকে পরিশোধ ছাড় দিন" : "নিরাপত্তা যাচাই দেখুন", view: "safety" }
    : r.status === "DISBURSED" ? { en: r.role === "BORROWER" ? "Pay the next instalment" : "Follow the repayments", bn: r.role === "BORROWER" ? "পরের কিস্তি দিন" : "কিস্তি দেখুন", view: "repayment" }
    : r.status === "REPAID" || r.status === "DEFAULTED" ? { en: "See it in History", bn: "ইতিহাসে দেখুন", view: "history" }
    : r.needsMyConsent ? { en: "Sign the terms", bn: "শর্তে সই করুন", view: "backing" }
    : r.needsMyBid ? { en: "Place your bid", bn: "আপনার দর দিন", view: "backing" }
    : r.status === "NO_DEAL" || r.status === "EXPIRED" ? { en: "Ask your neighbours again", bn: "আবার প্রতিবেশীদের কাছে চান", view: "backing" }
    : { en: "Open the bidding room", bn: "দরের ঘর খুলুন", view: "backing" };
  return {
    r, accepted, segments, locked, parties, signed, joined, status, tone, rateBps, cta,
    who: r.role === "BORROWER" ? t("Your loan", "আপনার ঋণ") : t(`You back ${r.borrower.shopName}`, `আপনি ${r.borrower.shopName}-এর জামিনদার`),
  };
}

export type LiveHero = ReturnType<typeof liveModel>;

const SHOP_SPRITE_BY_AGENT: Record<string, string> = {
  "AGT-01": "shop-rice",
  "AGT-02": "shop-textile",
  "AGT-03": "shop-agro",
  "AGT-04": "shop-pharmacy",
  "AGT-05": "shop-electronics",
};

const JOURNEY_STEPS = [
  { id: "flow-apply", titleEn: "1. Voice / Khata Apply", titleBn: "১. ভয়েস বা খাতা আবেদন", descEn: "Shopkeeper requests 30-day stock credit", descBn: "দোকানদার ৩০ দিনের পণ্যের অনুরোধ জানান" },
  { id: "flow-sign", titleEn: "2. Neighbour Tipsahi", titleBn: "২. প্রতিবেশী টিপসই", descEn: "Local syndicate co-signs shared guarantee", descBn: "আশেপাশের দোকানগুলো যৌথ জামিন দেয়" },
  { id: "flow-scan", titleEn: "3. Receipt Audit", titleBn: "৩. রসিদ ও ঝুঁকি যাচাই", descEn: "Blocks fake receipts & checks 1.68× cashflow", descBn: "ভুয়া রসিদ আটকে ১.৬৮× ক্যাশফ্লো যাচাই" },
  { id: "flow-escrow", titleEn: "4. Quorum Escrow Lock", titleBn: "৪. ৪/৫ কোরাম এসক্রো", descEn: "Bounded peer session limits locked", descBn: "সদস্যদের জামিন সীমা সুরক্ষিত লক হয়" },
  { id: "flow-pay", titleEn: "5. Direct Wholesaler Pay", titleBn: "৫. সরাসরি পাইকারকে পরিশোধ", descEn: "৳44,325 settled straight to distributor", descBn: "টাকা সরাসরি সরবরাহকারীর কাছে যায়" },
  { id: "flow-repay", titleEn: "6. 30-Day MFS Sweep", titleBn: "৬. ৩০ দিনের অটো কিস্তি", descEn: "Daily MFS collections earn peer fee yield", descBn: "দৈনিক কিস্তিতে প্রতিবেশীরা ফি আয় করে" },
] as const;

const TRUST_PILLARS = [
  { id: "trust-zk", titleEn: "Privacy Proofs", titleBn: "গোপন সচ্ছলতা প্রমাণ", descEn: "16-bit solvency proved without exposing ledger books", descBn: "আয়ের তথ্য গোপন রেখেই সচ্ছলতা প্রমাণিত" },
  { id: "trust-evm", titleEn: "Audited Settlement Ledger", titleBn: "অডিটেড স্মার্ট লেজার", descEn: "Deterministic ERC-4337 quorum rules in Solidity 0.8.20", descBn: "অপরিবর্তনীয় ৪/৫ স্বাক্ষর যাচাই ও লেনদেন" },
  { id: "trust-mfs", titleEn: "HMAC MFS Webhooks", titleBn: "সুরক্ষিত MFS কিস্তি", descEn: "Anti-replay bKash / Nagad daily collection ledger", descBn: "রিপ্লে-সুরক্ষিত বিকাশ ও নগদ কিস্তি জমা" },
  { id: "trust-relief", titleEn: "Monsoon Grace Extension", titleBn: "বর্ষায় মেয়াদ বৃদ্ধি", descEn: "One attested 14-day grace extension when a verified flood hits; no reserve payout", descBn: "যাচাইকৃত বন্যায় একবার ১৪ দিনের বাড়তি সময়; কোনো রিজার্ভ অর্থ দেওয়া হয় না" },
  { id: "trust-peer", titleEn: "Mutual Joint Liability", titleBn: "পারস্পরিক জামিন বন্ধন", descEn: "Social underwriting outperforms solo app credit by +21.96%", descBn: "প্রতিবেশী জামিনে খেলাপি ঝুঁকি ৬০% কম" },
] as const;

export function OverviewScreen({
  onNavigate,
  onLaunchScenario,
  lang = "en",
  signedIn = false,
  onOpenLoan,
}: OverviewScreenProps) {
  const isBn = lang === "bn";
  const [heroScenario, setHeroScenario] = useState<ScenarioId>("valid");
  const [journeyTab, setJourneyTab] = useState<"journey" | "trust">("journey");
  const preview = SCENARIOS[heroScenario];
  const { list } = useLoanRequests(15_000, signedIn);
  const loans = signedIn && list ? featured(list.requests) : [];
  const [pickedId, setPickedId] = useState<string | null>(null);
  const picked = loans.find((r) => r.id === pickedId) ?? loans[0];
  const live = picked ? liveModel(picked, lang) : null;
  const targetPrincipal = live ? live.r.amountBdt : preview.merchant.invoice.principalBdt;
  const [displayPrincipal, setDisplayPrincipal] = useState<number>(targetPrincipal);

  useEffect(() => {
    if (
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
    ) {
      setDisplayPrincipal(targetPrincipal);
      return;
    }
    const startVal = Math.round(targetPrincipal * 0.65);
    const t0 = performance.now();
    const dur = 540;
    let rafId = 0;
    const step = (now: number) => {
      const p = Math.min(1, (now - t0) / dur);
      const eased = 1 - Math.pow(1 - p, 3);
      setDisplayPrincipal(startVal + (targetPrincipal - startVal) * eased);
      if (p < 1) rafId = window.requestAnimationFrame(step);
    };
    rafId = window.requestAnimationFrame(step);
    return () => window.cancelAnimationFrame(rafId);
  }, [targetPrincipal]);

  const overviewLegend: LegendItem[] =
    heroScenario === "blocked"
      ? [
        {
          label: isBn ? "সুরক্ষিত (০ ঝুঁকি)" : "Protected (Zero Risk)",
          color: "var(--kf-accent)",
          pattern: "hatch",
          hatchColor: "var(--kf-accent)",
        },
      ]
      : [
        { label: "Nasrin 40%", color: "var(--kf-good)" },
        { label: "Fatema 35%", color: "var(--kf-peer)" },
        { label: "Kamal 25%", color: "var(--kf-gold)" },
      ];

  const overviewRows: BarRow[] =
    heroScenario === "blocked"
      ? [
        {
          id: "blocked-row",
          label: "Syndicate",
          totalValueFormatted: taka(0, lang),
          segments: [
            {
              id: "blocked-seg",
              label: "Protected (Intercepted)",
              sharePct: 100,
              formattedValue: `${taka(45462.33, lang, 2)} Protected`,
              color: "var(--kf-accent)",
              pattern: "hatch",
              hatchColor: "var(--kf-accent)",
              description:
                "Security gate blocked unapproved payee before neighboring shops pledged capital.",
            },
          ],
        },
      ]
      : heroScenario === "wash"
        ? [
          {
            id: "wash-row",
            label: "Held",
            totalValueFormatted: "0%",
            segments: [
              {
                id: "wash-seg",
                label: "No facility created",
                sharePct: 100,
                formattedValue: `${taka(0, lang, 2)} Co-Staked`,
                color: "var(--kf-accent)",
                pattern: "hatch",
                hatchColor: "var(--kf-accent)",
                description: "Circular transfers in the borrower's own evidence held the request before any backer pledged.",
              },
            ],
          },
        ]
        : [
          {
            id: "co-signers-row",
            label: "Backers",
            totalValueFormatted: "100%",
            segments: [
              {
                id: "nasrin",
                label: "Nasrin Pharmacy",
                sharePct: 40.0,
                formattedValue: "৳18,184.93 (40%)",
                color: "var(--kf-good)",
                pattern: "solid",
                description:
                  "Anchor Guarantor: 40% statutory session cap. Expected utility: +৳169.85.",
              },
              {
                id: "fatema",
                label: "Fatema Textiles",
                sharePct: 35.0,
                formattedValue: "৳15,911.82 (35%)",
                color: "var(--kf-peer)",
                pattern: "solid",
                description:
                  "Lead Peer: 35% liability at 1.00% APR clearing yield. Expected utility: +৳64.12.",
              },
              {
                id: "kamal",
                label: "Kamal Agro",
                sharePct: 25.0,
                formattedValue: "৳11,365.58 (25%)",
                color: "var(--kf-gold)",
                pattern: "solid",
                description:
                  "Peer Guarantor: 25% absorbed to reach exact 100% quorum coverage in the labelled fixture. Expected utility: +৳51.40.",
              },
            ],
          },
        ];

  const heroToneAttr =
    heroScenario === "blocked" ? "bad" : heroScenario === "wash" ? "peer" : "good";
  const heroSignedCount = heroScenario === "blocked" ? 0 : 4;

  return (
    <main className="kf-page" aria-label="Protocol overview">
      {/* Hero Stage framed by Hub Ring watermark + geometric m-corner filigree */}
      <section
        className="kf-hero-stage kf-wm kf-wm--hub kf-wm-drift"
        style={{ "--wm-o": 0.045, "--wm-size": "420px", "--wm-x": "-60px", "--wm-y": "-90px" } as React.CSSProperties}
      >
        <svg
          width="48"
          height="48"
          className="pointer-events-none absolute top-3 left-3 opacity-35"
          aria-hidden="true"
        >
          <use href="/sprites/kendrafi-sprite-motifs.svg#m-corner" />
        </svg>

        <div className="kf-hero">
          <div className="kf-hero-copy">
            <button
              type="button"
              className="kf-hero-pill"
              onClick={() => onLaunchScenario("valid")}
            >
              <span className="kf-hero-pill-tag">{isBn ? "ঢাকা পাইলট" : "Dhaka Pilot"}</span>
              <span className={isBn ? "kf-bn-ui" : ""}>
                {isBn
                  ? "ক্ষুদ্র দোকানদারদের জন্য ৩০ দিনের পাইকারি পণ্য ঋণ"
                  : "30-day wholesale stock credit for local retailers"}
              </span>
              <Icon name="arrowRight" size={14} />
            </button>

            <h1 className={`kf-hero-title kf-display ${isBn ? "is-bn" : ""}`} lang={lang} data-testid={live ? "hero-live-title" : undefined}>
              {live ? (
                // The neighbour rate is flat for the whole loan term (rate table v1.2), never an APR.
                isBn ? (
                  <>
                    {live.r.role === "BORROWER" ? "আপনার" : `${live.r.borrower.shopName}-এর`} {taka(live.r.amountBdt, lang)} ঋণ{" "}
                    <span className="kf-hero-rate kf-tabular">{live.r.clearedRateBps === null ? "সর্বোচ্চ " : ""}{pct(live.rateBps / 100, lang)}</span> খরচে {live.r.tenorDays} দিনের জন্য,{" "}
                    <span className="kf-hero-phrase">{live.locked ? live.accepted.length : live.joined}টি প্রতিবেশী দোকানের জামিনে।</span>
                  </>
                ) : (
                  <>
                    {live.r.role === "BORROWER" ? "Your" : `${live.r.borrower.shopName}'s`} {taka(live.r.amountBdt, lang)} stock loan{" "}
                    {live.r.clearedRateBps === null ? "at up to " : "at "}
                    <span className="kf-hero-rate kf-tabular">{pct(live.rateBps / 100, lang)}</span> for {live.r.tenorDays} days,{" "}
                    backed by <span className="kf-hero-phrase">{live.locked ? live.accepted.length : live.joined} neighboring shops.</span>
                  </>
                )
              ) : isBn ? (
                <>
                  মাত্র <span className="kf-hero-rate kf-tabular">১২.৫০% সুদে</span> মালামাল কিনুন,{" "}
                  <span className="kf-hero-phrase">পাশের দোকানিদের জামিনে।</span>
                </>
              ) : (
                <>
                  Stock financing at <span className="kf-hero-rate kf-tabular">12.50% APR,</span>{" "}
                  backed by <span className="kf-hero-phrase">neighboring shops.</span>
                </>
              )}
            </h1>

            <p className={`kf-hero-lead ${isBn ? "kf-bn" : ""}`} lang={lang}>
              {isBn
                ? "কেন্দ্রফাই বাংলাদেশের ক্ষুদ্র ব্যবসায়ীদের ন্যায্য ৩০ দিনের শর্তে পাইকারি পণ্য তুলতে সাহায্য করে। প্রতিবেশী ৫টি দোকান মিলে জামিন দেয় এবং টাকা সরাসরি পাইকারের কাছে যায়—ফলে ২৭% মহাজনি সুদের চেয়ে খরচ অর্ধেকে নেমে আসে।"
                : "KendraFi helps small shopkeepers in Bangladesh restock inventory on fair 30-day terms. Neighboring merchants share the guarantee and payment goes straight to the supplier, cutting borrowing costs in half compared with 27% informal loans."}
            </p>

            <div className="kf-hero-actions">
              <button
                type="button"
                className="kf-btn kf-btn--brand kf-btn--go kf-btn--shine kf-btn--ripple"
                onClick={() => (live ? onOpenLoan?.(live.r.id, "backing") : onLaunchScenario(heroScenario))}
              >
                <span>
                  {live ? (
                    isBn ? <>আমার <em className="kf-btn-word">ঋণ</em> খুলুন</> : <>Open <em className="kf-btn-word">my loan</em></>
                  ) : isBn ? (
                    <>
                      লাইভ <em className="kf-btn-word">ওয়ার্কস্পেস</em> খুলুন
                    </>
                  ) : (
                    <>
                      Open <em className="kf-btn-word">Live Workspace</em>
                    </>
                  )}
                </span>
                <Icon name="arrowRight" size={16} />
              </button>
              <button
                type="button"
                className="kf-btn kf-btn--secondary"
                onClick={() => onNavigate("risk")}
              >
                <Icon name="chart" size={16} />
                <span>
                  {isBn ? (
                    <>
                      ৫,০০০ দোকানের <strong className="kf-btn-word-subtle">ঝুঁকি সমীক্ষা</strong> দেখুন
                    </>
                  ) : (
                    <>
                      Read <strong className="kf-btn-word-subtle">5,000-Shop Study</strong>
                    </>
                  )}
                </span>
              </button>
            </div>

            {/* Hero Tipsahi Thumbprint Guarantee Strip */}
            <div className="mt-5 flex flex-wrap items-center gap-4 rounded-xl border border-[var(--kf-line)] bg-[var(--kf-surface-2)] px-4 py-3">
              <SigningMark
                variant="tip"
                signed={live ? live.signed : heroSignedCount}
                total={live ? live.parties : 5}
                size={156}
                label={live ? `${live.signed} of ${live.parties} signed` : `${heroSignedCount} of 5 peer thumbprints inked`}
              />
              <div className="min-w-0" data-testid={live ? "hero-live-signatures" : undefined}>
                <div className="text-[13px] font-bold text-[var(--kf-ink)]">
                  {live
                    ? isBn ? `টিপসই ও জামিন স্বাক্ষর (${live.signed}/${live.parties})` : `Tipsahi proof (${live.signed} of ${live.parties} signed)`
                    : isBn
                      ? `টিপসই ও জামিন স্বাক্ষর (${heroSignedCount}/৫)`
                      : `Tipsahi Quorum Proof (${heroSignedCount} of 5 signed)`}
                </div>
                <div className="text-[13px] text-[var(--kf-mute)]">
                  {live
                    ? live.r.status === "LOCKED" && live.r.waitingConsents.length
                      ? isBn ? `সইয়ের অপেক্ষা: ${live.r.waitingConsents.join(", ")}` : `Waiting for: ${live.r.waitingConsents.join(", ")}`
                      : live.signed === live.parties && live.signed > 0
                        ? isBn ? "সবাই একই শর্তে সই করেছেন" : "Everyone signed the same terms"
                        : isBn ? "দর শেষ হলে সবাই চূড়ান্ত শর্তে সই করবেন" : "Everyone signs the final terms once bidding locks"
                    : isBn
                      ? "প্রতিবেশী দোকানদারের অনুমোদনে কাগজের রসিদ-নির্ভর ক্রেডিট"
                      : "Shop-backed commitment before direct supplier payment"}
                </div>
              </div>
            </div>
          </div>

          {/* Stacked-Paper Hero Loan Ticket with High-Contrast Deep Vault Header */}
          {live ? (
            <LiveTicket live={live} loans={loans} lang={lang} amount={displayPrincipal}
              onPick={setPickedId} onOpen={(view) => onOpenLoan?.(live.r.id, view)} />
          ) : (
          <aside className="kf-ledger-ticket" aria-label="Interactive facility preview">
            <article className="kf-loan kf-m-lift">
              <div className="kf-loan__vault">
                <div className="kf-loan__top">
                  <span className="kf-v2-chip kf-m-live" data-tone={heroToneAttr}>
                    {heroScenario === "blocked"
                      ? isBn
                        ? "বাতিল"
                        : "Blocked"
                      : heroScenario === "wash"
                        ? isBn
                          ? "হোল্ড"
                          : "Held"
                        : isBn
                          ? "অনুমোদিত"
                          : "Approved"}
                  </span>

                  <div
                    className="kf-vault-switch"
                    role="group"
                    aria-label="Preview scenario on hero card"
                  >
                    {(
                      [
                        { id: "valid", label: isBn ? "অনুমোদিত" : "Approved" },
                        { id: "blocked", label: isBn ? "বাতিল" : "Blocked" },
                        { id: "wash", label: isBn ? "হোল্ড" : "Held" },
                      ] as const
                    ).map((tab) => (
                      <button
                        key={tab.id}
                        type="button"
                        aria-pressed={heroScenario === tab.id}
                        className={heroScenario === tab.id ? "is-active" : ""}
                        onClick={() => setHeroScenario(tab.id)}
                      >
                        {tab.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="text-[13px] font-medium opacity-80 kf-num">
                  {isBn ? "উদাহরণ · ডেমো তথ্য" : "Example · demo data"}
                  {signedIn && list && (isBn ? " · আপনার প্রথম অনুরোধ এখানে দেখাবে" : " · your first request will show here")} · Loan #2026-001 · {preview.merchant.name} (
                  <span className="kf-bn">{preview.merchant.nameBn}</span>) →{" "}
                  {preview.merchant.invoice.supplier.split(" (")[0]}
                </div>

                <div className="kf-loan__head-grid">
                  <div>
                    <div className="kf-loan__amount kf-num">
                      {taka(displayPrincipal, lang, 2)}
                    </div>
                    <p className="kf-loan__lede">
                      {heroScenario === "blocked"
                        ? isBn
                          ? "অনিবন্ধিত বিক্রেতা রসিদ — কোনো টাকা ছাড় হয়নি"
                          : "Flagged invoice blocked — zero capital pledged"
                        : isBn
                          ? `৩০ দিনের স্টক ঋণ · ${preview.quorum.signedCount}`
                          : `30-day wholesale stock loan · ${preview.quorum.signedCount}`}
                    </p>
                  </div>

                  <div className="kf-loan__signmark">
                    <SigningMark
                      variant="seal"
                      signed={heroSignedCount}
                      size={78}
                      label={`${heroSignedCount} of 5 neighbours signed`}
                    />
                  </div>
                </div>
              </div>

              <div className="pt-1">
                <StackedBarChart
                  title={isBn ? "প্রতিবেশী জামিন ভাগ" : "Co-signer backing"}
                  subtitle={
                    heroScenario === "blocked"
                      ? isBn
                        ? "ঝুঁকির আগে আটকানো হয়েছে"
                        : "Stopped before backing"
                      : isBn
                        ? "১০০% সুরক্ষিত (৳৪৫,৪৬২.৩৩)"
                        : "100% covered (৳45,462.33)"
                  }
                  legend={overviewLegend}
                  rows={overviewRows}
                  labelWidth={62}
                  compact={true}
                />
              </div>

              <div className="kf-loan__stub">
                <div className="kf-row">
                  <span>{isBn ? "নগদ আয় অনুপাত" : "Cash-flow ratio"}</span>
                  <span
                    className={`kf-num ${heroScenario === "blocked"
                      ? "text-[var(--kf-accent-ink)]"
                      : "text-[var(--kf-good)]"
                      }`}
                  >
                    {heroScenario === "blocked"
                      ? preview.merchant.dscrLabel
                      : times(1.68, lang)}
                  </span>
                </div>
                <div className="kf-row">
                  <span>{isBn ? "পাইকার ডিসকাউন্ট (১.৫০%)" : "Supplier discount (1.50%)"}</span>
                  <span className="kf-num">−{taka(preview.settlement.mdrRebateBdt, lang, 2)}</span>
                </div>
                <div className="kf-row">
                  <span>
                    {heroScenario === "blocked"
                      ? isBn
                        ? "অনিবন্ধিত বিক্রেতাকে প্রদান"
                        : "Sent to unregistered seller"
                      : isBn
                        ? "সরাসরি পাইকারকে প্রদান"
                        : "Paid directly to supplier"}
                  </span>
                  <span
                    className={`kf-num ${heroScenario === "blocked"
                      ? "text-[var(--kf-accent-ink)]"
                      : "text-[var(--kf-good)]"
                      }`}
                  >
                    {taka(preview.settlement.netSupplierPayoutBdt, lang, 2)}
                  </span>
                </div>

                <button
                  type="button"
                  className="kf-ticket-cta kf-btn--go kf-btn--shine kf-btn--ripple mt-2"
                  onClick={() => onLaunchScenario(heroScenario)}
                >
                  <span>
                    {isBn
                      ? `ওয়ার্কস্পেসে ${preview.shortTitle} দেখুন`
                      : `Review ${preview.shortTitle} in Workspace`}
                  </span>
                  <Icon name="arrowRight" size={16} />
                </button>
              </div>
            </article>
          </aside>
          )}
        </div>
      </section>

      {/* Perforated Postage Stamp Benchmark Strip (.kf-stat + staggered .kf-m-rise + floating m-coins emblem) */}
      <section
        className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4 mb-6"
        aria-label="Protocol economic benchmarks"
      >
        <div className="kf-stat kf-m-rise" style={{ "--d": "0s" } as React.CSSProperties} data-tone="good">
          <div className="kf-stat__in">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[13px] font-semibold text-[var(--kf-mute)]">
                {isBn ? "বার্ষিক সুদের হার" : "Borrower rate"}
              </span>
              <div className="relative flex items-center justify-center">
                <span
                  aria-hidden="true"
                  className="kf-m-flicker absolute h-7 w-7 rounded-full bg-[var(--kf-gold)]"
                />
                <svg width="26" height="26" className="kf-m-float relative" aria-hidden="true">
                  <use href="/sprites/kendrafi-sprite-motifs.svg#m-coins" />
                </svg>
              </div>
            </div>
            <b>{pct(12.5, lang)} APR</b>
            <small>
              {isBn ? "মহাজনি ২৪–২৭% সুদের তুলনায় অর্ধেক" : "Compared with 24–27% informal lenders"}
            </small>
          </div>
        </div>

        <div className="kf-stat kf-m-rise" style={{ "--d": "0.12s" } as React.CSSProperties} data-tone="peer">
          <div className="kf-stat__in">
            <span className="text-[13px] font-semibold text-[var(--kf-mute)]">
              {isBn ? "ঝুঁকি মডেলের উন্নতি" : "Risk model lift"}
            </span>
            <b>+21.96% AUC</b>
            <small>
              {isBn ? "একক ঋণ অ্যাপের (০.৭১৯০) চেয়ে ০.৮৭৬৯" : "0.8769 vs 0.7190 solo loan apps"}
            </small>
          </div>
        </div>

        <div className="kf-stat kf-m-rise" style={{ "--d": "0.24s" } as React.CSSProperties}>
          <div className="kf-stat__in">
            <span className="text-[13px] font-semibold text-[var(--kf-mute)]">
              {isBn ? "দৈনিক কিস্তি" : "Daily installment"}
            </span>
            <b>{taka(1515.41, lang, 2)}</b>
            <small>
              {isBn ? "৩০ দিনে বিক্রি থেকে স্বয়ংক্রিয় জমা" : "Collected automatically over 30 days"}
            </small>
          </div>
        </div>

        <div className="kf-stat kf-m-rise" style={{ "--d": "0.36s" } as React.CSSProperties} data-tone="good">
          <div className="kf-stat__in">
            <span className="text-[13px] font-semibold text-[var(--kf-mute)]">
              {isBn ? "ব্যাংক খেলাপি হ্রাস" : "Default loss drop"}
            </span>
            <b>−60.76%</b>
            <small>
              {isBn ? "৪০ / ৩৫ / ২৫% প্রতিবেশী জামিনে সুরক্ষিত" : "Cushioned by 40 / 35 / 25% peer backing"}
            </small>
          </div>
        </div>
      </section>

      <div className="my-5 flex justify-center" aria-hidden="true">
        <svg width="300" height="36" className="opacity-70">
          <use href="/sprites/kendrafi-sprite-motifs.svg#m-alpana" />
        </svg>
      </div>

      {/* Interactive 3-Scenario Case Files (.kf-case + status seal medallions) */}
      <section className="kf-section">
        <div className="kf-section-header">
          <div>
            <h2 className={`kf-section-title kf-display ${isBn ? "kf-bn" : ""}`} lang={lang}>
              {isBn
                ? "অনুমোদন, জাল রসিদ প্রতিরোধ ও চক্রাকার লেনদেনের হোল্ড সরাসরি দেখুন।"
                : "Walk through an approval, a blocked scam receipt, and a circular-transfer hold."}
            </h2>
          </div>
          <p className="kf-section-desc">
            {isBn
              ? "যেকোনো কেস বেছে নিয়ে ধাপে ধাপে নিরাপত্তা ও প্রতিবেশী যাচাই প্রক্রিয়া দেখুন।"
              : "Pick any case file below — top rail pattern and wax seal show the outcome before you read the text."}
          </p>
        </div>

        <div className="kf-scenario-cards">
          {(["valid", "blocked", "wash"] as ScenarioId[]).map((key) => {
            const item = SCENARIOS[key];
            const caseStatus =
              key === "valid" ? "approved" : key === "blocked" ? "blocked" : "held";
            const statusSeal =
              key === "valid" ? "st-approved" : key === "blocked" ? "st-blocked" : "st-held";
            const stampWord = key === "valid" ? "Paid" : key === "blocked" ? "Blocked" : "Held";
            return (
              <article
                key={item.id}
                tabIndex={0}
                role="button"
                aria-label={`Open case: ${item.title}`}
                data-status={caseStatus}
                onClick={() => onLaunchScenario(key)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    onLaunchScenario(key);
                  }
                }}
                className="kf-case kf-m-stamp kf-m-rail kf-m-lift cursor-pointer"
              >
                <span className="kf-case__stamp kf-stamp">{stampWord}</span>
                <div className="flex items-center gap-2 text-[13px] font-mono font-bold text-[var(--kf-mute)]">
                  <svg width="24" height="24" className="shrink-0" aria-hidden="true">
                    <use href={`/sprites/kendrafi-sprite-status.svg#${statusSeal}`} />
                  </svg>
                  <span>
                    Case {item.number} · {item.fsmLabel}
                  </span>
                </div>
                <h3>{item.title}</h3>
                <p>{item.summary}</p>

                <div className="kf-case__foot">
                  <span>{item.outcomeHeadline}</span>
                  <button
                    type="button"
                    className="kf-inline-action kf-btn--go"
                    onClick={(e) => {
                      e.stopPropagation();
                      onLaunchScenario(key);
                    }}
                  >
                    <span>{isBn ? "দেখুন" : "Open case"}</span>
                    <Icon name="arrowRight" size={15} />
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      </section>

      {/* Animated Kantha Stitch Divider (.kf-m-march) */}
      <div className="my-5 flex justify-center" aria-hidden="true">
        <svg viewBox="0 0 320 20" width="320" height="20" className="max-w-full opacity-80">
          <path className="kf-m-march" d="M0 4h320" style={{ fill: "none", stroke: "var(--kf-accent)", strokeWidth: 2.5, strokeLinecap: "round", strokeDasharray: "10 6" }} />
          <path className="kf-m-march" d="M0 10h320" style={{ fill: "none", stroke: "var(--kf-peer)", strokeWidth: 2.5, strokeLinecap: "round", strokeDasharray: "10 6", animationDelay: "-0.4s" }} />
          <path className="kf-m-march" d="M0 16h320" style={{ fill: "none", stroke: "var(--kf-gold)", strokeWidth: 2.5, strokeLinecap: "round", strokeDasharray: "10 6", animationDelay: "-0.8s" }} />
        </svg>
      </div>

      {/* Loan Journey (6 steps) & Trust Layer (5 shields) Spot Illustration Showcase */}
      <section className="kf-section kf-wm kf-wm--seal kf-wm-drift rounded-2xl border border-[var(--kf-line)] bg-[var(--kf-surface)] p-5 shadow-[var(--shadow-card)]" style={{ "--wm-o": 0.045, "--wm-size": "240px", "--wm-x": "-30px", "--wm-y": "-40px" } as React.CSSProperties}>
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <div>
            <span className="kf-eyebrow-text">
              {isBn ? "প্রক্রিয়া ও নিরাপত্তা স্তর" : "How Shop Credit & Safety Work"}
            </span>
            <h2 className="text-xl font-bold font-display text-[var(--kf-ink)] mt-0.5">
              {journeyTab === "journey"
                ? isBn
                  ? "৬ ধাপে পাইকারি ঋণ থেকে পরিশোধ"
                  : "Six steps from voice request to direct settlement"
                : isBn
                  ? "৫টি স্বয়ংক্রিয় নিরাপত্তা স্তর"
                  : "Five zero-trust layers protecting every taka"}
            </h2>
          </div>

          <div className="kf-segmented" role="tablist" aria-label="Journey or trust layers">
            <button
              type="button"
              role="tab"
              aria-selected={journeyTab === "journey"}
              className={journeyTab === "journey" ? "is-active" : ""}
              onClick={() => setJourneyTab("journey")}
            >
              {isBn ? "৬ ধাপের যাত্রা" : "6-Step Flow"}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={journeyTab === "trust"}
              className={journeyTab === "trust" ? "is-active" : ""}
              onClick={() => setJourneyTab("trust")}
            >
              {isBn ? "৫ স্তরের সুরক্ষা" : "5 Trust Shields"}
            </button>
          </div>
        </div>

        <div
          className={`grid gap-3 ${journeyTab === "journey"
            ? "grid-cols-2 sm:grid-cols-3 lg:grid-cols-6"
            : "grid-cols-1 sm:grid-cols-3 lg:grid-cols-5"
            }`}
        >
          {(journeyTab === "journey" ? JOURNEY_STEPS : TRUST_PILLARS).map((step) => (
            <div
              key={step.id}
              className="flex min-h-[164px] flex-col items-start gap-2 rounded-xl border border-[var(--kf-line)] bg-[var(--kf-surface-2)] p-3.5"
            >
              <svg width="46" height="46" aria-hidden="true">
                <use href={`/sprites/kendrafi-sprite-journey.svg#${step.id}`} />
              </svg>
              <strong className="text-[13.5px] font-bold font-display text-[var(--kf-ink)] leading-snug">
                {isBn ? step.titleBn : step.titleEn}
              </strong>
              <span className="text-[12.5px] text-[var(--kf-mute)] leading-snug">
                {isBn ? step.descBn : step.descEn}
              </span>
            </div>
          ))}
        </div>
      </section>

      {/* Dhaka Kendra 5-Member Cooperative Roster (.kf-shop Shop Passports + Hub Orbit + Pointer 3D Tilt) */}
      <section className="kf-section">
        <div className="kf-section-header">
          <div className="flex items-center gap-3">
            <svg viewBox="0 0 72 72" width="44" height="44" className="shrink-0" aria-hidden="true">
              <circle cx="36" cy="36" r="26" style={{ fill: "none", stroke: "var(--kf-line)", strokeWidth: 1.5, strokeDasharray: "3 4" }} />
              <g className="kf-m-orbit" style={{ transformBox: "view-box", transformOrigin: "36px 36px" }}>
                {[0, 72, 144, 216, 288].map((deg) => {
                  const rad = ((-90 + deg) * Math.PI) / 180;
                  return (
                    <circle
                      key={deg}
                      cx={(36 + 24 * Math.cos(rad)).toFixed(1)}
                      cy={(36 + 24 * Math.sin(rad)).toFixed(1)}
                      r="4.5"
                      style={{ fill: "var(--kf-surface)", stroke: "var(--kf-peer)", strokeWidth: 2 }}
                    />
                  );
                })}
              </g>
              <circle cx="36" cy="36" r="9" style={{ fill: "var(--kf-accent)" }} />
            </svg>
            <h2 className={`kf-section-title kf-display ${isBn ? "kf-bn" : ""}`} lang={lang}>
              {isBn
                ? "পাশাপাশি ৫টি পরিচিত দোকান যারা একে অপরের ব্যবসার খোঁজ রাখে।"
                : "Five neighboring businesses that know each other's trade."}
            </h2>
          </div>
          <p className="kf-section-desc">
            {isBn
              ? "প্রতিটি দোকান জামিনের কঠোর সর্বোচ্চ সীমা ঠিক করে এবং কেবল নিয়মিত বিক্রির ক্ষেত্রেই জামিন দেয়।"
              : "Each shop sets a strict cap on how much it will guarantee and only backs a loan when daily sales are steady."}
          </p>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
          {KENDRA_AGENTS.map((agent) => {
            const roleAttr =
              agent.status === "borrower"
                ? "borrower"
                : agent.status === "abstained"
                  ? "sat-out"
                  : "backer";
            const shopSpriteId = SHOP_SPRITE_BY_AGENT[agent.id] || "shop-rice";
            return (
              <article
                key={agent.id}
                data-role={roleAttr}
                className="kf-shop kf-wm kf-wm--tip kf-m-tilt"
                style={{ "--wm-size": "32%", "--wm-o": 0.08, "--wm-x": "4%", "--wm-y": "14%" } as React.CSSProperties}
                onPointerMove={(e) => {
                  const r = e.currentTarget.getBoundingClientRect();
                  const dx = (e.clientX - r.left) / r.width - 0.5;
                  const dy = (e.clientY - r.top) / r.height - 0.5;
                  e.currentTarget.style.setProperty("--rx", `${(-dy * 6).toFixed(2)}deg`);
                  e.currentTarget.style.setProperty("--ry", `${(dx * 6).toFixed(2)}deg`);
                }}
                onPointerLeave={(e) => {
                  e.currentTarget.style.removeProperty("--rx");
                  e.currentTarget.style.removeProperty("--ry");
                }}
              >
                <div className="kf-shop__seal">{agent.initials}</div>
                <div className="min-w-0">
                  <h3>
                    {agent.name}
                    <span lang="bn">{agent.nameBn}</span>
                  </h3>
                  <p className="truncate">{agent.market}</p>
                </div>
                <span className="kf-shop__id">
                  <svg width="28" height="28" aria-hidden="true">
                    <use href={`/sprites/kendrafi-sprite-shops.svg#${shopSpriteId}`} />
                  </svg>
                  {agent.id}
                </span>

                <dl>
                  <div>
                    <dt>{isBn ? "দৈনিক বিক্রি" : "Daily sales"}</dt>
                    <dd>{taka(agent.dailyInflowBdt, lang)}</dd>
                  </div>
                  <div>
                    <dt>{isBn ? "ভূমিকা" : "Group role"}</dt>
                    <dd>
                      {agent.status === "borrower"
                        ? isBn
                          ? "ঋণগ্রহীতা"
                          : "Borrower"
                        : agent.status === "abstained"
                          ? isBn
                            ? "বিরত"
                            : "Sat out"
                          : `${agent.sharePct}% ${isBn ? "জামিন" : "backer"}`}
                    </dd>
                  </div>
                </dl>
              </article>
            );
          })}
        </div>
      </section>

      <div className="my-4 flex justify-center" aria-hidden="true">
        <svg width="300" height="24" className="opacity-65">
          <use href="/sprites/kendrafi-sprite-motifs.svg#m-jali-row" />
        </svg>
      </div>

      {/* Honest Evidence Provenance Matrix (.kf-proof + st-proven / st-synthetic / st-pending) */}
      <section className="kf-section" aria-label="Evidence provenance matrix">
        <div className="kf-section-header">
          <div>
            <span className="kf-eyebrow-text">
              {isBn ? "প্রমাণের মান ও স্বচ্ছতা" : "Verification Transparency"}
            </span>
            <h2 className={`kf-section-title kf-display ${isBn ? "kf-bn" : ""}`} lang={lang}>
              {isBn
                ? "কোন অংশ বাস্তবে প্রমাণিত এবং কোনটি মাঠ পর্যায়ের পাইলটের জন্য প্রস্তুত।"
                : "What is cryptographically proven vs. synthetic vs. pending field pilot."}
            </h2>
          </div>
          <p className="kf-section-desc">
            {isBn
              ? "আমরা কোনো কাল্পনিক মাঠের তথ্য দেখাই না—প্রতিটি দাবি আলাদাভাবে যাচাইযোগ্য।"
              : "Border encoding marks honesty level: solid for proven code, hatched for synthetic simulation, dashed for pending field items."}
          </p>
        </div>

        <div className="kf-scenario-cards">
          <article className="kf-proof" data-status="proven">
            <div className="flex items-center justify-between gap-2">
              <span className="kf-proof__tag">
                <Icon name="check" size={16} />
                {isBn ? "কোড ও ক্রিপ্টোগ্রাফিতে প্রমাণিত" : "Proven in Running Code"}
              </span>
              <svg width="28" height="28" aria-hidden="true">
                <use href="/sprites/kendrafi-sprite-status.svg#st-proven" />
              </svg>
            </div>
            <h3>{isBn ? "স্মার্ট কন্ট্র্যাক্ট, ZK ও MFS নিরাপত্তা" : "EVM Contracts, ZK Proofs & Signed MFS"}</h3>
            <p>
              {isBn
                ? "Solidity ৮.২০ বাইটকোড, EIP-712 ৪-সদস্য স্বাক্ষর, secp256k1 ZK প্রমাণ, এবং HMAC স্বাক্ষরিত bKash/Nagad ওয়েববুক ও SQLite কিস্তি লেজার সক্রিয়।"
                : "Compiled Solc 0.8.20 contracts verified in PyEVM, 16-bit secp256k1 range proofs, NumPy DSCR audit, HMAC-signed MFS webhooks & ACID installment ledger."}
            </p>
          </article>

          <article className="kf-proof" data-status="synthetic">
            <div className="flex items-center justify-between gap-2">
              <span className="kf-proof__tag">
                <Icon name="chart" size={16} />
                {isBn ? "সিন্থেটিক মেকানিজম সিমুলেশন" : "Synthetic Mechanism Simulation"}
              </span>
              <svg width="28" height="28" aria-hidden="true">
                <use href="/sprites/kendrafi-sprite-status.svg#st-synthetic" />
              </svg>
            </div>
            <h3>{isBn ? "৫,০০০ দোকান ও ৫-ফোল্ড স্ট্রেস টেস্ট" : "5,000-Shop Simulation & Stress Sweeps"}</h3>
            <p>
              {isBn
                ? "১,০০০টি সিনথেটিক ৫-দোকানি দলের ওপর ৫-ফোল্ড GroupKFold মেকানিজম সিমুলেশন, ৫%–৩৫% বন্যার ধাক্কাসহ। এটি বাস্তব ঋণ-ফলাফলের প্রমাণ নয়।"
                : "Cluster-isolated 5-fold GroupKFold mechanism simulation across 1,000 synthetic groups with 5%–35% regional monsoon flood stress. It is not evidence of real-world credit performance."}
            </p>
          </article>

          <article className="kf-proof" data-status="pending">
            <div className="flex items-center justify-between gap-2">
              <span className="kf-proof__tag">
                <Icon name="clock" size={16} />
                {isBn ? "পরবর্তী ধাপ: মাঠ পর্যায়ের পাইলট" : "Pending Live Field Pilot"}
              </span>
              <svg width="28" height="28" aria-hidden="true">
                <use href="/sprites/kendrafi-sprite-status.svg#st-pending" />
              </svg>
            </div>
            <h3>{isBn ? "কারওয়ান বাজার লাইভ পাইলট" : "Karwan Bazar Cohort & Testnet Gas"}</h3>
            <p>
              {isBn
                ? "৫-জন দোকানদারের ব্যবহারযোগ্যতা পরীক্ষা (USABILITY_PILOT_PROTOCOL), লাইভ bKash মার্চেন্ট ক্রেডেনশিয়াল ও পাবলিক Base Sepolia ডিপ্লয় বাকি আছে।"
                : "Awaiting live merchant cohort usability sessions, licensed bKash/Nagad sandbox keys, and Base Sepolia gas funding for public Blockscout broadcast."}
            </p>
          </article>
        </div>
      </section>

      {/* Bilingual Feature Note Card */}
      <section className="kf-section mt-6">
        <article className="kf-feature kf-wm kf-wm--kendra" style={{ "--wm-o": 0.055 } as React.CSSProperties}>
          <h3 lang="bn" className="is-bn">
            প্রতিবেশী দোকানের গ্যারান্টিতে সাশ্রয়ী স্টক ফাইন্যান্স
          </h3>
          <p lang="bn" className="is-bn">
            বাংলাদেশের ছোট দোকানদারদের জন্য ৩০ দিনের স্টক ঋণ, ১২.৫০% এপিআর। ৳৪৫,০০০ পাইকারি পণ্যে ১.৬৮× ক্যাশ-ফ্লো সুরক্ষা ও সরাসরি সরবরাহকারীকে পরিশোধ।
          </p>
        </article>
      </section>
    </main>
  );
}

// ---------------------------------------------------------------- the live ticket

function LiveTicket({ live, loans, lang, amount, onPick, onOpen }: {
  live: LiveHero;
  loans: LoanRequestView[];
  lang: UiLang;
  amount: number;
  onPick: (id: string) => void;
  onOpen: (view: "backing" | "safety" | "repayment" | "history") => void;
}) {
  const bn = lang === "bn";
  const t = (en: string, bnText: string) => (bn ? bnText : en);
  const r = live.r;
  const legend: LegendItem[] = live.segments.map((g, i) => ({ label: `${g.name} ${pct(g.bps / 100, lang, 0)}`, color: SEGMENT_COLORS[i % SEGMENT_COLORS.length] }));
  const covered = live.locked ? r.clearing!.covered_bps : null;
  const rows: BarRow[] = live.segments.length
    ? [{
        id: "live-backers",
        label: live.locked ? t("Backers", "জামিনদার") : t("Bids", "দর"),
        totalValueFormatted: covered === null ? t("so far", "এ পর্যন্ত") : pct(covered / 100, lang, 0),
        segments: live.segments.map((g, i) => ({
          id: g.id,
          label: g.name,
          sharePct: g.bps / 100,
          formattedValue: `${g.bdt === null ? "" : `${taka(g.bdt, lang, 2)} · `}${pct(g.bps / 100, lang)} @ ${pct(g.rateBps / 100, lang)}`,
          color: SEGMENT_COLORS[i % SEGMENT_COLORS.length],
          pattern: live.locked ? ("solid" as const) : ("hatch" as const),
          hatchColor: SEGMENT_COLORS[i % SEGMENT_COLORS.length],
          description: live.locked
            ? t(`Chosen by the clearing: ${pct(g.bps / 100, lang)} of the loan at ${pct(g.rateBps / 100, lang)}.`, `ক্লিয়ারিংয়ে বাছাই: ঋণের ${pct(g.bps / 100, lang)}, ${pct(g.rateBps / 100, lang)} রেটে।`)
            : t("Latest bid; the clearing decides at the round's end.", "সর্বশেষ দর; রাউন্ড শেষে ক্লিয়ারিং ঠিক করবে।"),
        })),
      }]
    : [{
        id: "live-empty", label: t("Backers", "জামিনদার"), totalValueFormatted: "0%",
        segments: [{ id: "none", label: t("No bids yet", "এখনো দর নেই"), sharePct: 100, formattedValue: t("Waiting for bids", "দরের অপেক্ষা"),
          color: "var(--kf-line)", pattern: "hatch" as const, hatchColor: "var(--kf-mute)", description: t("Neighbours bid once they accept the invite.", "আমন্ত্রণ গ্রহণের পর প্রতিবেশীরা দর দেবেন।") }],
      }];
  const paidOut = PAID_OUT.has(r.status);

  return (
    <aside className="kf-ledger-ticket" aria-label={t("Your neighbour loan", "আপনার প্রতিবেশী ঋণ")} data-testid="hero-live-ticket" data-status={r.status}>
      <article className="kf-loan kf-m-lift">
        <div className="kf-loan__vault">
          <div className="kf-loan__top">
            <span className="kf-v2-chip kf-m-live" data-tone={live.tone}>{bn ? live.status.bn : live.status.en}</span>
            {loans.length > 1 && (
              <div className="kf-vault-switch" role="group" aria-label={t("Choose a loan", "ঋণ বাছুন")}>
                {loans.map((l) => (
                  <button key={l.id} type="button" aria-pressed={l.id === r.id} className={l.id === r.id ? "is-active" : ""} onClick={() => onPick(l.id)}>
                    {l.role === "BORROWER" ? t("Mine", "আমার") : l.borrower.shopName.split(/\s+/)[0]}
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="text-[13px] font-medium opacity-80 kf-num">
            {t("Live", "লাইভ")} · {live.who} · {r.purpose} · {r.supplierId} ·{" "}
            {new Date(r.createdAt).toLocaleDateString(bn ? "bn-BD" : "en-GB", { day: "numeric", month: "short" })}
          </div>

          <div className="kf-loan__head-grid">
            <div>
              <div className="kf-loan__amount kf-num">{taka(amount, lang, 2)}</div>
              <p className="kf-loan__lede">
                {live.locked || live.signed
                  ? t(`${r.tenorDays}-day stock loan · ${live.signed} of ${live.parties} signed`, `${r.tenorDays} দিনের স্টক ঋণ · ${live.parties} জনের ${live.signed} জন সই করেছেন`)
                  : t(`${r.tenorDays}-day stock loan · ${live.joined} of ${r.members.length} neighbours joined · round ${r.round}`,
                    `${r.tenorDays} দিনের স্টক ঋণ · ${r.members.length} জনের ${live.joined} জন যোগ দিয়েছেন · রাউন্ড ${r.round}`)}
              </p>
            </div>
            <div className="kf-loan__signmark">
              <SigningMark variant="seal" signed={live.signed} total={live.parties} size={78} label={`${live.signed} of ${live.parties} signed`} />
            </div>
          </div>
        </div>

        <div className="pt-1">
          <StackedBarChart
            title={t("Co-signer backing", "প্রতিবেশী জামিন ভাগ")}
            subtitle={covered !== null
              ? t(`${pct(covered / 100, lang, 0)} covered (${taka(r.amountBdt, lang, 2)})`, `${pct(covered / 100, lang, 0)} সুরক্ষিত (${taka(r.amountBdt, lang, 2)})`)
              : t("Bids so far — provisional until the round closes", "এ পর্যন্ত দর — রাউন্ড শেষ না হওয়া পর্যন্ত অস্থায়ী")}
            legend={legend}
            rows={rows}
            labelWidth={62}
            compact={true}
          />
        </div>

        <div className="kf-loan__stub">
          <div className="kf-row">
            <span>{t("Cash-flow ratio", "নগদ আয় অনুপাত")}</span>
            <span className="kf-num text-[var(--kf-good)]">{r.rateDscr === null ? "—" : times(r.rateDscr, lang)}</span>
          </div>
          <div className="kf-row">
            <span>{r.clearedRateBps === null ? t("Rate limit (rate engine)", "রেটের সীমা (রেট ইঞ্জিন)") : t("Cleared rate · limit", "চূড়ান্ত রেট · সীমা")}</span>
            <span className="kf-num">
              {r.clearedRateBps === null ? pct(r.totalRateBps / 100, lang) : `${pct(r.clearedRateBps / 100, lang)} · ${pct(r.totalRateBps / 100, lang)}`}
            </span>
          </div>
          {live.locked && (
            <div className="kf-row">
              <span>{t("Fees to backers", "জামিনদারদের আয়")}</span>
              <span className="kf-num">{taka(r.clearing!.borrower_interest_bdt, lang, 2)}</span>
            </div>
          )}
          <div className="kf-row">
            <span>{paidOut ? t("Paid directly to supplier (test ledger)", "সরাসরি পাইকারকে প্রদান (টেস্ট লেজার)") : t("To the supplier, after the safety checks", "নিরাপত্তা যাচাইয়ের পর পাইকারকে")}</span>
            <span className={`kf-num ${paidOut ? "text-[var(--kf-good)]" : ""}`}>{paidOut ? taka(r.amountBdt, lang, 2) : t("Not paid yet", "এখনো নয়")}</span>
          </div>

          <button type="button" className="kf-ticket-cta kf-btn--go kf-btn--shine kf-btn--ripple mt-2" onClick={() => onOpen(live.cta.view)} data-testid="hero-live-cta">
            <span>{bn ? live.cta.bn : live.cta.en}</span>
            <Icon name="arrowRight" size={16} />
          </button>
        </div>
      </article>
    </aside>
  );
}
