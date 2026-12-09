# KendraFi Parallel Five-Lead Implementation Roadmap

> **For agentic workers:** Recommended sub-skill: superpowers:subagent-driven-development inside each lead's isolated worktree/branch (the superpowers plugin is not installed here as of 2026-12-09; install it, or execute the tasks in order by hand with one commit per task). Steps use checkbox (`- [ ]`) syntax for tracking. Different leads may execute in parallel because they use separate worktrees and frozen fixtures.

**Goal:** Allow five leads to complete independent contract, agent/backend, risk/ZK, product/UI, and security/infrastructure PRs without waiting for each other, then integrate and verify them in one controlled release wave.

**Architecture:** Every lead implements against `docs/superpowers/contracts/` v1 fixtures and an exclusive file-ownership map, never against another lead's unfinished code. Each PR is independently testable and includes a handoff of actual exports and deviations. A separate integration plan merges the five PRs, replaces fixtures with real wiring, runs independent adversarial verification, and freezes the release.

**Tech Stack:** Next.js 15, React 19, TypeScript, FastAPI, Pydantic v2, NumPy, LangGraph, Solidity 0.8.20/Paris, Foundry, Base Sepolia 84532, EntryPoint v0.7, `viem`, `permissionless`, Supabase/PostgreSQL, SQLite, one Linux worker host.

**Spec:** `docs/superpowers/specs/2026-12-08-kendrafi-bounded-autonomy-protocol-design.md`

**Competition deadline:** 2026-12-26 (spec). The Nov 20 date in `CLAUDE.md` is the past preliminary round.

## Phase 0 Gate (Dec 9–10) — before any protocol code

Spec §24.1 requires the specification migration to land before protocol code changes. Therefore:

1. Lead 5 completes Task D1 (ADR-0006, `CONTEXT.md`, `CLAUDE.md`, threat model, doc-consistency tests) and merges it to `main` together with contract pack v1.1 (`docs/superpowers/contracts/`, `tests/test_contract_pack_v1.py`).
2. Every lead branches (or rebases) from that `main` commit.
3. Until the gate merges, leads may only do non-protocol work: Lead 1 Task C0 (provider spike), Lead 4 Task F5 recruitment, Lead 5 D4 research, and writing failing tests without committing implementation.
4. If the gate slips past Dec 10, the coordinator records the slip and leads proceed on the D1 branch head rather than waiting.

## Global Constraints

- Test BDTc is valueless: no sale, redemption, fiat backing, exchange, or real-money claims.
- Canonical fixtures: principal 45,000.00; gross repayment 45,462.33; full guarantor collateral 45,462.33; total encumbered liquidity 90,462.33.
- Canonical peer-yield basis is gross-repayment stake: total 30-day 1.00% yield is 37.37 across guarantors.
- Canonical acceptance is an owner-subsidized mandate; cash yield and expected loss remain visible. Never call it cash-profitable or a proven Nash equilibrium.
- No LLM may calculate financial metrics.
- Solidity remains `0.8.20` with `evm_version = "paris"`.
- Only `viem` and `permissionless` are approved new runtime dependencies. Ask before any other dependency.
- Use canonical EntryPoint v0.7 and an existing bundler; do not write a bundler. If sponsorship is not proven, use EntryPoint prefunding and make no paymaster claim.
- Fresh keys are mandatory outside chain ID 31337. Five agents may be co-located only with disclosure.
- Scenario C wash/collusion holds never create, disburse, bail out, or release collateral.
- No static CNP/ZK/signature fallback may be displayed as execution evidence.
- Use `QUORUM_LOCKED`, not `NASH_EQUILIBRIUM_CLEARED`, and `synthetic mechanism simulation`, not empirical validation.
- Every task follows red-green TDD and commits only after its focused and owned existing suites pass.
- Do not claim completion without fresh verification output. External checks that cannot run remain explicitly pending; never skip them silently.
- Each lead uses a separate worktree and never edits another lead's owned files.
- Each lead removes retired terms (`NASH_EQUILIBRIUM_CLEARED`, empirical wording, fixed utilities) **only from files it owns**; the doc-consistency test (Lead 5) checks only Lead 5–owned files until integration, so no lead is blocked by another lead's unconverted file.
- Financial math lives only in `api/core/risk_engine.py` (Lead 3). Other leads consume it through an injected function and test against `docs/superpowers/contracts/utility_reference_v1.py`; they never reimplement it.

## Review Focus

