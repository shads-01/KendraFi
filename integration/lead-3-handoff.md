# Lead 3 Handoff — Risk, Economics, ZK, Attestations, Simulation

Branch: `feat/risk-zk` (from `main` @ `0a1a716`). Plan: `docs/superpowers/plans/2026-12-08-kendrafi-risk-zk.md` (tasks R1–R5).
Ownership respected: no edits to `api/core/schemas.py`, the FSM (`api/core/syndicate_fsm.py`), or `src/**`.

## 1. Branch and commit range

| Task | Commit |
| :--- | :--- |
| R1 Explicit economic breakdown | `fix: calculate transparent agent cash utility from actual terms` |
| R2 Evidence gating + per-borrower cash flows | `fix: gate risk on evidence and reconstruct per-borrower cashflows` |
| R3 Context-bound ZK solvency proofs | `feat: bind ZK solvency proofs to facility data and model context` |
| R4 Signed data + test-weather attestations | `feat: require explicit data and test-weather attestations` |
| R5 Honest simulation accounting/claims | `docs: ground simulation and economics claims in honest scope` |

## 2. Exported functions and schemas

### `api/core/risk_models.py` (new types, not in `schemas.py`)

- `UtilityBreakdown` — `cash_yield_bdt`, `expected_loss_bdt`, `volatility_cost_bdt`,
  `enforceable_benefit_bdt`, `expected_cash_utility_bdt` (matches `interface-v1.json#UtilityBreakdown`).

Integration wiring: Lead 2 may re-export `UtilityBreakdown` from `api/core/schemas.py`; no
renaming is needed, the field names already match the contract pack.

### `api/core/risk_engine.py`

- `compute_utility_breakdown(agent_id, alpha, gross_repayment, tenor_days, peer_yield_apr_bps,
  pd, recovery_rate, volatility_cost_bdt, enforceable_benefit_bdt=0) -> UtilityBreakdown`
  — added module-level function; same signature and same money rounding as
  `docs/superpowers/contracts/utility_reference_v1.py`.
- `compute_expected_utility(...)` — kept as the CV-based convenience wrapper; now delegates to
  the single formula and returns `0.0` for a zero candidate stake.
- `RECONCILED_NASH_UTILITIES` **removed**, along with the canonical early return in
  `DeterministicRiskEngine.compute_expected_utility`.

Peer-yield basis is the gross-repayment stake (not principal). `compute_continuation_value`
still exists as a standalone metric but no longer contributes to cash utility (it is not
enforceable cash).

### `api/core/risk_integration.py` (new)

- `bdt_to_minor(bdt) -> int` (18 decimals), `canonical_json(obj) -> str`,
  `risk_report_hash(report) -> str` (keccak256 of sorted-key compact JSON).
- `utility_row(breakdown)`, `peer_utility_row(...)`, `peer_utility_rows(rows)` — map a
  `UtilityBreakdown` onto the fixture row shape `{agent_id, alpha_star, stake_bdt, utility,
  authorized_subsidy_bdt}`.
- Never emits chain, loan, negotiation, or bailout instructions.

`risk_report_hash`/`canonical_json`/`bdt_to_minor` are byte-identical to the frozen reference
(`tests/risk/test_economic_utility.py` compares them against the reference module directly).

## 3. Tests run

See §7 for the fresh output recorded at handoff time.

## 4. Deviations from interface v1

- None for field names/shapes.
- `compute_utility_breakdown` takes `volatility_cost_bdt` (an already-computed BDT charge), not
  `cv_inflow` as the plan prose said. This is the frozen v1.1 reference signature; the
  CV -> BDT conversion lives in `compute_expected_utility`.

## 5. Integration wiring still required

- Lead 2: replace the fabricated `expected_utility_bdt` assertions in
  `tests/test_value_upgrades.py` and `tests/e2e/scenario-a.spec.ts` with the subsidy-based
  numbers from the canonical fixture; those files are Lead 2/Lead 4 owned and still assert the
  retired `+169.85 / +64.12 / +51.40 / -142.60` values.
- Lead 2: pass `authorized_subsidy_bdt` alongside `UtilityBreakdown` (`peer_utility_row`).

## 6. Files other owners must touch

- `api/core/schemas.py` — re-export `UtilityBreakdown` if the API surface needs it.
- `api/core/syndicate_fsm.py` — pass `peer_yield_apr_bps`/`pd`/`recovery_rate` per policy
  instead of relying on the old constant.
- `tests/test_value_upgrades.py`, `tests/e2e/scenario-a.spec.ts` — retire the constant assertions.

## 7. Fresh verification output

Recorded at the end of R5 in this file.

## 8. Claims that must not be made

- No "cash-profitable" or "proven Nash equilibrium" claim: every staked peer is cash-negative
  at the canonical terms; acceptance needs an explicit owner subsidy.
- No empirical/causal claim from the Monte Carlo artifact; it is a synthetic mechanism
  simulation.
- No claim that ZK or the chain makes false source data true; ZK proves a statement about the
  committed input only.
