# KendraFi — Bounded-Autonomy Blockchain Protocol Design

**Status:** Approved for implementation planning on 2026-12-08  
**Date:** 2026-12-08  
**Competition deadline:** 2026-12-26  
**Team:** five engineers/members

## 1. Intent

Preserve KendraFi's original differentiating idea:

> Five autonomous merchant agents evaluate risk, negotiate peer guarantees, sign within bounded authority, and settle supplier-directed SME working capital through blockchain-based smart accounts and escrow.

The objective is to make that idea **technically real, economically coherent, demonstrably secure, and credible to both judges and future pilot partners** without removing blockchain, autonomous agents, ZK proofs, CNP negotiation, or the Bangla merchant experience.

This is not a pivot to a conventional lending dashboard. It is a hardening of the original protocol.

## 2. User decisions already made

- Blockchain and autonomous agents are non-negotiable product features, not optional decorations.
- The original five-persona, peer-guarantee, direct-supplier-settlement concept should remain.
- The design should serve both contest success and a feasible subsequent real-world pilot.
- Planning must include research, implementation, verification, and five-person execution responsibilities.

## 3. Approaches considered

### A. Regulated lender-partner inventory-finance SaaS

Blockchain and agent autonomy move out of the critical path. This is operationally simpler but rejects the user's chosen differentiator.

### B. Supplier-led trade credit

A wholesaler provides credit and KendraFi manages scoring and collections. This narrows the capital problem but weakens the autonomous peer-syndicate protocol.

### C. Bounded-autonomy blockchain protocol — selected

Keep autonomous agents and blockchain at the center, but bound their authority, make their execution and default lifecycle real, distinguish test tokens from money, and defer only the components that require regulated production infrastructure.

## 4. Goals

1. Demonstrate genuine autonomous agent decisions with signed, reproducible evidence.
2. Deploy and verify the contracts on Base Sepolia and execute real EntryPoint v0.7 UserOperations.
3. Preserve the canonical Scenario A amounts and 40%/35%/25% allocation as an explicitly fully collateralized demonstration.
4. Add the ordinary-default recovery mechanism that makes peer collateral economically meaningful.
5. Separate adversarial/wash holds from weather relief and prevent any hold from creating a loan.
6. Bind every displayed proof, signature, negotiation message, and state to actual execution evidence.
7. Keep valueless test BDTc and synthetic merchant data clearly distinct from real BDT and real-world validation.
8. Establish a credible subsequent path through a regulated bank/MFI pilot.

## 5. Non-goals before the contest

- Real-money lending, redemption, trading, or claims that test BDTc is backed BDT.
- Production bKash/Nagad settlement or real borrower disbursement.
- A claim of commercial e-loan launch without the required bank process and six-month pilot.
- Capital-efficient partial-collateral production economics.
- A formal cryptographic audit of the custom CDS94 implementation.
- A real federated FATE deployment, PSI protocol, weather oracle network, or x402 payment integration; these names must not be applied to simpler local stand-ins.
- Five independently hosted production organizations. Demo agents may be co-located if that limitation is disclosed.
- Full production collections, reinsurance, recovery, restructuring, and legal-enforcement automation.

## 6. Anti-goals

- A scripted negotiation presented as independent deliberation or a proven Nash equilibrium.
- An ordinary EOA relayer transaction presented as ERC-4337 execution.
- A successful database state after an unconfirmed or failed chain transaction.
- A wash/fraud hold that creates or bails out a facility.
- Synthetic model uplift presented as empirical merchant performance.
- A valid range proof over arbitrary server input presented as proof of real-world solvency.
- Hidden capital requirements, reserve shortfalls, or custodial key concentration.
- Static UI proof artifacts shown for requests that never generated them.

## 7. Research findings that shape the design

### 7.1 Bangladesh Bank virtual-asset boundary

Bangladesh Bank FE Circular No. 24 of 15 September 2022 states that virtual currencies are not approved foreign exchange/currency and prohibits obtaining, exchanging, transferring, trading, and facilitating virtual assets/currencies within its regulatory scope.

