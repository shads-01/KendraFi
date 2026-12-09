# Lead 2 Handoff — Agents, Negotiation, API Lifecycle, Persistence

Branch: `feat/agents-backend`, branched from `origin/main` at `0a1a716` (includes the D1 Phase-0 gate).
This file follows the master roadmap's Lead Handoff Contract and is updated as each task (B1–B5) lands.

## B1 — Independent agent policy evaluation

- `api/agents/policy.py`: `AgentPolicy` (frozen dataclass, interface-v1 `AgentPolicy` + `observed_cv`),
  `AgentPolicy.evaluate(terms, risk, candidate_alpha, offered_yield_bps, utility_fn, *, round_num=1, now=None) -> AgentBid`,
  `AgentPolicy.respond_to_cfp(...)`, `load_agent_policies(path=None, sandbox_path=None)`, `UtilityFn`.
- `api/data/agent_policies.json`: five owner mandates (100 bps, 400.00 subsidy, pd 0.015, recovery 0, vol 5.00).
- `api/core/schemas.py`: `FacilityTerms`, `RiskReport`, `AgentBid` (pydantic dataclasses), `bdt_to_minor`, `minor_to_bdt`.

## B2 — Real three-round CNP with no-deal handling

- `api/core/cnp_negotiation.py`: `GuaranteeRequest(terms, risk, borrower_agent_id, now, max_peer_yield_apr_bps=None)`,
  `run_cnp(request, agents, utility_fn) -> CNPOutcome`, `guarantor_stakes_minor(alphas, gross_minor)`,
  `keccak_canonical_json(obj)`, `keccak_text(text)`.
- `api/core/schemas.py`: `CNPWallMessage` (v1.1 message types, `expected_cash_utility_bdt`), `UtilityBreakdown`,
  `PeerAgentVote` (v1.1: `utility`, `authorized_subsidy_bdt`; legacy `expected_utility_bdt` is ignored so the
  unchanged `risk_engine` still constructs votes), `CNPOutcome` (+ `final_terms`, `bids`), `FSMState.NO_DEAL`.
- `api/core/syndicate_fsm.py`: `SyndicateFSMRunner(utility_fn=None, policies=None)`; negotiation node calls
  `run_cnp`; terminal `node_no_deal`; `resolve_production_utility_fn()` returns
  `risk_engine.compute_utility_breakdown` when Lead 3's function exists, else `None` → fail-closed
  `NO_DEAL(UTILITY_FUNCTION_UNAVAILABLE)`.

## B3 — Isolated agent signing authority

- `api/agents/signer.py`: `sign_final_terms(agent_id, terms, allocation, *, policies=None, now=None) -> AgentSignature`,
  `verify_agent_signature(...) -> bool`, `hash_facility_terms(terms) -> 0x..32 bytes`, `typed_data_digest(...)`,
  `AgentKeyUnavailable`, `MandateViolation`, CLI `python -m api.agents.signer --agent AGT-0N` (JSON stdin → stdout).
  Each signer reads only `AGT_0N_SESSION_PRIVATE_KEY` at call time; no key dictionary, no Anvil fallback; the key
  must match the registered `session_address`; the signer re-checks its own mandate (yield, cap, stake/allocation,
  deadline, expiry) on the complete terms.
- `api/agents/signature_adapter.py`: `collect_quorum_signatures(terms, borrower_agent_id, allocations, signers=None, now=None)
  -> SignatureAdapterPayload{terms, terms_hash, quorum_signatures[4], signer_proofs}`; `MissingAgentSignatures(missing, signed)`.
  The orchestrator verifies every returned signature and cannot substitute one.
- FSM: `DEFAULT_AGENT_KEYS` / `ZeroTrustSessionKeySigner` are no longer imported; missing consent → `NO_DEAL(MISSING_AGENT_CONSENT:AGT-0N)`.

## B4 — Durable state from confirmed execution evidence