1. **Fixture leakage:** no mock/fixture may be presented as live evidence in production paths or final claims.
2. **Interface drift:** shared names and shapes remain compatible with `docs/superpowers/contracts/interface-v1.json`; deviations go in the lead handoff.
3. **Ownership conflicts:** leads do not edit another owner's files or root package manifests unless explicitly assigned.
4. **False independence:** a lead's tests must run from a clean checkout of their branch without another lead's PR.
5. **Integration-only failure modes:** pending chain state, signature/hash parity, proof context, and UI evidence binding are rechecked after fixtures are replaced.
6. **Final evidence:** no lead may mark public-chain, cross-system, independent-review, or integrated-UI claims complete before the joint integration phase.

## The Five Independent PRs

| Lead | Branch suggestion | Independent plan | Definition of done for that lead |
|---|---|---|---|
| 1 — Contracts/AA | `feat/contracts-aa` | `2026-12-08-kendrafi-contracts-aa.md` | Contract/AA suites pass; public testnet evidence where credentials allow; handoff lists ABI/addresses/exports |
| 2 — Agents/Backend | `feat/agents-backend` | `2026-12-08-kendrafi-agents-backend.md` | Agent/CNP/lifecycle/MFS tests pass using chain fixtures; handoff lists actual API/schema exports |
| 3 — Risk/ZK | `feat/risk-zk` | `2026-12-08-kendrafi-risk-zk.md` | Risk/economic/evidence/ZK/simulation suites pass; handoff lists report/proof/attestation exports |
| 4 — Product/UI | `feat/product-ui` | `2026-12-08-kendrafi-product-ui.md` | UI/type/browser suites pass using fixture APIs; usability observations recorded; handoff lists expected API mapping |
| 5 — Security/Delivery | `feat/security-delivery` | `2026-12-08-kendrafi-security-delivery.md` | Spec/CI/hosting/database/partner work verified within its scope; handoff lists integration scripts/config requirements |

**No lead waits for another PR.** If a task names an interface owned by another lead, the implementer uses the v1 fixture or a local test double instead. The lead records any required real wiring in `integration/lead-N-handoff.md`.

## Exclusive File Ownership

### Lead 1 — contracts, AA, public chain evidence

Owns:

- `contracts/**`
- `worker/**`
- `api/core/chain_executor.py`
- `api/core/aa_worker.py`
- `scripts/deploy_and_verify_contracts.py`
- `scripts/spike_aa_provider.mjs`
- `scripts/verify_testnet_protocol.py`
- `tests/aa/**`, `tests/test_aa_worker.py`, `tests/test_contracts_evm.py`, `tests/test_prompt07_chain_executor.py`, `tests/test_onchain_evidence.py`
- `docs/research/aa-provider.md`, `docs/research/contract-accounting.md`, `docs/ONCHAIN_EXECUTION_EVIDENCE.md`, `contracts/deployment_receipt.json`
- `worker/package.json` and `worker/package-lock.json` (worker-local `viem`/`permissionless`, so Lead 1 needs no root-manifest edit)
- `integration/lead-1-handoff.md`, `integration/lead-1-provider-env.md`

Lead 1 does **not** edit agent/FSM files, root package manifests, `.env.example`, or `api/index.py`. Worker scripts run through `npx`, `tsc -p`, or `node` during independent development; root script aliases are added by Lead 5/integration.

### Lead 2 — agents, negotiation, API lifecycle, persistence

Owns:

- `api/agents/**`
- `api/core/cnp_negotiation.py`
- `api/core/syndicate_fsm.py`
- `api/core/persistence.py`
- `api/core/mfs_security.py`, `api/core/mfs_provider.py`
- `api/core/schemas.py`
- `api/index.py`
- `api/data/agent_policies.json`
- `scripts/simulate_mfs_lifecycle.py`
- `tests/agents/**`, `tests/test_prompt08_syndicate_fsm.py`, `tests/test_redteam_storage_and_facilities.py`, `tests/test_value_upgrades.py`, `tests/test_api_hardening.py`
- `integration/lead-2-handoff.md`

Lead 2 does **not** edit risk/ZK implementations, contract/AA files, frontend, root manifests, or `tests/test_prompt04_risk_engine.py`. Chain behavior is mocked with the v1 transaction results.

### Lead 3 — risk, economics, ZK, attestations, simulation

Owns:

- `api/core/risk_engine.py`, `api/core/risk_models.py`
- `api/core/zk_fate_privacy.py`, `api/core/zk_models.py`
- `api/core/attestations.py`, `api/core/risk_integration.py`
- `api/scripts/monte_carlo_backtest.py`
- `api/data/attestations/**`, `api/data/monte_carlo_results.json`
- `tests/risk/**`, `tests/test_prompt04_risk_engine.py`, `tests/test_prompt05_zk_fate.py`, `tests/test_economics_reconciliation.py`
- `docs/backtest_results.json`, `docs/REALITY_ANCHORS.md`, `docs/ECONOMICS_WORKED_EXAMPLE.md`, `IMPACT_ETHICS.md`
- `integration/lead-3-handoff.md`