Source: https://www.bb.org.bd/mediaroom/circulars/fepd/sep152022fepd24e.pdf

**Design consequence:** the contest uses valueless test BDTc on Base Sepolia with no sale, redemption, fiat conversion, or real-value claim. A production token requires separate Bangladesh legal, banking, custody, and regulatory approval; it is not assumed feasible.

### 7.2 Digital-lending path

Bangladesh Bank BRPD-1 Circular No. 11 of 11 May 2026 permits scheduled banks to commercially launch an e-loan subject to conditions including:

- Maximum BDT 50,000 per customer and 12-month maximum tenor.
- End-to-end digital onboarding through recovery.
- Digital identity/consent and bank-approved platforms.
- Product disclosure, credit reporting, risk and AML/CFT controls.
- Third-party/outsourcing compliance.
- Customer and loan data stored in Bangladesh.
- A minimum six-month pilot and board-approved Product Program Guidelines before commercial launch.

Source: https://www.bb.org.bd/mediaroom/circulars/brpd/may112026brpd-111e.pdf

**Design consequence:** the canonical BDT 45,000 facility fits the amount ceiling, but real deployment belongs inside a regulated bank pilot, not an independent public token launch. Raw biometric data must not be stored by KendraFi agents.

### 7.3 Direct-biller precedent and its limit

BRPD-1 Circular No. 17 of 6 September 2026 introduces e-Payment Credit with direct payment to designated billers and alternative digital credit scoring. It covers defined payment obligations up to BDT 10,000, not wholesale inventory finance.

Source: https://www.bb.org.bd/mediaroom/circulars/brpd/sep062026brpd-117e.pdf

**Design consequence:** direct supplier payment has a conceptual regulatory precedent, but this circular is not evidence that KendraFi's wholesale facility is automatically permitted.

### 7.4 bKash capabilities

Official bKash documentation supports tokenized payment agreements, repeat payments, signed IPN/webhooks, and query/search APIs. Callbacks are not final proof; Execute or Query must establish actual status, and timeout handling must avoid duplicate payments. Webhook provisioning requires bKash onboarding/support.

Sources:

- https://developer.bka.sh/docs/tokenized-with-agreement.md
- https://developer.bka.sh/page/instant-payment-notification.md
- https://developer.bka.sh/docs/query-search-apis.md

**Design consequence:** the existing simulated HMAC adapter remains explicitly simulated. A real provider adapter must implement agreement, Execute/Query, signature verification, idempotency, reconciliation, and timeout handling.

### 7.5 ERC-4337 path

ERC-4337 defines UserOperations, EntryPoint validation/execution, bundlers, nonces, and paymasters. Current `permissionless` documentation supports custom smart-account implementations, UserOperation signing, bundler submission, and optional paymaster sponsorship.

Sources:

- https://eips.ethereum.org/EIPS/eip-4337
- `/pimlicolabs/permissionless.js` documentation retrieved through Context7

**Design consequence:** use canonical EntryPoint v0.7 and an existing bundler; do not write a bundler. A short provider spike must prove Base Sepolia support before full integration.

## 8. Feasibility assessment

| Target | Feasibility | Conditions |
|---|---|---|
| Real Base Sepolia testnet escrow | High | Testnet ETH, fresh keys, deployment and source verification |
| Real borrower UserOperations | High with focused scope | Canonical EntryPoint v0.7, working bundler, custom account adapter, tests |
| Five autonomous policy agents | High for a co-located demo | Separate decision logic and keys, real bid/reject/re-evaluation paths, honest co-location disclosure |
| Fully collateralized canonical peer guarantee | High technically; low capital efficiency | Display full capital stack and add default liquidation |
| Real merchant pilot after contest | Medium | Bank/MFI partner, legal consent, local data, signed source data, operations and six-month pilot |
| Real-value public BDTc launch | Not approved for planning | Explicit legal/regulatory path would be required; do not attempt |
| Capital-efficient production syndicate | Later | Risk-based margin, enforceable contingent liabilities, aggregate exposure and collections |
| Empirical performance claims | Not currently supported | Real historical outcomes and time/group-held-out evaluation |

