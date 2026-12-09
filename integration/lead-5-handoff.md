# Lead 5 Handoff — Security, Infrastructure, and Delivery

Branch: `feat/security-delivery`. This file follows the master roadmap's Lead Handoff Contract
and is updated as each Lead 5 task (D1–D…) lands.

## Task D1 — Phase-0 gate: specification migration (2026-12-09)

### 1. Branch and commit range
`feat/security-delivery`, branched from `main` at `6e7fa3b`. D1 is one commit:
"docs: approve bounded-autonomy protocol specification". It is opened as the Phase-0 gate PR to `main`.

### 2. Exported artifacts and fixtures consumed
- `docs/decisions/ADR-0006-bounded-autonomy-protocol.md`: the five owner decisions, the parallel-execution
  amendment, the authoritative rules, and the retired terms.
- `CONTEXT.md`: the migrated master spec. Canonical numbers are contract pack v1.1 fixtures (the pack wins), with
  durable states, the full-terms `FacilityTerms` Solidity interface (`liquidateDefault`, `extendMonsoonGrace`),
  Scenario C as a terminal hold, and the Linux-worker hosting boundary.
- `CLAUDE.md`: stack (Linux worker, `viem`/`permissionless`), rules (pack v1.1 locks constants; math only in
  `api/core/risk_engine.py`), and current phase (deadline 2026-12-26, five-lead parallel execution).
- `docs/THREAT_MODEL.md`: rows T11–T18 for agent custody, terms binding, relayer state, monsoon/bailout,
  wash holds, default, the Linux worker, and the ERC-4337 path. All are marked **pending** proof.
- `tests/test_doc_consistency.py`: 6 new tests. Retired-term checks cover only Lead 5 files.
- Contract pack v1.1 (`docs/superpowers/contracts/**`, `tests/test_contract_pack_v1.py`) is committed
  unchanged, exactly as prepared.

### 3. Tests run
`python -m pytest tests/test_doc_consistency.py tests/test_contract_pack_v1.py -q` → 14 passed (see the PR body
for the full output). External checks: none in D1.

### 4. Deviations / notes for other leads
- `CONTEXT.md` Rule 5 keeps `CF_proj,1 = 76,376.71` (legacy derivation), while `canonical-result-v1.json`
  has `risk_report.projected_net_cashflow_bdt = 76378.7`. The pack wins per `CONTEXT.md` precedence.
  **Lead 3** to reconcile; integration fixes whichever is wrong.
- The two legacy tests in `tests/test_doc_consistency.py` remain. They read `docs/traces/scenario_*_trace.json`,
  `docs/INVESTOR_ONE_PAGER.md`, `docs/SCALABILITY_NRB_DEPLOYMENT.md`, `POSITIONING.md`, and
  `docs/system-design.md`, and assert only that no false live-settlement claims appear. If Lead 2 renames
  `scenario_c_bailout_trace.json`, integration must update that test.
- Legacy code labels such as `X402_UNVERIFIED_SUPPLIER_ADDRESS` and `psi_supplier_hmac_hex` are not renamed
  in the spec (other leads own the code); `CONTEXT.md` describes them as labels, not as protocols.

### 5. Integration wiring still required
- After all PRs merge, extend `ACTIVE_LEAD5_SPEC_FILES`/`RETIRED_TERMS` checks in
  `tests/test_doc_consistency.py` to the whole repository's active docs (excluding historical logs).

### 6. Files another owner/integration must touch
- Lead 2: `api/core/schemas.py` (`CNPWallMessage`, `PeerAgentVote`, `EscrowExecutionResult` → interface v1.1).
- Lead 3: economic documents that still state Nash utilities or empirical wording.
- Lead 4: `types/index.ts` and UI strings for the retired terms.

### 7. Secrets/resources
None for D1.

### 8. Claims that must not be made yet
Every T11–T18 control in the threat model remains unproven until the owning lead's tests and the
integration phase pass. Do not cite them as verified.
