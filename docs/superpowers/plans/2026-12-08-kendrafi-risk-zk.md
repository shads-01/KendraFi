# KendraFi Risk, Economics, and ZK Implementation Plan

> **For agentic workers:** Recommended sub-skill: superpowers:subagent-driven-development or superpowers:executing-plans (the superpowers plugin is not installed here as of 2026-12-09; install it, or execute the tasks in order by hand with one commit per task). Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace benchmark shortcuts with coherent economics, fail closed on missing/untrusted evidence, bind ZK artifacts to exact data/model/facility context, and present simulation results honestly.

**Architecture:** NumPy computes risk and utility breakdowns from explicit PD, recovery, exposure, yield, and cost assumptions. Per-borrower transaction filtering precedes cash-flow reconstruction. Risk reports carry signed data/model commitments into agent decisions and complete facility terms. ZK flags are set only after verification, and synthetic analytics are labelled as mechanism simulations.

**Tech Stack:** Python 3.11, NumPy, Pydantic v2, `ecdsa`, Web3, scikit-learn for local simulation only.

**Spec:** `docs/superpowers/specs/2026-12-08-kendrafi-bounded-autonomy-protocol-design.md` and shared interfaces in `docs/superpowers/plans/2026-12-08-kendrafi-master-roadmap.md`

## Global Constraints

Follow the master roadmap. Zero LLM math, no canonical utility early return, no healthy entropy defaults on missing evidence, no FATE/PSI/empirical overclaim, and no claim that ZK or blockchain makes false source data true. Canonical peer yield uses gross-repayment stake and totals 37.37 over 30 days.

## Standalone Execution Contract

Work only in the `feat/risk-zk` worktree. You do not need any other lead's PR. Use v1 agent policies, facility terms, and response envelopes as fixtures. Own only the Lead 3 files in the master roadmap. Do not edit `api/core/schemas.py`, FSM, frontend, or global doc-consistency tests. Put new types in `risk_models.py`/`zk_models.py` and document exact re-export/wiring needs in `integration/lead-3-handoff.md`; Lead 2/integration will bind them to API schemas.

## Review Focus

- Zero stake produces zero cash utility; candidate-stake utility determines abstention.
- Missing evidence fails closed rather than passing with defaults.
- Wash from another agent or period cannot distort a borrower's DSCR.
- Changing facility, data root, model, threshold, or unit scale invalidates proof verification.
- Simulation outputs report assumptions and BDT loss/reserve mechanics rather than empirical uplift.
- Independent tests must not import unfinished agent/backend/UI modules from other branches.

---

### Task R1: Replace fixed utilities with an explicit economic breakdown

**Owner:** Lead 3  
**Files:**
- Modify: `api/core/risk_engine.py`
- Create: `api/core/risk_models.py`
- Create: `api/core/risk_integration.py`
- Modify: `tests/test_prompt04_risk_engine.py`
- Create: `tests/risk/test_economic_utility.py`
- Create: `integration/lead-3-handoff.md`

**Interfaces:**
- Produces: `compute_utility_breakdown(agent_id, alpha, gross_repayment, tenor_days, peer_yield_apr_bps, pd, recovery_rate, volatility_cost_bdt, enforceable_benefit_bdt=0) -> UtilityBreakdown`, matching `docs/superpowers/contracts/utility_reference_v1.py` exactly (formula, ROUND_HALF_UP to 0.01, stake rounding). CV is an abstention input for agent policy, not a utility term.

`UtilityBreakdown` contains `cash_yield_bdt`, `expected_loss_bdt`, `volatility_cost_bdt`, `enforceable_benefit_bdt`, and `expected_cash_utility_bdt`.

- [ ] **Step 1: Write failing formula and zero-stake tests**

```python
def test_zero_stake_has_zero_cash_utility():
    result = compute_utility_breakdown("AGT-02", 0, 45462.33, 30, 100, 0.015, 0, 5.0)
    assert result.expected_cash_utility_bdt == 0

def test_canonical_cash_loss_is_visible_and_yield_basis_is_gross():
    result = compute_utility_breakdown("AGT-02", 0.35, 45462.33, 30, 100, 0.015, 0, 5.0)
    assert result.cash_yield_bdt == 13.08
    assert result.expected_loss_bdt == 238.68
    assert result.expected_cash_utility_bdt == -230.60

def test_matches_frozen_reference_on_every_fixture_vote():
    for fixture, tenor in (canonical_fixture, 30), (custom_fixture, 15):
        for vote in fixture["peer_votes"]:
            assert compute_utility_breakdown(vote["agent_id"], vote["alpha_star"], fixture["gross_repayment_bdt"],
                                             tenor, 100, 0.015, 0, 5.0).model_dump() == vote["utility"]
```

