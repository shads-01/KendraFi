# Lead 3 Handoff — Risk, Economics, ZK, Attestations, Simulation

Branch `feat/risk-zk` (base `main` @ `0a1a716`). Plan: `docs/superpowers/plans/2026-12-08-kendrafi-risk-zk.md` (R1–R5).
Ownership respected: **no edits** to `api/core/schemas.py`, the FSM (`api/core/syndicate_fsm.py`), `src/**`, or
global doc-consistency tests.

## 1. Branch and commit range

| Task | Commit | Subject |
| :--- | :--- | :--- |
| R1 | `f2d03ff` | `fix: calculate transparent agent cash utility from actual terms` |
| R2 | `f0c9794` | `fix: gate risk on evidence and reconstruct per-borrower cashflows` |
| R3 | `8007d30` | `feat: bind ZK solvency proofs to facility data and model context` |
| R4 | `a64d57b` | `feat: require explicit data and test-weather attestations` |
| R5 | `b4bf276` | `docs: ground simulation and economics claims in honest scope` |

Range: `0a1a716..b4bf276` (5 commits, `main..HEAD`). Nothing rebased; one commit per task, tests first.

## 2. Exact exports, schemas, and fixtures consumed

### `api/core/risk_models.py` (new — new types live here, not in `schemas.py`)

- `UtilityBreakdown` — `cash_yield_bdt`, `expected_loss_bdt`, `volatility_cost_bdt`,
  `enforceable_benefit_bdt`, `expected_cash_utility_bdt` (field names match `interface-v1.json#UtilityBreakdown`).
- `RiskReport` — `borrower_id`, `status`, `dscr`, `gross_repayment_bdt`, `projected_net_cashflow_bdt`,
  `entropy_metrics`, `data_root_hex`, `model_version`, `evidence_timestamp` (`interface-v1.json#RiskReport`).
  Frozen; `dscr`/`gross_repayment_bdt`/`projected_net_cashflow_bdt` are `None` unless `status == "VERIFIED"`.
- `InsufficientEvidenceError` — raised when a risk/ZK/attestation step is asked to act on untrusted evidence.

### `api/core/risk_engine.py`

- `compute_utility_breakdown(agent_id, alpha, gross_repayment, tenor_days, peer_yield_apr_bps, pd,
  recovery_rate, volatility_cost_bdt, enforceable_benefit_bdt=0) -> UtilityBreakdown` — module-level, byte-identical
  to `docs/superpowers/contracts/utility_reference_v1.py`.
- `compute_expected_utility(...)` — kept; now delegates to the single formula (CV → declared BDT volatility charge)
  and returns `0.0` for a zero candidate stake.
- `DeterministicRiskEngine.compute_expected_utility(...)` — static wrapper delegating to the above.
- `DeterministicRiskEngine.compute_dscr_from_net_flows(net_flows, c_sub, gross_repayment, tenor_days)` — shared
  ACT/365 tail used by `compute_dscr` and `build_risk_report`.
- `build_risk_report(cashflows, mfs_graph=None, supplier_invoices=None, *, borrower_id="AGT-01",
  borrower_wallet=None, principal_bdt=45000.0, tenor_days=30, borrower_apr=0.1250, c_sub=2200.0, now=None,
  attestation=None) -> RiskReport`.
- `compute_collusion_entropy(...)` now returns `(False, "INSUFFICIENT_EVIDENCE", zero_metrics)` when there is no
  evidence at all (no healthy default).
- **Removed:** `RECONCILED_NASH_UTILITIES` and the canonical early return.

### `api/core/risk_integration.py` (new)

- `bdt_to_minor(bdt) -> int` (18-decimals BDTc), `canonical_json(obj) -> str`,
  `risk_report_hash(report) -> str` (keccak256 of sorted-key compact JSON — matches the frozen reference exactly).
- `utility_row(breakdown)`, `peer_utility_row(...)`, `peer_utility_rows(rows)` → fixture row shape
  `{agent_id, alpha_star, stake_bdt, utility, authorized_subsidy_bdt}`. `authorized_subsidy_bdt` sits **next to**
  the utility, never inside it.
- `risk_report_row(report)`, `blocked_result(report, facility_id, principal_bdt=45000.0)` — hold envelope with
  `cnp_negotiation_log=[]`, `peer_votes=[]`, `zk_proof=None`, `tx_result=None`, `gross_repayment_bdt=0.0`,
  `capital_stack_bdt=0.0` and an intercept-log entry; a hold never fabricates downstream evidence.