## 9. Target architecture

```text
Merchant voice/invoice
        │
        ▼
Tier-0 perception + parallel injection/supplier screens
        │
        ▼
Deterministic risk report + authenticated data/model commitments
        │
        ▼
CFP containing complete proposed facility terms
        │
        ├── AGT-02 policy engine → signed bid / abstention
        ├── AGT-03 policy engine → signed bid / abstention
        ├── AGT-04 policy engine → signed bid / abstention
        └── AGT-05 policy engine → signed bid / abstention
        │
        ▼
Deterministic allocation + genuine re-evaluation / no-deal branch
        │
        ▼
Each agent validates and signs final complete terms independently
        │
        ▼
Borrower smart account → EntryPoint v0.7 UserOperation → escrow
        │                                      │
        │                                      ├─ capital-pool principal funding
        │                                      ├─ guarantor collateral lock
        │                                      ├─ supplier payout
        │                                      └─ policy and full-terms verification
        ▼
Borrower repayment UserOperation / default liquidation / weather relief
        │
        ▼
Confirmed chain state + off-chain evidence + role-specific UI
```

## 10. Autonomous-agent model

### 10.1 Autonomy means bounded independent execution

Each agent can independently:

- Evaluate a CFP using its own policy and permitted evidence.
- Set maximum liability, minimum yield, concentration limits, and abstention conditions.
- Accept, reduce, reject, or re-evaluate an allocation.
- Sign final terms only after validating them.
- Execute permitted operations through its session key.

Each agent cannot:

- Change NumPy risk results or LLM-extracted evidence after the deterministic gate.
- Select arbitrary suppliers or payout destinations.
- Exceed liability, target, selector, expiry, or transaction policies.
- Finalize a deal when coverage or required consents are missing.
- Override security holds, weather evidence, or chain receipts.

Human owners establish mandates and emergency revocation. No per-transaction human approval is required within those mandates.

### 10.2 Actual CNP loop

1. **Round 1 — CFP and bids:** the orchestrator sends identical complete draft terms and evidence commitments. Each peer returns a signed bid or abstention computed by its own policy.
2. **Allocation:** a deterministic allocator checks coverage, caps, reservation yields, and concentration. It does not invent agent consent.
3. **Round 2 — clearing/re-evaluation:** if coverage is insufficient, the allocator offers revised terms. Every invited agent recomputes utility at the actual terms. Clearing yield must be at least the highest accepted reservation yield.
4. **No-deal branch:** if no feasible full-coverage allocation exists, negotiation terminates without escrow.
5. **Round 3 — final consent:** each agent validates the final complete package and signs it. The UI calls this `QUORUM_LOCKED`, not a proven Nash equilibrium.

### 10.3 Independence and custody

For the contest:

- Use five distinct account owners, session keys, policy configurations, and decision modules/workers.
- A central signer dictionary must not generate every agent's signature.
- Co-location on one demo host is acceptable only if disclosed; production requires separate signer services and KMS/HSM/MPC custody.
- Require fresh explicitly configured keys outside local chain ID 31337; public Anvil keys must never authorize testnet operations.

## 11. Smart-account and escrow design

### 11.1 Real account identity

- Each `AgentSessionAccount` address is the corresponding borrower/guarantor identity.
- `KendraEscrow.agentSessionSigner[smartAccount]` maps to the authorized session EOA.
- Collateral and repayment balances are held by the smart-account addresses.
- Account owners register bounded session policies before agents can act.
- Custodial demo ownership must be disclosed if any accounts remain relayer-owned.

### 11.2 Required policy enforcement

`AgentSessionAccount` must:

- Require a nonzero exact allowed target.
- Permit only intended inner function selectors.
- Decode facility calldata and require the account to be the borrower or relevant guarantor.
- Enforce stake/gross-repayment policy from calldata, not only through a separate view helper.
- Prevent session-signed collateral withdrawal unless separately and explicitly authorized.
- Enforce expiry and revocation during UserOperation validation.

`KendraEscrow` must also query account policy so direct EIP-712 authorization cannot bypass expired/revoked session state.

### 11.3 Real EntryPoint execution