Add a test that identical inputs produce the formula result, not `64.12`, and that enforceable benefit defaults to zero.

- [ ] **Step 2: Confirm the canonical shortcut fails**

Run: `python -m pytest tests/risk/test_economic_utility.py -q`
Expected: FAIL because the engine returns reconciled constants and uses principal for yield.

- [ ] **Step 3: Implement the single economic formula**

Remove `RECONCILED_NASH_UTILITIES` and the canonical early return. Compute cash yield from gross-repayment stake, expected loss from PD/LGD/exposure, volatility cost from declared parameters, and include only explicitly enforceable benefits. Keep owner subsidy outside cash utility so it cannot disguise economics.

- [ ] **Step 4: Verify formula, staking, and CNP consumers**

Run: `python -m pytest tests/risk tests/test_prompt04_risk_engine.py -q`
Expected: formula, zero-stake, cap/redistribution, reservation, and canonical-subsidy fixtures pass without asserting fabricated utilities; `risk_integration.py` exposes the v1 shapes used by other leads.

- [ ] **Step 5: Commit**

```bash
git add api/core/risk_engine.py api/core/risk_models.py api/core/risk_integration.py tests/test_prompt04_risk_engine.py tests/risk/test_economic_utility.py integration/lead-3-handoff.md
git commit -m "fix: calculate transparent agent cash utility from actual terms"
```

---

### Task R2: Fail closed on evidence and reconstruct filtered cash flows

**Owner:** Lead 3  
**Files:**
- Modify: `api/core/risk_engine.py`
- Modify: `api/core/risk_models.py`
- Create: `tests/risk/test_evidence_and_wash_filtering.py`
- Modify: `tests/test_prompt04_risk_engine.py`

**Interfaces:**
- Produces: `RiskReport {borrower_id, status, dscr, gross_repayment_bdt, projected_net_cashflow_bdt, entropy_metrics, data_root_hex, model_version, evidence_timestamp}` and `build_risk_report(...)`.

`status` is `VERIFIED | INSUFFICIENT_EVIDENCE | SYBIL_WASH_COLLUSION_HOLD`.

Also export `risk_report_hash(report) -> str` producing the same value as `utility_reference_v1.risk_report_hash` (keccak256 of sorted-key compact JSON); `FacilityTerms.riskReportHash` uses it and `modelVersion = keccak256(utf8(model_version))`.

- [ ] **Step 1: Write failing evidence and filtering tests**

```python
def test_missing_entropy_evidence_does_not_pass():
    report = build_risk_report(cashflows=canonical_flows, mfs_graph=[], supplier_invoices=[])
    assert report.status == "INSUFFICIENT_EVIDENCE"
    assert report.dscr is None

def test_other_agents_wash_does_not_discount_borrower_cashflows():
    graph = canonical_borrower_sales + other_agent_wash_loop
    report = build_risk_report(canonical_flows, graph, canonical_invoices)
    assert report.projected_net_cashflow_bdt == expected_unaffected_projection

def test_timestamped_borrower_wash_is_removed_before_reconstruction():
    report = build_risk_report(canonical_flows, borrower_wash_loop, canonical_invoices)
    assert report.projected_net_cashflow_bdt == expected_filtered_projection
```

- [ ] **Step 2: Confirm default-pass and flat-discount behavior fails**

Run: `python -m pytest tests/risk/test_evidence_and_wash_filtering.py -q`
Expected: FAIL because empty evidence uses healthy defaults and total wash is subtracted evenly.

- [ ] **Step 3: Implement evidence gating and per-entity reconstruction**

Filter by borrower wallet, direction, and timestamp before calculating daily net flows. Do not use another agent's volume. Missing supplier/time/sender evidence returns review, not healthy entropy. Treat entropy as an anomaly flag and never as standalone proof of fraud.

- [ ] **Step 4: Verify all data-quality branches**