- Emits no chain, loan, negotiation, or bailout instructions.

### `api/core/zk_models.py` (new)

- `ZKContext` — `facility_id`, `borrower_id`, `data_root_hex`, `model_version`, `solvency_floor_t`, `unit_scale`,
  `evidence_timestamp`; `context_hash()` = `risk_report_hash(model_dump())`.
- `ContextBoundZKProof(ZKCommitmentProof)` — adds `context_hash_hex` + `context`; every v1 field keeps its name.

### `api/core/zk_fate_privacy.py`

- `create_zk_solvency_proof(...)` — unchanged signature (legacy/unbound path); `dscr_verified_ge_125` is now set
  from an actual independent verification, not asserted.
- `attest_zk_solvency_proof(risk_report, facility_id, supplier_wallet, unit_scale=1, blinding_factor_r=None)
  -> ContextBoundZKProof` — requires `status == "VERIFIED"`, rejects `delta_v < 0` or `delta_v >= 2^16`.
- `verify_zk_solvency_proof(proof, expected_context=None, *, solvency_floor_t=56828, supplier_wallet=None)` —
  **positional signature changed** (was `(proof, solvency_floor_t, supplier_wallet)`); floor/wallet are now
  keyword-only. With `expected_context`, the proof must be bound, its stored context must hash to the transcript tag,
  and it must equal the context exactly.
- `Secp256k1PedersenRangeProver.prove_non_negative_16bit(...)` / `verify_non_negative_16bit(...)` gained
  `transcript_tag: str = ""` (default empty ⇒ legacy proofs still verify).

### `api/core/attestations.py` (new)

- `SignedDataAttestation` — `attestation_id`, `subject_id`, `kind`, `payload_hash`, `issuer`, `issued_at`,
  `expires_at`, `signature` (frozen, data only).
- `sign_attestation(**fields)`, `verify_attestation(attestation, expected_kind, subject_id) -> bool`,
  `verify_monsoon_attestation(attestation, facility_id) -> bool`, `load_test_weather_attestation()`.
- Test-only issuers: `TEST-MFS-SIGNER` (kind `MFS_CASHFLOW_DATA`) and `TEST-WEATHER-ORACLE`
  (kind `TEST_WEATHER_ATTESTATION`), one authorized issuer per kind.
- `build_risk_report(..., attestation=...)`: a supplied attestation must be valid, unexpired, name the borrower,
  **and** commit to the exact `data_root_hex`; otherwise `InsufficientEvidenceError`.

### `api/scripts/monte_carlo_backtest.py`

- `run_mechanism_simulation(...)` (renamed) + `run_empirical_backtest = run_mechanism_simulation` (deprecated alias).
- New artifact fields: `benchmark_kind = "SYNTHETIC_MECHANISM_SIMULATION"`, `canonical_capital_stack_bdt = 90462.33`,
  `dataset_parameters.structural_circularity_disclosed = True` (+ note and `canonical_facility`),
  `kendrafi_fate_protocol.{approved_loans, defaulted_approved_loans, exposure_bdt, default_exposure_bdt,
  guarantee_recovery_bdt, exposure_weighted_lgd_bdt, reserve_depletion_bdt, bdt_accounting_note}`,
  `empirical_uplifts.uplift_interpretation = "within_simulation_difference_not_field_evidence"` (+ note).
- Removed `published_webank_target_pct` / `meets_webank_target`; replaced with `reference_model_target_pct` /
  `meets_reference_target_in_simulation`. Verified no consumer references the removed keys.

### Fixtures / data consumed

- `docs/superpowers/contracts/utility_reference_v1.py` (imported directly by `tests/risk/test_economic_utility.py`
  for parity — the plan says `contracts/…`, the file actually lives under `docs/superpowers/contracts/`).
- `api/data/dhaka_kendra_90d.json` (`agents.*.profile.{agent_wallet,supplier_id,c_sub}`, `daily_cashflows[]`,
  `mfs_tx_graph[]`) — used by `tests/risk/test_zk_context_binding.py` so the proof commits to canonical numbers.
- `api/data/attestations/test_weather_attestation.json` (new; labelled `TEST_WEATHER_ATTESTATION`, subject `FAC-1`,
  signed with the test weather key, expires 2100-01-01).
- `docs/backtest_results.json` + `api/data/monte_carlo_results.json` regenerated from seed `20260422`
  (AUC 0.7190 / 0.8769 and NPL 27.21% / 10.68% reproduce exactly).

## 3. Tests run with fresh output