The minimum credible contest proof is:

1. Borrower smart account submits origination through canonical EntryPoint v0.7.
2. Borrower smart account later submits repayment from its own test-BDTc balance.
3. Guarantor policies are enforced on-chain and guarantor signatures are independently produced.
4. The system publishes UserOperation hashes, containing transaction hashes, receipts, events, and post-state reads.

Do not claim four UserOperations unless guarantor acceptance operations are also implemented. Four independent EIP-712 consents plus one borrower UserOperation is an honest minimum.

### 11.4 Complete signed terms

Bind borrower and guarantor signatures to a canonical terms hash containing:

- Facility ID and nonce
- Borrower, supplier, funder, and guarantors
- Principal and gross repayment
- Tenor and due date
- Peer yield and allocation
- Authorization expiry
- Risk-report hash and ZK-proof hash
- Risk-model/code version
- Chain and verifying-contract domain

The contract recomputes the terms hash and rejects expiry or any changed field. The UI must disclose that risk and ZK verification occurs off-chain; the chain binds the attestation but does not independently recompute merchant cash flows.

### 11.5 Capital-pool funding and repayment

The origination call must name the authorized capital pool explicitly. The borrower account must not accidentally become the lender merely because it submits the UserOperation.

Repayment submitted by the borrower account must use the borrower account's test BDTc, not relayer funds. Future off-chain MFS repayment must be represented as a separate treasury bridge/reconciliation process, never mislabeled as borrower-funded chain repayment.

## 12. Lending lifecycle and loss mechanics

### 12.1 Ordinary default — contest requirement

Add:

- `dueAt = startTime + tenorDays`
- A defined ordinary grace period
- `DEFAULTED` status
- A default function callable only after due date plus grace
- Pro-rata liquidation of locked guarantor collateral for outstanding exposure
- Funder recovery from collected repayments and liquidated collateral
- Residual-collateral release, no peer yield on default, and no second liquidation

This minimal path is necessary before claiming peer loss absorption. Production later adds restructuring, recovery, subsequent collections, write-offs, and unsecured deficiencies.

### 12.2 Fraud/wash hold

Sybil/wash suspicion produces a terminal underwriting hold or stepped-up review. It must never:

- Create a facility
- Trigger monsoon relief
- Release collateral
- Pay a supplier or reserve

### 12.3 Monsoon relief

Monsoon relief applies only to an existing `ACTIVE` facility. Prefer:

1. Signed/test-labelled weather attestation.
2. A 14-day payment extension with collateral remaining locked.
3. Explicit reserve coverage, event/facility caps, residual obligations, and shortfall display if a later bailout occurs.

No automatic facility creation is allowed. The original immediate debt-cancellation behavior and the 14-day grace claim must not remain conflated.

## 13. Economics and claims

### 13.1 Canonical contest demonstration

Keep:

- Principal: BDT 45,000.00 test units
- Gross repayment: BDT 45,462.33 test units
- Guarantor allocations: 40%/35%/25%
- Full gross-repayment collateral
- Supplier payout and MDR amounts

Display the complete capital stack:

- Principal funding: 45,000.00
- Guarantor collateral: 45,462.33
- Total encumbered liquidity: **90,462.33**

Describe this as a **fully collateralized protocol demonstration**, not capital-efficient financial inclusion.

### 13.2 Utility and yield corrections

- Remove canonical early-return utility constants.
- Evaluate every candidate against zero-stake utility; an agent's abstention utility at zero stake is zero.
- Do not include continuation value unless it is contractually enforceable.
- Align Python and Solidity on whether yield accrues on principal or gross-repayment stakes.
- Compute expected loss using consistent PD, horizon, exposure, recovery, and guarantor-correlation assumptions.
- Remove `Nash equilibrium` unless deviation incentives are actually checked.
- Fix the Round-1 1.05% reservation versus Round-2 1.00% contradiction.

### 13.3 Production economics — later

Separate maximum contingent guarantee liability from locked cash margin. Use risk-based margin, aggregate exposure caps, guarantor-default risk, concentration limits, external catastrophe capacity, and enforceable collections. This is how later versions address the 2.01× liquidity encumbrance without weakening the canonical demo.

