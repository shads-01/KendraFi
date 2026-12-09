# IMPACT_ETHICS.md — Measurable Impact & Ethical AI Safeguards

**Target:** International AI Builders Congress 2026 — FinSphere AI / *SME Capital Engine*
**Rubric hook:** Real-World Impact + Ethical AI Compliance (20%) top band = *"High social return with documented ethical safeguards"* — measurable outcomes/KPIs, responsible data usage, bias mitigation, transparency in AI design.

All KPIs below are outputs of the committed synthetic mechanism simulation (`docs/backtest_results.json`, reproduced exactly on 2026-10-23, see `docs/TECHNICAL_DOCUMENTATION.md` §7.1). No invented numbers.

> **Scope, stated up front:** this is a **synthetic mechanism simulation**, not field evidence. The generator parameterises default propensity with the very mechanisms being tested (peer stake share, H_st gating, monsoon buffer), so part of the measured gap is **structural circularity** — disclosed in the artifact as `dataset_parameters.structural_circularity_disclosed = true`. The numbers show the mechanism behaves as designed inside a designed world; they do not measure real SME outcomes.

---

## 1. Measurable KPIs — "Faster Capital Access, Lower Defaults"

The congress challenge names two asks. KendraFi answers both with numbers from the same synthetic world for both models:

| Challenge Ask | KPI (1,000 Kendras / 5,000 merchants, seed-2026 synthetic mechanism simulation) | Solo MFS Baseline | KendraFi | Evidence |
| :--- | :--- | :---: | :---: | :--- |
| **Lower defaults** | ROC-AUC (default discrimination, within simulation) | 0.7190 | **0.8769** (+21.96% rel. vs solo MFS apps) | `docs/backtest_results.json` |
| | PR-AUC (high-default-rate precision) | 0.5903 | **0.8233** (+0.2330) | same |
| | Brier calibration error | 0.2018 | **0.1338** (−33.71% error) | same |
| | Net bank portfolio NPL loss | 27.21% | **10.68%** (−60.76%) | same |
| | Stress absorbed by peer stakes before lender loss | 0% | **31.31%** | same |
| **Faster capital access** | Time from Bangla voice note → on-chain escrow settlement (protocol capability, demo-measured) | MFI field cycle: days–weeks incl. officer visits & group meetings | **Single session; agent-mediated** | `docs/traces/scenario_a_valid_trace.json` |
| | Price of access | 24–27% APR | **12.50% APR** | `CONTEXT.md` §2 |
| **Access preserved responsibly** | Approval rate (does better risk just mean gate-keeping?) | 69.10% | **63.70%** — a *prudent* −5.4pt, not exclusionary rationing; assortative selection quality preserved | `docs/backtest_results.json` |

Direct impact story: a 45,000 BDT restock at 12.50% APR instead of ~27% saves the borrower ≈ 45,000 × 0.145 × 30/365 ≈ **537 BDT per cycle** — real money at Karwan Bazar margins. The peer guarantee is *priced, not free*: at the canonical 1.00% APR peer yield, a 35% stake earns ≈ 13.08 BDT against ≈ 238.68 BDT of expected loss on a 1.5% PD, i.e. **every staking peer is cash-negative without an explicit owner subsidy** (`compute_utility_breakdown`, 40%/35%/25% stakes are all negative). The product therefore requires a disclosed subsidy line — it does not sell itself as a profitable trade.

## 2. Documented Ethical Safeguards (each with its enforcement point)