- `api/agents/chain_gateway.py`: `ChainGateway` Protocol — `execute_escrow(terms, quorum_signatures)`,
  `repay_facility(facility_id, amount_minor)`, `extend_monsoon_grace(facility_id, weather_attestation_hash)`,
  `get_transaction(handle)`, each returning a v1 `TransactionResult`. `OfflineSimulationGateway` (default; `SIM-…` ids,
  no hashes, `tx_mode=OFFLINE_SIMULATION`). `reconcile_chain_result(facility_id, tx_result, operation=None)`,
  `submit_or_reconcile(facility_id, operation, gateway, submit)` — a pending operation is re-queried by its stored
  `userOpHash`/`tx_hash`, never resubmitted.
- Outcome table: ESCROW → `ACTIVE` / `CHAIN_SETTLEMENT_PENDING` / `CHAIN_SETTLEMENT_FAILED`; REPAYMENT → `REPAID` /
  pending / failed; MONSOON_GRACE → `GRACE_EXTENDED` / pending / `ACTIVE`. `BAILED_OUT` is never written.
- `api/core/persistence.py`: columns `chain_operation`, `chain_tx_json`, `terms_json` (SQLite auto-migrates);
  ledger rows gain `chain_operation`, `tx_result`, `settlement_mode`, `terms`; `register_facility(..., terms=None)`;
  `update_facility_chain_state(facility_id, status, operation, tx_result, paid_bdt=None, yield_distributed_bdt=None)`;
  `seed_demo_facility_if_allowed(facility_id)`.
- `api/core/syndicate_fsm.py`: no `chain_executor` import. `SyndicateFSMRunner(utility_fn=None, policies=None,
  chain_gateway=None)`; `run_scenario` returns the graph state merged with a validated `EscrowExecutionResult`
  envelope; `reconcile_pending(facility_id)`; `settle_repayment(facility_id)`; `peer_yield_distribution(ledger)`
  (per-guarantor `cash_yield_bdt` from the injected `UtilityFn` on the signed terms — no local yield math);
  `run_repayment_sweep(...)`; `run_monsoon_grace(facility_id, weather_attestation_hash, reason=...)`;
  `run_flash_bailout(...)` is a deprecated alias of `run_monsoon_grace` (remove at integration).
- Scenario C now terminates at `SYBIL_WASH_COLLUSION_HOLD` (trace = `blocked-scenario-c-v1.json`): no CNP, no
  facility, no chain call, no relief. `BLOCKED_ADVERSARIAL` is recorded off-chain only (no adversarial-log tx).
- `/api/kendra/bailout` (route name kept) now calls `run_monsoon_grace`; `FlashBailoutRequest.weather_attestation_hash`
  (bytes32, nonzero) is required → 400 without it, 404 unknown facility, 409 non-ACTIVE or second use. Response:
  `status=GRACE_EXTENDED`, `grace_extension_days=14`, `collateral_status=LOCKED`.

## B5 — MFS receipt independent of chain repayment

- `api/core/mfs_provider.py`: `MFSProvider` Protocol (`simulated`, `verify_receipt(...) -> (ok, error)`) and
  `SimulatedMFSProvider` (HMAC scheme from `mfs_security`, `simulated=True`). No bKash/Nagad implementation exists;
  a real provider implements the same Protocol once merchant credentials are issued.
- `process_mfs_payment_atomic`: payable only in `ACTIVE`/`GRACE_EXTENDED`; partial receipts keep the status; the
  receipt that completes gross sets `OFFCHAIN_PAID`; no yield computed. Replay is checked first →
  `ALREADY_PROCESSED_IDEMPOTENT` with no chain call.
- `/api/kendra/mfs-webhook`: on `OFFCHAIN_PAID` it submits/reconciles the chain repayment once
  (`webhook_status=MFS_RECEIPT_CREDITED`, `offchain_status=OFFCHAIN_PAID`, `status` = chain-ledger status,
  `simulated_provider=true`). Timeout → `CHAIN_SETTLEMENT_PENDING`, `collateral_unlocked=false`.
- `scripts/simulate_mfs_lifecycle.py`: 29 × 1,515.41 + 1,515.44 = 45,462.33 → `OFFCHAIN_PAID` → `REPAID` via
  `OfflineSimulationGateway` (printed as offline simulation, not testnet evidence).

---

# Lead Handoff Contract

## 1. Branch and commit range

`feat/agents-backend`, `0a1a716..HEAD` (base = `origin/main` with the D1 gate):