```
$ python -m pytest tests/risk tests/test_prompt05_zk_fate.py tests/test_prompt04_risk_engine.py -q
163 passed in 3.28s

$ python -m pytest tests/risk -q
152 passed in 2.46s          # after R4

$ python -m pytest tests/risk tests/test_economics_reconciliation.py -q
163 passed in 4.87s          # after R5

$ python -m pytest tests -q --ignore=tests/e2e --ignore=tests/deployment --ignore=tests/frontend
4 failed, 297 passed, 13 skipped in 39.70s

$ python -m py_compile <all 12 touched/new python files>
py_compile OK

$ node node_modules/typescript/bin/tsc --noEmit
(no output — clean)

$ node node_modules/next/dist/bin/next lint
✔ No ESLint warnings or errors
```

New suites: `tests/risk/test_economic_utility.py` (10), `test_evidence_and_wash_filtering.py` (11),
`test_zk_context_binding.py` (9), `test_attestations.py` (13), `test_doc_claims.py` (7).

**The 4 failures and why they are not this branch's regressions:**

- `tests/test_prompt02_zerotrust_schemas.py::test_cross_runtime_hmac_{node_to_python,python_to_node}` and
  `tests/test_prompt07_chain_executor.py::test_live_anvil_escrow_execution_and_repayment` — **pre-existing on
  `main`**: reproduced in a clean detached worktree at `0a1a716` (`3 failed, 17 passed`), missing
  `contracts/out/…` Foundry artifacts and Node/Python HMAC env.
- `tests/test_value_upgrades.py::test_scenario_a_reconciled_profits_consistent` — **expected and owned by Lead 2**:
  it asserts the retired `+169.85 / +64.12 / +51.40 / −142.60` constants that R1 was required to delete. It now
  returns the formula value (`−326.15` for `AGT-04`). Lead 2 must retire the assertion (§5).

No external check is pending for Lead 3; live chain state, signature parity and UI binding are integration gates.

## 4. Deviations from interface v1 and backward compatibility

- **`compute_utility_breakdown` 8th argument** is `volatility_cost_bdt` (a BDT charge), not `cv_inflow` as the plan
  prose read. This is the frozen v1.1 reference signature; CV → BDT conversion lives in `compute_expected_utility`.
  The plan's example tests still pass because `0.35`/`5.0` land on the BDT field.
- **`verify_zk_solvency_proof`** changed from three positional params to `(proof, expected_context=None, *,
  solvency_floor_t=56828, supplier_wallet=None)`. The plan explicitly allowed updating
  `tests/test_prompt05_zk_fate.py`; `api/core/syndicate_fsm.py` calls it with keywords and keeps working.
- **New types are outside `schemas.py`** (`risk_models.py`, `zk_models.py`) as the plan requires; `ContextBoundZKProof`
  subclasses `ZKCommitmentProof` so every v1 field name/shape is preserved.
- **`build_risk_report(attestation=None)` is optional by default.** R2's tests build reports without a signer; the
  plan's `test_risk_report_requires_valid_unexpired_data_attestation` only covers the *supplied-but-bad* case.
  Assumption to confirm: evidence provenance is enforced where a signer exists (integration/API layer), not for
  every internal call.
- **`data_root_hex`** is keccak256 of sorted-key compact JSON over `{flows, transfers, suppliers}` — the same convention
  as `risk_report_hash`, so `FacilityTerms.riskReportHash` can be computed from it directly.
- **Monsoon fixture** uses a fixed test HMAC key and a far-future `expires_at` (2100-01-01) so the committed fixture
  stays verifiable; it is labelled `TEST_WEATHER_ATTESTATION` and is not a live oracle.
- JSON keys consumed elsewhere were **kept**: `benchmark_label`, `dataset_parameters`, `solo_mfs_baseline`,
  `kendrafi_fate_protocol`, `empirical_uplifts`, `kendrafi_fate_protocol.roc_auc/pr_auc`,
  `empirical_uplifts.relative_auc_uplift_pct` (used by `src/components/BacktestScreen.tsx` and
  `mcp-server/kendrafi_mcp.py`).

## 5. Exact integration wiring still required

1. **Lead 2 — retire the fabricated utilities** in `tests/test_value_upgrades.py` (lines ≈96–99) and
   `src/components/…`/`tests/e2e/scenario-a.spec.ts` if they assert `+169.85 / +64.12 / +51.40 / −142.60`. Replace
   with `compute_utility_breakdown(...)` output plus the explicit `authorized_subsidy_bdt`.