## 14. Risk, data, ZK, and analytics boundaries

### 14.1 Source-data truth

HMAC proves which server sent bytes, not whether sales, invoices, deliveries, or weather occurred. Production requires signed MFS statements/webhooks, supplier-signed invoice and delivery evidence, and independent weather attestations.

### 14.2 Risk-engine corrections

- Reconstruct per-borrower, per-direction, timestamped cash flows after wash filtering; do not subtract one multi-agent wash total evenly across all days.
- Treat missing entropy evidence as `INSUFFICIENT_EVIDENCE`/review, not healthy defaults.
- Treat entropy as an anomaly heuristic, not proof of collusion.
- Calibrate PD and DSCR together; do not combine unrelated fixed survival probabilities with utility calculations.
- Add seasonality, correlated-shock, existing-debt, and data-quality handling before real underwriting.

### 14.3 ZK scope

The current proof demonstrates a range statement over a server-computed integer. To make it meaningful:

- Bind the proof to facility, borrower, timestamped data root, model version, threshold, and unit/quantization.
- Set verification flags only after independent verification succeeds.
- Do not claim the chain verified the proof unless it actually does so.
- Keep raw cash flows off-chain and minimize public addresses/metadata.

Do not call the fixed local sigmoid an operating FATE federation, or the supplier HMAC token PSI, without implementing those protocols.

### 14.4 Backtest scope

Rename the current output **synthetic mechanism simulation**. Its ground truth rewards the same mechanisms later used as predictors, so GroupKFold does not establish empirical or causal uplift.

Keep it for sensitivity/tail analysis. Real performance claims require historical outcomes with time- and group-held-out evaluation and BDT-denominated exposure, recovery, reserve, and loss accounting.

## 15. State consistency and transaction evidence

Introduce explicit distinctions such as:

- `OFFCHAIN_PAID`
- `CHAIN_SETTLEMENT_PENDING`
- `CHAIN_SETTLEMENT_FAILED`
- `CHAIN_SETTLED`
- `REPAID`
- `DEFAULTED`
- `GRACE_EXTENDED`
- `BAILED_OUT`

Rules:

- Never finalize repayment or bailout before confirmed receipt and post-state verification.
- A receipt timeout is `PENDING`, not automatic failure or success.
- Simulation is labelled in the ledger and cannot masquerade as an ordinary live facility.
- Replay evidence binds to exact facility and terms hashes.
- Use one serialized relayer worker for the contest; preflight before nonce allocation and avoid unproven distributed nonce claims.
- Production later adds a durable outbox, idempotency, RPC redundancy, replacement transactions, reorg/finality handling, and double-entry treasury reconciliation.

## 16. Product and UI design

Retain the judge command center, but bind all content to the active execution:

- CNP messages come from actual agent responses.
- Peer votes and allocations come from the final accepted package.
- ZK cards appear only when a proof was produced and verified for that request.
- Signer proofs come from actual signatures; no static fallback signatures.
- FSM state comes from actual state transitions, not timers.
- Technical failure cannot show approved/paid/100%-backed states.
- Scenario B and wash holds show no fabricated downstream proof.
- Custom principal, tenor, supplier, and persona propagate through every panel and receipt.
- Full capital stack, reserve shortfall, data provenance, and autonomy/custody limits are visible through progressive disclosure.

Role-specific experiences:

- Merchant: request, mandate, consent, status, repayment, appeal.
- Guarantor: policy, liability, evidence, explicit consent, outcome.
- Supplier: invoice/delivery and settlement verification.
- Judge/operator: full protocol and evidence view.

## 17. Security and governance

### Contest minimum

- Exact selector/target/stake/expiry/revocation enforcement
- Fresh testnet keys and no public fallback keys
- Supplier and agent registries for the fixed demo syndicate
- Complete signed terms and authorization deadlines
- No chain/database success divergence
- Serialized relayer and post-state reconciliation
- Simulation and replay labels
- Source verification and independent red-team checklist
- Fuzz/invariant tests for caps, replay, signature forgery, default, and reserve behavior

