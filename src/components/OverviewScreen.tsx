"use client";

import { useState } from "react";
import {
  KENDRA_AGENTS,
  SCENARIOS,
  type ScenarioId,
  type UiLang,
  type ViewId,
} from "../data/kendraData";
import { Icon } from "./Icons";
import { StackedBarChart, type BarRow, type LegendItem } from "./StackedBarChart";

interface OverviewScreenProps {
  onNavigate: (view: ViewId) => void;
  onLaunchScenario: (scenario: ScenarioId) => void;
  lang?: UiLang;
}

export function OverviewScreen({
  onNavigate,
  onLaunchScenario,
  lang = "en",
}: OverviewScreenProps) {
  const isBn = lang === "bn";
  const [heroScenario, setHeroScenario] = useState<ScenarioId>("valid");
  const preview = SCENARIOS[heroScenario];

  const overviewLegend: LegendItem[] =
    heroScenario === "blocked"
      ? [
        { label: "Protected (Zero Risk)", color: "#C0502B", pattern: "hatch", hatchColor: "#C0502B" },
      ]
      : [
        { label: "Nasrin 40%", color: "#3653A5" },
        { label: "Fatema 35%", color: "#5271C2" },
        { label: "Kamal 25%", color: "#7B96D9" },
      ];

  const overviewRows: BarRow[] =
    heroScenario === "blocked"
      ? [
        {
          id: "blocked-row",
          label: "Syndicate",
          totalValueFormatted: "৳0 Risk",
          segments: [
            {
              id: "blocked-seg",
              label: "Protected (Intercepted)",
              sharePct: 100,
              formattedValue: "৳45,462.33 Protected",
              color: "#C0502B",
              pattern: "hatch",
              hatchColor: "#C0502B",
              description: "Security gate blocked unapproved payee before neighboring shops pledged capital.",
            },
          ],
        },
      ]
      : heroScenario === "bailout"
        ? [
          {
            id: "bailout-row",
            label: "Relief Pool",
            totalValueFormatted: "100%",
            segments: [
              {
                id: "bailout-seg",
                label: "Monsoon Cushion",
                sharePct: 100,
                formattedValue: "৳45,462.33 Co-Staked",
                color: "#3653A5",
                pattern: "solid",
                description: "Automated monsoon relief protocol redistributing repayment obligations.",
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
                color: "#3653A5",
                pattern: "solid",
                description: "Anchor Guarantor: 40% statutory session cap. Expected utility: +৳169.85.",
              },
              {
                id: "fatema",
                label: "Fatema Textiles",
                sharePct: 35.0,
                formattedValue: "৳15,911.82 (35%)",
                color: "#5271C2",
                pattern: "solid",
                description: "Lead Peer: 35% liability at 1.00% APR clearing yield. Expected utility: +৳64.12.",
              },
              {
                id: "kamal",
                label: "Kamal Agro",
                sharePct: 25.0,
                formattedValue: "৳11,365.58 (25%)",
                color: "#7B96D9",
                pattern: "solid",
                description: "Peer Guarantor: 25% absorbed to achieve exact 100% Nash equilibrium. Expected utility: +৳51.40.",
              },
            ],
          },
        ];

  return (
    <main className="kf-page" aria-label="Protocol overview">
      {/* Editorial Sovereign Hero + Live Reconciled Facility Ticket */}
      <section className="kf-hero-stage">
        <div className="kf-hero-grid-bg" aria-hidden="true" />
        <div className="kf-hero">
          <div className="kf-hero-copy">
            <button
              type="button"
              className="kf-hero-pill"
              onClick={() => onLaunchScenario("valid")}
            >
              <span className="kf-hero-pill-tag">{isBn ? "ঢাকা পাইলট" : "Dhaka Pilot"}</span>
              <span>
                {isBn
                  ? "ক্ষুদ্র দোকানদারদের জন্য ৩০ দিনের পাইকারি পণ্য ঋণ"
                  : "30-day wholesale stock credit for local retailers"}
              </span>
              <Icon name="arrowRight" size={14} />
            </button>

            <h1 className={`kf-hero-title ${isBn ? "is-bn" : ""}`}>
              {isBn ? (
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

            <p className="kf-hero-lead">
              {isBn
                ? "কেন্দ্রফাই বাংলাদেশের ক্ষুদ্র ব্যবসায়ীদের ন্যায্য ৩০ দিনের শর্তে পাইকারি পণ্য তুলতে সাহায্য করে। প্রতিবেশী ৫টি দোকান মিলে জামিন দেয় এবং টাকা সরাসরি পাইকারের কাছে যায়—ফলে ২৭% মহাজনি সুদের চেয়ে খরচ অর্ধেকে নেমে আসে।"
                : "KendraFi helps small shopkeepers in Bangladesh restock inventory on fair 30-day terms. Neighboring merchants share the guarantee and payment goes straight to the supplier, cutting borrowing costs in half compared with 27% informal loans."}
            </p>

            <div className="kf-hero-actions">
              <button
                type="button"
                className="kf-btn kf-btn--brand"
                onClick={() => onLaunchScenario(heroScenario)}
              >
                <span>
                  {isBn ? (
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
                onClick={() => onNavigate("backtest")}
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

            <div className="kf-hero-inline-metrics" aria-label="Headline protocol metrics">
              <div>
                <strong className="kf-tabular">1.68×</strong>
                <span>{isBn ? "নগদ আয় সুরক্ষা" : "Cash-flow coverage"}</span>
              </div>
              <div>
                <strong className="kf-tabular">+21.96%</strong>
                <span>{isBn ? "সঠিক ঝুঁকি নির্ণয়" : "Better risk accuracy"}</span>
              </div>
              <div>
                <strong className="kf-tabular">100%</strong>
                <span>{isBn ? "প্রতিবেশী জামিনদার" : "Backed by local peers"}</span>
              </div>
            </div>
          </div>

          {/* Botanical Vault + Alabaster Interactive Facility Ticket */}
          <aside className="kf-ledger-ticket" aria-label="Interactive facility preview">
            <div className={`kf-ticket-vault is-${preview.tone}`}>
              <div className="kf-ticket-vault-top">
                <span className="kf-vault-id kf-tabular">
                  Loan #2026-001 · {preview.merchant.name}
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
                      { id: "bailout", label: isBn ? "সহায়তা" : "Relief" },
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

              <div className="kf-vault-main">
                <div>
                  <span className="kf-vault-caption">
                    {heroScenario === "blocked"
                      ? "Flagged invoice request"
                      : "30-day wholesale stock loan"}
                  </span>
                  <div className="kf-vault-amount kf-tabular">
                    <span className="kf-currency-mark">৳</span>
                    {preview.merchant.invoice.principalBdt.toLocaleString()}
                    <span className="kf-decimals">.00</span>
                  </div>
                </div>
                <span className={`kf-vault-status is-${preview.tone}`}>
                  <Icon
                    name={
                      heroScenario === "blocked"
                        ? "shieldAlert"
                        : heroScenario === "bailout"
                          ? "cloudRain"
                          : "check"
                    }
                    size={14}
                  />
                  <span>{preview.quorum.signedCount}</span>
                </span>
              </div>

              <div className="kf-vault-meta">
                <span>
                  {preview.merchant.name} <em className="kf-bn">({preview.merchant.nameBn})</em>
                </span>
                <span className="kf-tabular">
                  → {preview.merchant.invoice.supplier.split(" (")[0]}
                </span>
              </div>
            </div>

            <div className="kf-ticket-body">
              <div className="kf-coverage-block">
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

              <dl className="kf-ticket-math">
                <div>
                  <dt>{isBn ? "নগদ আয় অনুপাত" : "Cash-flow ratio"}</dt>
                  <dd
                    className={`kf-tabular ${heroScenario === "blocked" ? "kf-text-danger" : "kf-text-valid"
                      }`}
                  >
                    {preview.merchant.dscrLabel}
                  </dd>
                </div>
                <div>
                  <dt>{isBn ? "পাইকার ডিসকাউন্ট (১.৫০%)" : "Supplier discount (1.50%)"}</dt>
                  <dd className="kf-tabular">−৳{preview.settlement.mdrRebateBdt.toFixed(2)}</dd>
                </div>
                <div className="kf-ticket-math-total">
                  <dt>
                    {heroScenario === "blocked"
                      ? isBn
                        ? "অনিবন্ধিত বিক্রেতাকে প্রদান"
                        : "Sent to unregistered seller"
                      : isBn
                        ? "সরাসরি পাইকারকে প্রদান"
                        : "Paid directly to supplier"}
                  </dt>
                  <dd
                    className={`kf-tabular ${heroScenario === "blocked" ? "kf-text-danger" : "kf-text-valid"
                      }`}
                  >
                    ৳
                    {preview.settlement.netSupplierPayoutBdt.toLocaleString("en-US", {
                      minimumFractionDigits: 2,
                    })}
                  </dd>
                </div>
              </dl>

              <button
                type="button"
                className="kf-ticket-cta"
                onClick={() => onLaunchScenario(heroScenario)}
              >
                <span>
                  Review{" "}
                  <em
                    className={`kf-btn-word ${heroScenario === "blocked"
                      ? "is-rose"
                      : heroScenario === "bailout"
                        ? "is-aqua"
                        : ""
                      }`}
                  >
                    {preview.shortTitle}
                  </em>{" "}
                  in Workspace
                </span>
                <Icon name="arrowRight" size={16} />
              </button>
            </div>
          </aside>
        </div>
      </section>

      {/* Reconciled 4-Metric Sovereign Benchmark Strip */}
      <section className="kf-proof-strip" aria-label="Protocol economic benchmarks">
        <div className="kf-proof-cell">
          <span className="kf-proof-label">{isBn ? "বার্ষিক সুদের হার" : "Borrower rate"}</span>
          <strong className="kf-proof-value kf-tabular">12.50% APR</strong>
          <span className="kf-proof-note">
            {isBn ? "মহাজনি ২৪–২৭% সুদের তুলনায় অর্ধেক" : "Compared with 24–27% informal lenders"}
          </span>
        </div>
        <div className="kf-proof-cell">
          <span className="kf-proof-label">{isBn ? "ঝুঁকি মডেলের উন্নতি" : "Risk model lift"}</span>
          <strong className="kf-proof-value kf-tabular">+21.96% AUC</strong>
          <span className="kf-proof-note">
            {isBn ? "একক ঋণ অ্যাপের (0.7190) চেয়ে 0.8769" : "0.8769 vs 0.7190 solo loan apps"}
          </span>
        </div>
        <div className="kf-proof-cell">
          <span className="kf-proof-label">{isBn ? "দৈনিক কিস্তি" : "Daily installment"}</span>
          <strong className="kf-proof-value kf-tabular">৳1,515.41</strong>
          <span className="kf-proof-note">
            {isBn ? "৩০ দিনে বিক্রি থেকে স্বয়ংক্রিয় জমা" : "Collected automatically over 30 days"}
          </span>
        </div>
        <div className="kf-proof-cell">
          <span className="kf-proof-label">{isBn ? "ব্যাংক খেলাপি হ্রাস" : "Default loss drop"}</span>
          <strong className="kf-proof-value kf-tabular">−60.76%</strong>
          <span className="kf-proof-note">
            {isBn ? "৪০ / ৩৫ / ২৫% প্রতিবেশী জামিনে সুরক্ষিত" : "Cushioned by 40 / 35 / 25% peer backing"}
          </span>
        </div>
      </section>

      {/* Interactive 3-Scenario Launchpad */}
      <section className="kf-section">
        <div className="kf-section-header">
          <div>
            <h2 className="kf-section-title">
              {isBn
                ? "অনুমোদন, জাল রসিদ প্রতিরোধ ও বন্যাকালীন সুরক্ষা সরাসরি দেখুন।"
                : "Walk through an approval, a blocked scam receipt, and flood relief."}
            </h2>
          </div>
          <p className="kf-section-desc">
            {isBn
              ? "যেকোনো কেস বেছে নিয়ে ধাপে ধাপে নিরাপত্তা ও প্রতিবেশী যাচাই প্রক্রিয়া দেখুন।"
              : "Pick any case below to open the workspace and see each verification check run step by step."}
          </p>
        </div>

        <div className="kf-scenario-cards">
          {(["valid", "blocked", "bailout"] as ScenarioId[]).map((key) => {
            const item = SCENARIOS[key];
            return (
              <article
                key={item.id}
                tabIndex={0}
                role="button"
                aria-label={`Open case: ${item.title}`}
                onClick={() => onLaunchScenario(key)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    onLaunchScenario(key);
                  }
                }}
                className={`kf-scenario-card kf-scenario-card--${item.tone}`}
              >
                <div className="kf-scenario-card-top">
                  <div className={`kf-icon-box kf-icon-box--${item.tone}`}>
                    <Icon
                      name={
                        key === "valid" ? "store" : key === "blocked" ? "shieldAlert" : "cloudRain"
                      }
                      size={18}
                    />
                  </div>
                  <span className={`kf-badge kf-badge--${item.tone}`}>{item.fsmLabel}</span>
                </div>

                <div className="kf-scenario-num kf-tabular">Case {item.number}</div>
                <h3 className="kf-card-title">{item.title}</h3>
                <p className="kf-card-body">{item.summary}</p>

                <div className="kf-scenario-card-foot">
                  <span className="kf-outcome-line">{item.outcomeHeadline}</span>
                  <button
                    type="button"
                    className="kf-inline-action"
                    onClick={(e) => {
                      e.stopPropagation();
                      onLaunchScenario(key);
                    }}
                  >
                    <span>Open this case</span>
                    <Icon name="arrowRight" size={15} />
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      </section>

      {/* Dhaka Kendra 5-Member Cooperative Roster */}
      <section className="kf-section">
        <div className="kf-section-header">
          <div>
            <h2 className="kf-section-title">
              {isBn
                ? "পাশাপাশি ৫টি পরিচিত দোকান যারা একে অপরের ব্যবসার খোঁজ রাখে।"
                : "Five neighboring businesses that know each other's trade."}
            </h2>
          </div>
          <p className="kf-section-desc">
            {isBn
              ? "প্রতিটি দোকান জামিনের কঠোর সর্বোচ্চ সীমা ঠিক করে এবং কেবল নিয়মিত বিক্রির ক্ষেত্রেই জামিন দেয়।"
              : "Each shop sets a strict cap on how much it will guarantee and only backs a loan when the borrower's daily sales are steady."}
          </p>
        </div>

        <div className="kf-roster-grid">
          {KENDRA_AGENTS.map((agent) => (
            <article key={agent.id} className="kf-roster-card">
              <div className="kf-roster-top">
                <div className={`kf-avatar kf-avatar--${agent.status}`}>{agent.initials}</div>
                <span className="kf-mono-id">{agent.id}</span>
              </div>
              <h3 className="kf-roster-name">
                {agent.name} <span className="kf-bn">{agent.nameBn}</span>
              </h3>
              <p className="kf-roster-market">{agent.market}</p>

              <dl className="kf-roster-stats">
                <div>
                  <dt>Daily sales</dt>
                  <dd className="kf-tabular">৳{agent.dailyInflowBdt.toLocaleString()}</dd>
                </div>
                <div>
                  <dt>Group role</dt>
                  <dd className="kf-tabular">
                    {agent.status === "borrower"
                      ? "Borrower"
                      : agent.status === "abstained"
                        ? "Sat out"
                        : `${agent.sharePct}% backer`}
                  </dd>
                </div>
              </dl>
            </article>
          ))}
        </div>
      </section>

      {/* Honest Evidence Provenance & Field Readiness Matrix */}
      <section className="kf-section" aria-label="Evidence provenance matrix">
        <div className="kf-section-header">
          <div>
            <span className="kf-eyebrow-text">
              {isBn ? "প্রমাণের মান ও স্বচ্ছতা" : "Verification Transparency"}
            </span>
            <h2 className="kf-section-title">
              {isBn
                ? "কোন অংশ বাস্তবে প্রমাণিত এবং কোনটি মাঠ পর্যায়ের পাইলটের জন্য প্রস্তুত।"
                : "What is cryptographically proven vs. synthetic vs. pending field pilot."}
            </h2>
          </div>
          <p className="kf-section-desc">
            {isBn
              ? "আমরা কোনো কাল্পনিক মাঠের তথ্য দেখাই না—প্রতিটি দাবি আলাদাভাবে যাচাইযোগ্য।"
              : "Zero inflated claims: every layer labels exact verification status honestly."}
          </p>
        </div>

        <div className="kf-scenario-cards">
          <article className="kf-roster-card">
            <span className="kf-badge kf-badge--valid">
              {isBn ? "কোড ও ক্রিপ্টোগ্রাফিতে প্রমাণিত" : "Proven in Running Code"}
            </span>
            <h3 className="kf-card-title" style={{ marginTop: "10px" }}>
              {isBn ? "স্মার্ট কন্ট্র্যাক্ট, ZK ও MFS নিরাপত্তা" : "EVM Contracts, ZK Proofs & Signed MFS"}
            </h3>
            <p className="kf-card-body">
              {isBn
                ? "Solidity ৮.২০ বাইটকোড, EIP-712 ৪-সদস্য স্বাক্ষর, secp256k1 ZK প্রমাণ, এবং HMAC স্বাক্ষরিত bKash/Nagad ওয়েববুক ও SQLite কিস্তি লেজার সক্রিয়।"
                : "Compiled Solc 0.8.20 contracts verified in PyEVM, 16-bit secp256k1 range proofs, NumPy DSCR audit, HMAC-signed MFS webhooks & ACID installment ledger."}
            </p>
          </article>

          <article className="kf-roster-card">
            <span className="kf-badge kf-badge--info">
              {isBn ? "সিন্থেটিক পরিসংখ্যান পরীক্ষা" : "Synthetic Empirical Backtest"}
            </span>
            <h3 className="kf-card-title" style={{ marginTop: "10px" }}>
              {isBn ? "৫,০০০ দোকান ও ৫-ফোল্ড স্ট্রেস টেস্ট" : "5,000-Shop Simulation & Stress Sweeps"}
            </h3>
            <p className="kf-card-body">
              {isBn
                ? "১,০০০টি ৫-দোকানি দলের ওপর ৫-ফোল্ড GroupKFold যাচাই (0.8795 AUC) এবং ৫%–৩৫% বন্যার ধাক্কায় ক্ষতি হ্রাস সিমুলেশনে প্রমাণিত।"
                : "Cluster-isolated 5-fold GroupKFold backtest (+21.96% AUC lift) across 1,000 synthetic groups with 5%–35% regional monsoon flood stress tests."}
            </p>
          </article>

          <article className="kf-roster-card">
            <span className="kf-badge kf-badge--warn">
              {isBn ? "পরবর্তী ধাপ: মাঠ পর্যায়ের পাইলট" : "Pending Live Field Pilot"}
            </span>
            <h3 className="kf-card-title" style={{ marginTop: "10px" }}>
              {isBn ? "কারওয়ান বাজার লাইভ পাইলট" : "Karwan Bazar Cohort & Testnet Gas"}
            </h3>
            <p className="kf-card-body">
              {isBn
                ? "৫-জন দোকানদারের ব্যবহারযোগ্যতা পরীক্ষা (USABILITY_PILOT_PROTOCOL), লাইভ bKash মার্চেন্ট ক্রেডেনশিয়াল ও পাবলিক Base Sepolia ডিপ্লয় বাকি আছে।"
                : "Awaiting live merchant cohort usability sessions, licensed bKash/Nagad sandbox keys, and Base Sepolia gas funding for public Blockscout broadcast."}
            </p>
          </article>
        </div>
      </section>
    </main>
  );
}