Run: `python -m pytest tests/risk tests/test_prompt04_risk_engine.py -q`
Expected: missing, cross-agent, circular, timing, and normal-evidence cases pass with correct status; the v1 hold fixture proves no downstream negotiation/bailout evidence is produced by `risk_integration.py`.

- [ ] **Step 5: Commit**

```bash
git add api/core/risk_engine.py api/core/risk_models.py tests/risk/test_evidence_and_wash_filtering.py tests/test_prompt04_risk_engine.py
git commit -m "fix: gate risk on evidence and reconstruct per-borrower cashflows"
```

---

### Task R3: Bind ZK proof creation and verification to exact context

**Owner:** Lead 3  
**Files:**
- Modify: `api/core/zk_fate_privacy.py`
- Create: `api/core/zk_models.py`
- Modify: `api/core/risk_integration.py`
- Modify: `tests/test_prompt05_zk_fate.py`
- Create: `tests/risk/test_zk_context_binding.py`

**Interfaces:**
- Consumes: R2 `RiskReport`.
- Produces: `attest_zk_solvency_proof(risk_report, facility_id, supplier_wallet, unit_scale=1) -> ZKCommitmentProof` and `verify_zk_solvency_proof(proof, expected_context) -> bool`.

`ZKContext` contains `facility_id`, `borrower_id`, `data_root_hex`, `model_version`, `solvency_floor_t`, `unit_scale`, and `evidence_timestamp`.

- [ ] **Step 1: Write failing context and flag tests**

```python
def test_changed_facility_data_model_or_unit_invalidates_proof():
    proof = attest_zk_solvency_proof(canonical_report, "FAC-1", MEGHNA)
    assert not verify_zk_solvency_proof(proof, context(facility_id="FAC-2"))
    assert not verify_zk_solvency_proof(proof, context(data_root_hex=other_root))
    assert not verify_zk_solvency_proof(proof, context(model_version="risk/2.0"))
    assert not verify_zk_solvency_proof(proof, context(unit_scale=10))

def test_dscr_flag_is_set_only_after_successful_verification(monkeypatch):
    monkeypatch.setattr(range_prover, "verify_non_negative_16bit", lambda *args: False)
    proof = attest_zk_solvency_proof(canonical_report, "FAC-1", MEGHNA)
    assert proof.dscr_verified_ge_125 is False
```

- [ ] **Step 2: Confirm current proof accepts missing context/assertion**

Run: `python -m pytest tests/risk/test_zk_context_binding.py -q`
Expected: FAIL because proof lacks binding and creation assigns `True` before independent verification.

- [ ] **Step 3: Implement context-bound attestation**

Hash the canonical context into the Fiat–Shamir transcript and proof schema; `FacilityTerms.zkProofHash` is keccak256 of the proof's sorted-key compact JSON (zero hash when no proof exists). Generate with verification flag false, independently verify range, homomorphic sum, supplier token, and exact context, then set the flag from the result. Reject negative/out-of-range excess before proof creation. Keep raw cash flows off-chain.

- [ ] **Step 4: Verify cryptographic and existing suites**

Run: `python -m pytest tests/risk tests/test_prompt05_zk_fate.py -q`
Expected: all 16-bit proofs verify only under exact context, mutations fail, and no asserted flag bypasses verification.

- [ ] **Step 5: Commit**

```bash
git add api/core/zk_fate_privacy.py api/core/zk_models.py api/core/risk_integration.py tests/test_prompt05_zk_fate.py tests/risk/test_zk_context_binding.py
git commit -m "feat: bind ZK solvency proofs to facility data and model context"
```

---

### Task R4: Add explicit data and weather attestations

**Owner:** Lead 3  
**Files:**
- Create: `api/core/attestations.py`
- Modify: `api/core/risk_engine.py`
- Modify: `api/core/risk_integration.py`
- Create: `api/data/attestations/test_weather_attestation.json`
- Create: `tests/risk/test_attestations.py`

**Interfaces:**
- Produces: `SignedDataAttestation {attestation_id, subject_id, kind, payload_hash, issuer, issued_at, expires_at, signature}` and `verify_attestation(attestation, expected_kind, subject_id) -> bool`.

- [ ] **Step 1: Write failing provenance and weather tests**