### Production requirements

- Multisig/timelocked governance and monitored emergency pause
- Independent agent signer custody and registered Kendra membership
- Bangladesh-based customer/loan-data storage and bank-approved eKYC
- Multisig supplier/weather governance and dispute handling
- External Solidity/AA/cryptographic audits
- Formal threat modeling for collusion, Byzantine agents, treasury shortfalls, and correlated defaults

## 18. Five-person execution responsibilities

### Lead 1 — Contracts, AA, and chain evidence

- Escrow/account policy and full-terms changes
- Default and monsoon lifecycle
- Canonical EntryPoint integration and deployment
- Contract fuzz/invariant tests and Blockscout evidence

### Lead 2 — Autonomous agents and backend lifecycle

- Independent policy agents and real CNP loop
- Agent signature services and no-deal/timeout paths
- Chain/database state machine and reconciliation
- Simulated MFS adapter boundary and trace exports

### Lead 3 — Risk, economics, ZK, and data

- Utility/yield corrections and economic accounting
- Risk/data provenance and ZK binding
- Default/reserve scenario datasets
- Honest simulation/backtest labeling and validation

### Lead 4 — Product, UI, and merchant validation

- Evidence-bound UI and role-specific consent/status flows
- Full capital-stack and limitation disclosures
- Bangla merchant/guarantor/supplier usability
- Five-shopkeeper sessions and presentation assets

### Lead 5 — Security, integrations, CI, and delivery

- Fresh-environment CI, dependency audit, Supabase/RLS verification
- Bundler/paymaster/provider and bKash sandbox research
- Independent red-team coordination and deployment runbooks
- Partner/legal outreach, verification matrix, and submission checklist

Cross-review:

- Lead 1 ↔ Lead 3: economic and contract invariants
- Lead 2 ↔ Lead 4: API schemas and evidence-bound rendering
- Lead 5: independent final verification, not self-authored success claims
- External-facing research/outreach is shared and assigned explicitly, not assumed to happen by itself

## 19. Delivery sequence and gates

### Phase 0 — Feasibility locks and truth baseline (Dec 8–9)

- Approve this design and test-token boundary.
- Prove hosted bundler/paymaster or EntryPoint prefunding on Base Sepolia.
- Obtain testnet ETH and fresh keys.
- Restore a clean fresh-checkout CI baseline.
- Freeze the canonical demo contract and claims.

**Gate:** provider spike works or a documented EntryPoint-prefunded path replaces paymaster claims.

### Phase 1 — P0 financial/state correctness (Dec 9–11)

- Split wash hold from monsoon relief.
- Add default liquidation and due/grace handling.
- Prevent failed/unconfirmed chain outcomes from finalizing state.
- Bind full terms and enforce account policies.

**Gate:** adversarial, default, expiry, replay, and chain-failure tests pass locally.

### Phase 2 — Real agents and real UserOperations (Dec 10–15, overlapping)

- Independent agent decisions and actual CNP/no-deal paths.
- Borrower origination and repayment UserOperations.
- Deployment, source verification, receipts, and post-state evidence.

**Gate:** one complete testnet origination, borrower-funded repayment, and default liquidation are independently reproducible.

### Phase 3 — Evidence-bound product and validation (Dec 12–17, overlapping)

- Dynamic UI, complete disclosures, custom-flow correctness, and persistence restoration.
- Five merchant usability sessions and partner outreach.
- Synthetic/economic wording corrected everywhere.

**Gate:** no static proof can appear for a failed/blocked/custom request; real field observations are recorded without fabrication.

### Phase 4 — Independent verification and contest freeze (Dec 17–19)

- Fresh CI, full tests, deployment checks, independent red team, and evidence matrix.
- Offline venue rehearsal using only explicitly labelled replay of verified transactions.
- Three-minute pitch and final documentation.

**Gate:** every spoken and displayed claim maps to current evidence.

### Dec 20–25

Buffer for critical defects and rehearsal only; no new protocol features.

## 20. Verification strategy

All new behavior follows test-first red/green development:

1. Write a failing behavior test.
2. Observe the expected failure.
3. Implement the smallest change that passes.
4. Run the entire relevant suite and preserve green.
5. Record exact commands and outputs before claiming completion.

Required proof classes:

- Canonical EntryPoint `handleOps` or bundler integration, not direct `validateUserOp` alone
- Arbitrary selector, over-cap stake, expiry, revocation, and forged/replayed terms rejection
- Borrower-funded repayment and correct funder accounting
- Early/default/double-liquidation and partial-recovery behavior
- No disbursement after wash holds
- Chain failure leaves durable state unsettled
- Under-subscribed CNP produces no deal; reservation yields and abstention are respected
- Blocked/custom/error UI cannot display unrelated proof
- Fresh-checkout build, Python, TypeScript, contract, and browser checks
- Real Base Sepolia receipts and post-state reads
- Independent non-author attack and usability evidence

## 21. Contest claims allowed after successful gates

- Five bounded autonomous policy agents with independent signed decisions
- Real three-round CNP with abstention and no-deal handling
- Real Base Sepolia EntryPoint v0.7 execution
- Real collateral lock, supplier payout, borrower repayment, and ordinary-default liquidation
- Full-terms EIP-712 consent and on-chain account-policy enforcement
- ZK range proof bound to a declared data/model commitment, with its limits disclosed
- Synthetic mechanism simulation and valueless test BDTc, never empirical performance or real money

## 22. Builder decisions left open

- Exact hosted bundler/paymaster provider versus EntryPoint prefunding, determined by the Phase-0 spike.
- Whether `viem` and `permissionless` are introduced for the custom AA adapter; project rules require approval before adding dependencies.
- Exact ordinary grace period and monsoon reserve caps, which Lead 1 and Lead 3 must pin before contract tasks.
- Exact schema names for new durable states, provided they preserve pending/failed/confirmed distinctions and migration compatibility.
- Whether weather relief demonstration stops at the 14-day extension or also executes a reserve payout; this depends on the implemented attestation and accounting tests.

**Resolved 2026-12-09 in contract pack v1.1** (`docs/superpowers/contracts/README.md`), pending owner confirmation: ordinary grace is a signed `graceDays` term (canonical 3 days, public one-day default test 0); weather relief stops at a relayer-only, one-shot, attested 14-day extension with no reserve payout, so no monsoon reserve cap is needed in contest scope; the legacy uncapped bailout is removed and `BAILED_OUT` is kept only for legacy rows. The provider and dependency decisions stay with the Phase-0 spike and owner approval.

## 23. Human approvals required before implementation planning

1. Valueless test BDTc and no real-money claims before/during the contest.
2. Fully collateralized canonical demo displayed honestly, with capital-efficient economics deferred.
3. Independent agent decisions and real EntryPoint execution as contest-critical work, not optional labels.
4. Ordinary-default liquidation and the correction of Scenario C as P0 changes.
5. Proposed dependency/provider path and any associated hosted-service account or cost.
6. Team availability, testnet-ETH ownership, and responsibility for partner/merchant outreach.

## 24. Builder-review clarifications

### 24.1 Specification migration

This design is intended to supersede conflicting legacy requirements after human approval. Before protocol code changes, update `CONTEXT.md`, `CLAUDE.md`, affected tests, and an ADR so that:

- Canonical values are explicitly demo fixtures rather than universal production outputs.
- Scripted Nash claims, Scenario C bailout behavior, synthetic empirical wording, and fixed utility shortcuts are retired.
- The new states, autonomy boundaries, and transaction-evidence rules become authoritative.

If this migration is rejected, the implementation plan must instead preserve legacy behavior and narrow the new claims.

### 24.2 Meaning of guarantor consent

`Independent consent` in this design means the guarantor's agent cryptographically accepts or rejects within the human owner's pre-registered mandate. It does **not** mean a human clicks approval for every facility. Human involvement is required for initial mandate configuration, policy changes, recovery, and emergency revocation.

### 24.3 Repayment allowance