| Commit | Task |
|---|---|
| `20b7887` | B1 feat: evaluate independent bounded agent policies |
| `b5a2ab2` | B2 feat: negotiate real agent bids with no-deal handling |
| `a880576` | B3 fix: isolate agent signing authority and final consent |
| `c8b6e94` | B4 fix: reconcile protocol state from confirmed execution evidence |
| `8138683` | B5 fix: separate MFS receipt from confirmed chain repayment |
| (last) | docs: Lead 2 handoff |

## 2. Exports, schemas, fixtures consumed

Exports are listed per task above. Schema changes in `api/core/schemas.py`: `FSMState` (+`NO_DEAL`,
`SYBIL_WASH_COLLUSION_HOLD`; `FLASH_BAILOUT_ACTIVE` removed), `DurableState`, `TransactionResult`, `CNPWallMessage`,
`UtilityBreakdown`, `PeerAgentVote`, `EscrowExecutionResult` (all v1.1 shapes), `FacilityTerms`, `RiskReport`,
`AgentBid`, `CNPOutcome`, `FlashBailoutRequest.weather_attestation_hash`, `bdt_to_minor`/`minor_to_bdt`.
No ABI changes. Fixtures consumed (read-only, tests only): `docs/superpowers/contracts/utility_reference_v1.py`,
`canonical-scenario-a-v1.json`, `blocked-scenario-c-v1.json`, `interface-v1.json`.

## 3. Tests run (fresh, 2026-12-09)

- Owned suites: `pytest tests/agents tests/test_prompt08_syndicate_fsm.py tests/test_redteam_storage_and_facilities.py
  tests/test_value_upgrades.py tests/test_api_hardening.py tests/test_contract_pack_v1.py` → **82 passed**.
- Full: `pytest tests --ignore=tests/e2e` → **191 passed, 13 skipped, 2 failed**:
  - `test_prompt07_chain_executor.py::test_live_anvil_escrow_execution_and_repayment` — needs a running Anvil; fails
    identically on `main` (environmental).
  - `test_judge_hardening.py::test_persistent_sqlite_deduplication_and_partial_mfs_servicing` — **unowned test, expected
    to fail after this branch**: it builds `SyndicateFSMRunner()` without a utility function (→ fail-closed `NO_DEAL`
    until Lead 3 exports `compute_utility_breakdown`) and asserts retired `SUCCESS` / `PARTIALLY_PAID`. Integration must
    rewrite it to v1.1 states (`ACTIVE` partials → `OFFCHAIN_PAID` → `REPAID`).
- `npm run lint` ✔ no warnings; `npx tsc --noEmit` ✔ (no TS files changed).
- `python scripts/simulate_mfs_lifecycle.py` ✔ all 6 checks.
- Pending external checks: live Base Sepolia escrow/repay/grace via a real `ChainGateway`; signer CLI run as separate
  processes per agent; Supabase RPC behaviour (see §5).

## 4. Deviations from interface v1 / compatibility

- `PeerAgentVote` silently ignores legacy `expected_utility_bdt` so the unchanged `risk_engine` still constructs votes.
- `FacilityTerms.invoice_id` is a string hashed with `keccak(text)` into `invoiceId` (bytes32).
- `run_flash_bailout` and `/api/kendra/bailout` kept as deprecated names for monsoon grace.
- Response bodies changed: Scenario C `status=SYBIL_WASH_COLLUSION_HOLD` (no `bailout_result`); repay/sweep
  `status=REPAID` (not `REPAID_AND_YIELD_DISTRIBUTED`); MFS partial `status` = facility status (not `PARTIALLY_PAID`).
- Until a real gateway is injected every chain result is `OFFLINE_SIMULATION`.

## 5. Integration wiring still required

1. Lead 3: export `risk_engine.compute_utility_breakdown` with the `UtilityFn` signature
   `(agent_id, alpha, gross_bdt, tenor_days, yield_bps, pd, recovery, vol) -> dict` (same as the reference); and
   produce a real `RiskReport` (`risk_report_hash`, `data_root_hex`, `model_version`) to replace the
   `PRE_INTEGRATION_MODEL_VERSION` / zero data root placeholders in the audit node.