Lead 3 does **not** edit `api/core/schemas.py`, FSM, frontend, or global doc-consistency tests. `risk_models.py`/`zk_models.py` hold new types; Lead 2/integration re-exports them through API schemas as needed.

### Lead 4 — product and UI

Owns:

- `src/**` except `src/app/fonts.ts`, which Lead 5 owns for deterministic local-font setup
- `types/**`
- `tests/frontend/**`
- `tests/e2e/**` except integration-owned `protocol-lifecycle.spec.ts`
- `docs/USABILITY_PILOT_PROTOCOL.md`, `docs/evidence/usability-sessions.json`, `docs/research/ui-usability-findings.md`
- `scripts/validate_usability_evidence.py`, `tests/test_usability_evidence.py`
- `integration/lead-4-handoff.md`

Lead 4 does **not** edit backend, root package manifests, global CI, partner docs, or final release docs. UI tests run with `npx vitest` and `npx playwright test`; root aliases are added later. Fixture-backed merchant sessions are labelled as such, not integrated-protocol validation.

### Lead 5 — specification, root CI, hosting, DB, partner research

Owns:

- `CONTEXT.md`, `CLAUDE.md`, `docs/decisions/ADR-0006-bounded-autonomy-protocol.md`, `docs/THREAT_MODEL.md`, `tests/test_doc_consistency.py`
- `.github/workflows/ci.yml`, root `package.json`, root `package-lock.json`, `requirements-dev.txt`
- `scripts/compile_contracts.py`, `scripts/run-python.js`, `scripts/run_full_verification.py`
- `src/app/fonts.ts`, `public/fonts/**`, `playwright.config.ts`
- `deploy/**`, `.env.example`, `docs/runbooks/**`, `docs/POSTGRES_SECURITY_PROOF.md`, `tests/deployment/**`
- `docs/research/regulated-pilot-feasibility.md`, `docs/research/mfs-integration-boundary.md`, `docs/plans/2026-10-26-demand-evidence-validation-plan.md`, `docs/outreach-log.md`, `scripts/validate_partner_evidence.py`
- `KendraFi_BUILD-PROMPTS.md`, `AI_USE_LOG.md` (historical logs: add a retired-terminology notice; do not rewrite history)
- `integration/lead-5-handoff.md`

Lead 5 adds the root aliases `spike:aa`, `test:aa`, `test:ui`, `worker:build`, and `worker:start` based on the contract pack without requiring other branches to exist. CI steps for suites whose configs do not exist yet are guarded with `hashFiles(...)` so `main` never goes red before integration. Full integrated CI is intentionally an integration-phase gate, not a false standalone green claim.

### Joint, frozen after the Phase 0 gate

- `docs/superpowers/contracts/**` and `tests/test_contract_pack_v1.py` — changed only by the integration coordinator with all five leads notified.

### Joint integration only

The integration coordinator owns new integration files and may make narrowly reviewed cross-boundary edits after all five PRs are merged:

- `integration/**`
- `tests/e2e/protocol-lifecycle.spec.ts`
- `docs/RED_TEAM_PROTOCOL_RESULTS.md`, `docs/VERIFICATION_PROOF.md`, `docs/FINAL_EVIDENCE_MATRIX.md`
- `SCORECARD.md`, `docs/FINAL_SUBMISSION_KIT.md`, `docs/PITCH_SCRIPT_CLOUDDAMP.md`, `docs/INVESTOR_ONE_PAGER.md`
- `api/data/verification_summary.json`

## Shared Contract Pack

Read first: `docs/superpowers/contracts/README.md`.

- `interface-v1.json`: field names, enums, and shapes.
- `canonical-result-v1.json`: complete canonical offline fixture including a locally generated 16-bit proof.
- `custom-result-v1.json`: 25,000 BDT / 15-day custom fixture.
- `blocked-result-v1.json`: wash hold with no downstream evidence.
- `utility_reference_v1.py`: frozen utility, stake-rounding, unit, and hashing reference (v1.1).