During owner-mandate setup, the borrower account owner performs a bounded BDTc approval for the escrow's expected repayment allowance. The session agent does not receive unrestricted token-target or approval authority. Origination and repayment can therefore use escrow-only session-target policies without weakening token security.

### 24.4 Exact funds waterfall

For the canonical fully collateralized demo:

- `outstandingExposure = grossRepayment - amountRepaid`.
- Supplier MDR remains credited to the bailout reserve.
- On successful full repayment, guarantors receive the signed peer yield and their locked collateral is released; the remaining gross repayment returns to the capital pool.
- Off-chain allocation of the capital pool's residual among wholesale capital cost, O&M, NPL provision, and platform revenue is accounting/reporting logic, not falsely represented as separate on-chain transfers.
- On ordinary default, locked collateral liquidates pro rata up to outstanding exposure. Collected repayments plus liquidation proceeds go to the capital pool; residual collateral returns to guarantors; no peer yield is paid on default.
- Any peer-yield component recovered through default remains with the capital pool rather than being paid again to guarantors.
- If guarantees are below outstanding exposure in a later generalized model, record the residual funder loss explicitly; never silently mark it covered.

The canonical contract/test accounting must use one peer-yield basis consistently in Python, Solidity, traces, and UI.

### 24.5 Demonstrating default without accelerated hidden behavior

Use local EVM time-warp tests for the canonical 30-day facility. For public testnet evidence, originate a separately labelled one-day test facility with a zero ordinary grace period and execute default after its real due time. Do not insert a hidden demo-time accelerator into protocol code.

### 24.6 Canonical economic acceptance

At the legacy 1.00% peer yield, cash yield does not cover a 1.5% full-loss expected default cost. The design therefore must not require or display fabricated non-negative cash utilities.

Recommended interpretation for the canonical fixture:

- Preserve 1.00% yield and 98.5% survival only as declared synthetic assumptions.
- Display cash yield and expected loss separately.
- Let owner mandates explicitly authorize a capped subsidized/social-capital guarantee for the canonical test scenario.
- Agent acceptance is then real policy validation, but not a claim of cash-profitable or Nash-equilibrium participation.
- Production acceptance must instead use calibrated PD, recovery, yield, concentration, enforceable benefits, and a possible no-deal outcome.

Changing the canonical yield/PD or requiring positive cash utility would alter the demo economics and requires explicit human approval.

## 25. Human approval record — 2026-12-08

The project owner responded **"all approved"** to the five implementation-shaping choices:

1. Use valueless test BDTc only; no real-money claims or redemption.
2. Supersede conflicting legacy requirements through the specification/ADR/test migration described here.
3. Use an explicitly owner-subsidized canonical guarantee while displaying cash economics honestly and recalibrating for production.
4. Add one always-on Linux worker host for agent workers and the serialized relayer while Next.js remains on Vercel.
5. Use `viem` and `permissionless` after a successful provider spike, with EntryPoint-prefunded fallback and no unsupported paymaster claims.

The builder-review clarifications in §24 and the delivery gates in this document are therefore approved as the basis for the implementation plan.

## 26. Parallel execution amendment — owner-requested

The owner subsequently requested that all five leads be able to execute their complete plan files independently and resolve cross-system issues in a final merge wave. The implementation plan is therefore organized as five separate worktrees/PRs coordinated by `docs/superpowers/contracts/` v1 and exclusive file ownership.

- No lead waits for another lead's implementation; unfinished interfaces are replaced by versioned fixtures and local test doubles.
- Technical dependencies are not deleted; they are deliberately deferred to the integration phase and recorded in each `integration/lead-N-handoff.md`.
- Root manifests, shared schemas, chain executor, FSM, risk models, frontend, and CI have exclusive owners to avoid conflicting parallel edits.
- Fixture-backed tests and merchant UI reviews are labelled distinctly from integrated protocol evidence.
- The joint `2026-12-08-kendrafi-integration-release.md` is mandatory after the five PRs and owns real wiring, public integrated-chain evidence, independent adversarial checks, whole-branch review, integrated usability validation, and release freezing.
- A lead is done when their independent plan, owned tests, PR, and handoff are complete. The product is not done until the integration plan is complete.