| # | Safeguard | What it prevents | Where it is enforced (evidence) |
| :--- | :--- | :--- | :--- |
| 1 | **Zero-LLM Math Gate** — the language model may only transcribe audio/OCR to raw JSON; 100% of DSCR, Nash utilities, stakes, entropy compute in pure NumPy | LLM arithmetic hallucination entering a credit decision — no "set DSCR = 9.9" can ever work | `api/core/risk_engine.py` (Tier 2); tested in `tests/test_prompt04_risk_engine.py` (see `docs/VERIFICATION_PROOF.md`) |
| 2 | **Tier-0 Prompt-Injection Firewall** — regex + perplexity screening runs in *parallel* with the x402 KYB check, never short-circuited | Jailbroken receipts approving transfers to unverified wallets | Scenario B trace shows **both** `TIER0_PROMPT_INJECTION_DETECTED` **and** `X402_UNVERIFIED_SUPPLIER_ADDRESS`; `docs/traces/scenario_b_redteam_trace.json` |
| 3 | **Private-data isolation (RLS)** — `merchant_private_cashflows` has **zero** anon/authenticated policies; service-role only | Competitors or platform staff browsing merchants' raw profit margins | `supabase/migrations/20261015000000_kendra_zerotrust_schema.sql`; UI badge `[ZERO-TRUST RLS ISOLATED — SERVER/EDGE ONLY]` |
| 4 | **ZK privacy** — 16-bit Pedersen range proof proves projected solvency (v = 76,376 ≥ T = 56,828) without revealing cash flows | Forcing poor merchants to hand over raw books to get credit | `api/core/zk_fate_privacy.py`; verified in `tests/test_prompt05_zk_fate.py` |
| 5 | **Bounded agent authority** — ERC-4337 session keys cap any single agent at 40% liability (`maxAlphaBps = 4000`), on-chain | One AI agent concentration-risking the syndicate | `contracts/src/AgentSessionAccount.sol`, `KendraEscrow.sol` |
| 6 | **Immutable red-team audit** — `BEFORE UPDATE OR DELETE` trigger on `zerotrust_security_intercepts` | Tampering with adversarial-intercept logs after the fact | Supabase migration, §6 of schema |
| 7 | **Honest transaction evidence** — live RPC broadcasts are badged `[LIVE RPC BROADCAST]`; offline local runs are badged `[OFFLINE SIMULATION]` (`tx_hash = null`) and verified replays `[REPLAY OF VERIFIED TESTNET TX]` — never disguised | Demo theater masquerading as settlement | `api/core/chain_executor.py`; `docs/ONCHAIN_EXECUTION_EVIDENCE.md` §5 |
| 8 | **Exogenous-shock fairness** — covariant monsoon shock triggers reserve-backed bailout + 14-day grace with **no peer reputation slashing** | Punishing merchants for weather; agents mis-reading endogenous vs exogenous default | `contracts/src/KendraEscrow.sol` `triggerBesleyCoateBailout()`; Scenario C trace |
| 9 | **Responsible abstention** — a stressed agent (AGT-05, CV = 0.634 > 0.55) is *allowed and expected* to refuse, because a zero candidate stake produces zero cash utility and no continuation value is counted as enforceable cash | Over-indebtedness pressure on struggling merchants | `api/core/risk_engine.py` `compute_utility_breakdown`; `docs/traces/scenario_a_valid_trace.json` CNP log |

## 3. Bias Controls — Evidence of Neutrality

- **No protected-class features.** The underwriting feature set is fully enumerated in `docs/backtest_results.json` (`feature_importance_ranking`): peer-stake share, supplier KYB consistency, spatio-temporal entropy, invoice velocity, cashflow CV, monsoon buffer, inflow mean, DSCR, MFS transaction count. There is no gender, religion, ethnicity, age, or geography-of-origin feature anywhere in the model — the input schema (`api/core/schemas.py`) makes it structurally impossible to submit one.
- **Assortative weights are wealth-and-reliability based only:** $w_j = p_j \cdot \max(0, B_j)$ — a peer's guarantee capacity, not identity.
- **Deterministic and auditable by construction:** the same inputs always produce the same DSCR/stakes/utilities (pure NumPy, fixed constants) — no stochastic model drift to audit after the fact; reproducible end-to-end per `docs/VERIFICATION_PROOF.md`.
- **Known limitation, stated honestly:** the synthetic dataset (seed 2026) is calibrated, not field-collected, and its labels are produced by a mechanism that already contains the tested features (**structural circularity**, disclosed in `docs/backtest_results.json`). ZK proofs and on-chain guarantees make the *process* auditable; they never make false source data true. Real-world deployment requires fairness and accuracy testing on live MFS data before any production decisioning — recorded as a standing risk in `SCORECARD.md`.

---

*Evidence anchors: `docs/backtest_results.json`, `docs/traces/scenario_{a,b,c}_trace.json`, `docs/VERIFICATION_PROOF.md`, `supabase/migrations/20261015000000_kendra_zerotrust_schema.sql`, `docs/ONCHAIN_EXECUTION_EVIDENCE.md`, `CONTEXT.md` §2.*