Fixture content is v1.1 (see the README's amendment list): durable-state top-level `status`, `OFFLINE_SIMULATED` transaction status, `expected_cash_utility_bdt` everywhere, signed `graceDays`, and the canonical clearing yield of exactly 100 bps.

The pack is a development contract, not live evidence. Do not change it in a lead branch. Backward-compatible additions may be implemented and documented in the handoff; breaking changes are resolved by the joint integration wave.

### Solidity interface

```solidity
struct FacilityTerms {
    bytes32 invoiceId;
    address borrower;
    address supplier;
    address funder;
    uint256 principal;
    uint256 grossRepayment;
    uint256 tenorDays;
    uint256 graceDays;
    uint256 peerYieldAprBps;
    uint256 deadline;
    address[3] guarantors;
    uint256[3] guarantorStakes;
    bytes32 riskReportHash;
    bytes32 zkProofHash;
    bytes32 modelVersion;
}

function hashFacilityTerms(FacilityTerms calldata terms) public pure returns (bytes32);
function executeSyndicateEscrow(FacilityTerms calldata terms, bytes[4] calldata quorumSignatures) external returns (uint256);
function repayFacility(bytes32 invoiceId, uint256 amount) external;
function liquidateDefault(bytes32 invoiceId) external;
function extendMonsoonGrace(bytes32 invoiceId, bytes32 weatherAttestationHash) external; // onlyRelayer, one-shot
```

The legacy `triggerBesleyCoateBailout` (uncapped reserve payout plus full collateral unlock) is removed in Task C3. Weather relief in contest scope is the 14-day extension only (spec §22 decision). Units, hashes, and grace follow `interface-v1.json` v1.1: 18-decimal BDTc, `invoiceId = keccak256(utf8(facility_id))`, `modelVersion = keccak256(utf8(model_version))`, canonical `graceDays = 3`, public one-day default test `graceDays = 0`.

EIP-712 structs:

```text
BorrowerIntent(bytes32 termsHash,address borrower)
GuaranteeStake(bytes32 termsHash,address guarantor,uint256 stakeAmount)
```

Signature order: borrower, guarantor[0], guarantor[1], guarantor[2]. Domain remains `KendraFi`, version `1`, chain ID, verifying contract.

### Durable states

`DRAFT | NEGOTIATING | READY_FOR_CHAIN | CHAIN_SETTLEMENT_PENDING | CHAIN_SETTLEMENT_FAILED | ACTIVE | OFFCHAIN_PAID | REPAID | DEFAULTED | GRACE_EXTENDED | BAILED_OUT | BLOCKED_ADVERSARIAL | SYBIL_WASH_COLLUSION_HOLD | INSUFFICIENT_EVIDENCE | NO_DEAL`

`tx_mode`: `LIVE_AA_USEROP | LIVE_RPC_BROADCAST | REPLAY_OF_VERIFIED_TESTNET_TX | OFFLINE_SIMULATION | ONCHAIN_ERROR`.

`BAILED_OUT` is kept only so legacy rows still load; no v1.1 code path writes it. The top-level `EscrowExecutionResult.status` is always one of these durable states (never `SUCCESS`).

Transaction `status`: `CHAIN_SETTLEMENT_PENDING | CHAIN_SETTLEMENT_FAILED | CHAIN_SETTLED | OFFLINE_SIMULATED`.

## Lead Handoff Contract

Every lead creates `integration/lead-N-handoff.md` containing:

1. Branch and commit range.
2. Exact exported functions, schemas, ABI changes, and fixtures consumed.
3. Tests run with fresh output and any external checks still pending.
4. Deviations from interface v1 and backward-compatibility notes.
5. Exact integration wiring still required.
6. Files another owner/integration must touch.
7. Secrets/resources required, provided only through protected channels.
8. Claims that must not be made until integration evidence exists.

## Integration and Final Verification

After all five PRs are open, execute:

`docs/superpowers/plans/2026-12-08-kendrafi-integration-release.md`

The integration phase is not optional cleanup. It owns:

- Conflict resolution and schema re-export/wiring
- Replacing fixtures with actual agents/risk/AA/ledger responses
- Full contract/backend/UI integration
- Public testnet origination, borrower repayment, one-day default, and monsoon verification
- Independent full-stack/adversarial tests
- Whole-branch review
- Fresh CI, database security, usability, partner-claim, and venue-replay verification
- Final evidence matrix and release freeze

## Parallel Schedule

### Dec 9–10 — Phase 0 gate

Lead 5 merges D1 and contract pack v1.1 to `main`; other leads do only gate-safe work (see Phase 0 Gate).

### Dec 10–15 — five independent branches

All leads execute their complete plan files in parallel. Each opens a PR only after its owned tests and handoff are complete. Public testnet credentials are coordinated through Lead 5's protected channel without blocking local work.

### Dec 16–17 — integration PR

Merge the five reviewed PRs into an integration branch, resolve interfaces, replace mocks, and produce one working system.

### Dec 17–19 — independent verification and freeze

Run the integration/release plan, whole-branch review, public-chain verification, independent red team, final field validation, and pitch rehearsal. Only critical fixes are allowed Dec 20–25.

## Definition of Done

- **For each lead:** their plan, owned tests, PR, and handoff are complete; no unowned files were changed.
- **For the product:** the integration plan is complete, all required checks pass or claims are explicitly narrowed, public evidence is independently verifiable, and every spoken/UI claim maps to the final matrix.