2. Lead 1: confirm EIP-712 parity — `FacilityTerms` typestring in `api/agents/signer.py` (`FACILITY_TERMS_TYPEHASH`),
   arrays hashed as `keccak(concat(32-byte words))`, domain `KendraFi` / `1` / `NEXT_PUBLIC_CHAIN_ID` /
   `NEXT_PUBLIC_KENDRA_ESCROW_ADDRESS`, `BorrowerIntent(bytes32 termsHash,address borrower)`,
   `GuaranteeStake(bytes32 termsHash,address guarantor,uint256 stakeAmount)`. Add a cross-language hash vector test.
3. Lead 4 / relayer: implement a live `ChainGateway` (EntryPoint v0.7 UserOps via the single relayer) and inject it in
   `api/index.py` (`SyndicateFSMRunner(chain_gateway=...)`); then retire `chain_executor.py` paths.
4. Supabase migration (not written here — migrations are not Lead 2-owned): add `chain_operation text`,
   `chain_tx_json jsonb`, `terms_json jsonb` to `facility_ledger`; change RPC `process_mfs_payment_atomic` to the
   B5 rules (payable `ACTIVE`/`GRACE_EXTENDED`, partial keeps status, full → `OFFCHAIN_PAID`, no yield); add an
   `update_facility_chain_state` RPC or service-role update; drop `PARTIALLY_PAID`/`BAILED_OUT` writes and update the
   appeal status guard.
5. BFF/UI: `src/app/api/kendra/bailout` must forward `weather_attestation_hash`; UI strings in `src/app/page.tsx`,
   `src/components/CommandCenterScreen.tsx`, `src/data/kendraData.ts` still reference bailout/`PARTIALLY_PAID`.
6. Regenerate `api/data/mfs_lifecycle_results.json` / `mfs_lifecycle_demo.db` (script output, left at main's version)
   and FSM trace exports (`api/scripts/export_fsm_traces.py`) after integration.
7. Rewrite `tests/test_judge_hardening.py` MFS test (above); `tests/test_prompt07_chain_executor.py`,
   `tests/test_doc_consistency.py`, `tests/e2e/full-stack-journey.spec.ts` reference retired bailout wording.

## 6. Files another owner/integration must touch

`api/core/risk_engine.py` (Lead 3), `api/core/chain_executor.py` + live gateway (Lead 4/integration),
`contracts/**` hash parity test (Lead 1), `supabase/migrations/**`, `src/app/api/kendra/bailout/route.ts`, the UI
files in §5, `api/scripts/export_fsm_traces.py`, `tests/test_judge_hardening.py`, `tests/test_prompt07_chain_executor.py`,
`tests/e2e/full-stack-journey.spec.ts`.

## 7. Secrets / resources (protected channels only)

- `AGT_01..05_SESSION_PRIVATE_KEY` — one per signer process; each must match `session_address` in
  `api/data/agent_policies.json` (currently Anvil dev addresses; replace with real session addresses for testnet).
  Deploy each signer as a separate process/secret scope; the orchestrator never reads these.
- `KENDRA_AGENT_POLICIES_PATH` (optional override), `KENDRA_FUNDER_ADDRESS`, `NEXT_PUBLIC_CHAIN_ID`,
  `NEXT_PUBLIC_KENDRA_ESCROW_ADDRESS`, `MFS_<PROVIDER>_WEBHOOK_SECRET` / `MFS_WEBHOOK_SECRET`.
- Real MFS provider credentials (bKash merchant) — none exist; provider stays simulated.

## 8. Claims not to make until integration evidence exists

- No "live", "on-chain" or "testnet" settlement claim: every result on this branch is `OFFLINE_SIMULATION` or a test double.
- No real bKash/Nagad integration — `SimulatedMFSProvider` only.
- No claim that negotiation uses the production risk engine until Lead 3's `compute_utility_breakdown` is wired;
  tests use `utility_reference_v1.py`.
- No bailout, collateral release on weather shock, Nash equilibrium, or Scenario C relief claims (ADR-0006).
- No claim that agent keys are isolated in production until signers run as separate processes with separate secrets.