```python
def test_risk_report_requires_valid_unexpired_data_attestation():
    with pytest.raises(InsufficientEvidenceError):
        build_risk_report(attestation=unsigned_cashflow_attestation)

def test_monsoon_requires_valid_attestation_for_existing_facility():
    assert verify_monsoon_attestation(test_weather, "UNKNOWN-FACILITY") is False
    assert verify_monsoon_attestation(test_weather, "FAC-1") is True
```

- [ ] **Step 2: Run tests before the attestation layer exists**

Run: `python -m pytest tests/risk/test_attestations.py -q`
Expected: FAIL because only unsigned fixture metadata exists.

- [ ] **Step 3: Implement the smallest signed attestation boundary**

Use issuer-specific HMAC for local/test attestations and label the weather fixture `TEST_WEATHER_ATTESTATION`, not a live oracle. Bind subject, payload hash, issue/expiry, and issuer; reject replay across facility/data roots. Production MFS/weather signers remain an external integration, not a simulated truth claim.

- [ ] **Step 4: Verify provenance and active-only monsoon paths**

Run: `python -m pytest tests/risk -q`
Expected: missing, expired, wrong-subject, tampered, valid-test, and unknown-facility cases pass; `risk_integration.py` never emits chain/loan instructions from an attestation.

- [ ] **Step 5: Commit**

```bash
git add api/core/attestations.py api/core/risk_engine.py api/core/risk_integration.py api/data/attestations tests/risk/test_attestations.py
git commit -m "feat: require explicit data and test-weather attestations"
```

---

### Task R5: Correct simulation accounting and public claims

**Owner:** Lead 3  
**Files:**
- Modify: `api/scripts/monte_carlo_backtest.py`
- Modify: `docs/backtest_results.json`
- Modify: `api/data/monte_carlo_results.json`
- Modify: `IMPACT_ETHICS.md`
- Modify: `docs/REALITY_ANCHORS.md`
- Modify: `tests/test_economics_reconciliation.py`
- Create: `tests/risk/test_doc_claims.py`

**Interfaces:**
- Produces: reproducible `synthetic mechanism simulation` output with full capital stack, BDT-denominated recovery/reserve fields, and explicit structural-circularity disclosure.

- [ ] **Step 1: Write failing terminology and accounting tests**

```python
def test_simulation_discloses_synthetic_structure_and_capital_stack():
    results = run_mechanism_simulation()
    assert results["benchmark_kind"] == "SYNTHETIC_MECHANISM_SIMULATION"
    assert results["dataset_parameters"]["structural_circularity_disclosed"] is True
    assert results["canonical_capital_stack_bdt"] == 90462.33

def test_loss_metrics_include_exposure_recovery_and_reserve():
    results = run_mechanism_simulation()
    assert "exposure_weighted_lgd_bdt" in results["kendrafi_fate_protocol"]
    assert "reserve_depletion_bdt" in results["kendrafi_fate_protocol"]
```

- [ ] **Step 2: Confirm the current output fails**

Run: `python -m pytest tests/test_economics_reconciliation.py tests/risk/test_doc_claims.py -q`
Expected: FAIL because output is labelled empirical and loss is a borrower-count indicator.

- [ ] **Step 3: Implement honest simulation reporting**

Rename `run_empirical_backtest` to `run_mechanism_simulation` and keep `run_empirical_backtest = run_mechanism_simulation` as a deprecated alias for existing callers. Preserve the fixed seed for regression comparisons, but label the designed outcome mechanism and its circularity. Add exposure-weighted BDT loss, guarantee recovery, reserve depletion, and full capital-stack fields. Do not present synthetic uplift as causal or field evidence. Keep GroupKFold only as model validation within that synthetic world.

- [ ] **Step 4: Regenerate and verify artifacts and documentation**

Run: `python api/scripts/monte_carlo_backtest.py && python -m pytest tests/test_economics_reconciliation.py tests/risk/test_doc_claims.py -q`
Expected: artifacts reproduce deterministically, all Lead 3 active claims use simulation terminology, and no unsupported FATE/PSI/empirical claim remains.

- [ ] **Step 5: Commit**

```bash
git add api/scripts/monte_carlo_backtest.py docs/backtest_results.json api/data/monte_carlo_results.json IMPACT_ETHICS.md docs/REALITY_ANCHORS.md tests/test_economics_reconciliation.py tests/risk/test_doc_claims.py
git commit -m "docs: ground simulation and economics claims in honest scope"
```