2. **Lead 2 — pass terms, not constants,** from the CNP/staking path: `peer_yield_apr_bps=100`, `pd=1−p_borrower`,
   `recovery_rate`, and the declared CV volatility charge. `DeterministicRiskEngine.compute_expected_utility` keeps
   its old call shape, so this is incremental.
3. **Lead 2 / integration — bind the report and the proof:** call `build_risk_report(...)` in
   `DETERMINISTIC_AUDIT`, forward `data_root_hex`/`model_version`/`evidence_timestamp` into
   `attest_zk_solvency_proof(...)`, and verify with `expected_context=ZKContext(...)` (not the legacy floor arg).
   `FacilityTerms.riskReportHash = risk_report_hash(report.model_dump())`,
   `modelVersion = keccak256(utf8(model_version))`.
4. **Integration — hold path:** route `INSUFFICIENT_EVIDENCE` / `SYBIL_WASH_COLLUSION_HOLD` through
   `blocked_result(...)` instead of emitting CNP/escrow output.
5. **Integration — attestations:** wire real MFS/weather signers behind `verify_attestation`; the test issuers in
   `attestations.py` must be replaced (or gated by env) before any deployment. `verify_monsoon_attestation` is the
   only sanctioned entry point for the bailout path.
6. **Integration — re-export** `UtilityBreakdown`, `RiskReport`, `ZKContext`, `ContextBoundZKProof`,
   `SignedDataAttestation` from `api/core/schemas.py` if the API envelope needs them.
7. **Integration — artifact rename ripple:** anything that printed "empirical" from `monte_carlo_results.json`
   should read `benchmark_kind`, `canonical_capital_stack_bdt`, and the new BDT fields; `run_empirical_backtest` stays
   as a deprecated alias.

## 6. Files another owner/integration must touch

- `api/core/schemas.py` — re-export the new types (Lead 2).
- `api/core/syndicate_fsm.py` — pass real terms into the utility call; switch the ZK verify to `expected_context`
  (Lead 2). **Not edited here.**
- `tests/test_value_upgrades.py` — retire the constant assertions (Lead 2).
- `src/components/BacktestScreen.tsx`, `src/components/OverviewScreen.tsx` — the latter still says "Synthetic Empirical
  Backtest"; frontend is Lead 4 owned and was **not edited**.
- `tests/test_prompt02_zerotrust_schemas.py`, `tests/test_prompt07_chain_executor.py` — pre-existing failures
  (env/Foundry artifacts), owned outside Lead 3.
- `CONTEXT.md` §5 Rule 5 and `AGENTS.md` §3–4 still publish the retired `+169.85 / +64.12 / +51.40 / −142.60`
  utilities and the `1.12` entropy default. Those are Lead 5/spec-owned; flag for the integration wave.

## 7. Secrets and resources required

- **Nothing new for Lead 3.** All tests run offline: no RPC, no Supabase, no API keys.
- The test attestation keys are committed constants in `api/core/attestations.py` and are **test-only**; production
  MFS/weather signing keys must come through Lead 5's protected channel and never enter the repo.
- `tests/risk/test_doc_claims.py` runs the full 1,000-Kendra simulation (~4.5 s) plus a 400-Kendra structural run;
  no network access needed.
- Frontend checks used the host repo's `node_modules` via a temporary junction (this worktree has no `npm install`).

## 8. Claims that must not be made until integration evidence exists

- **Not "cash-profitable peers" and not "proven Nash equilibrium."** At the canonical terms (1.00% APR yield on the
  gross-repayment stake vs 1.5% PD) every staking peer is cash-negative: `AGT-04 −262.82`, `AGT-02 −230.60`,
  `AGT-03 −166.14` BDT. Acceptance requires an explicit, disclosed owner subsidy (`authorized_subsidy_bdt`).
- **Not empirical, causal, or field evidence.** The Monte Carlo artifact is a synthetic mechanism simulation whose
  labels are generated using the mechanisms being tested (`structural_circularity_disclosed = true`); the AUC/NPL
  difference is within-simulation signal only.
- **Not "ZK proves the data is true."** A proof binds one projection to one data root, model version, floor and unit
  scale; it says nothing about whether the underlying cash flows were honest.
- **Not "the audition trace proves on-chain quorum."** Live `LIVE_RPC_BROADCAST` evidence remains an integration
  gate; replays must stay badged `REPLAY_OF_VERIFIED_TESTNET_TX`.
- **Not "entropy detects fraud."** `H_st`/wash metrics can hold a facility; they never convict a merchant.
