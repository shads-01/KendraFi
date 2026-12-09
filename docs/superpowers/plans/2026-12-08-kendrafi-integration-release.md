# KendraFi Integration and Release Implementation Plan

> **For agentic workers:** Recommended sub-skill: superpowers:subagent-driven-development (the superpowers plugin is not installed here as of 2026-12-09; install it, or execute the tasks in order by hand with one commit per task). Start only after all five independent lead PRs are open. Steps use checkbox (`- [ ]`) syntax for tracking. This is the mandatory final integration and verification wave.

**Goal:** Merge five independently tested workstreams into one verified autonomous-agent/blockchain product, replace all development fixtures with real wiring, and publish only claims supported by integrated evidence.

**Architecture:** The integration coordinator merges reviewed lead PRs into one integration branch. Cross-boundary adapters connect risk reports, agent decisions/signatures, AA execution, durable state, and UI responses. Public testnet and independent adversarial checks verify actual end-to-end behavior before a broad whole-branch review and release freeze.

**Tech Stack:** All five workstreams, Base Sepolia/EntryPoint v0.7, Next.js/FastAPI, Solidity/Foundry, Vitest/Playwright/pytest, Supabase/PostgreSQL, Linux worker host.

**Spec:** `docs/superpowers/specs/2026-12-08-kendrafi-bounded-autonomy-protocol-design.md` and `docs/superpowers/plans/2026-12-08-kendrafi-master-roadmap.md`

## Global Constraints

- Do not begin until all five lead handoffs and PRs exist, unless the coordinator explicitly accepts a named scope reduction.
- Preserve each lead's tested behavior; integration changes are minimal wiring and conflict resolution, not a second architecture redesign.
- Every fixture removed from a live path gets a corresponding real integration test. No silent fallback to fixture evidence.
- Any unresolved Critical/Important finding blocks release or narrows the claim. No silent skip/waiver.
- Public-chain, partnership, MFS, usability, and paymaster claims require actual evidence; pending items remain pending.
- All integration fixes follow red-green TDD and receive scoped review. Final whole-branch review is independent of the implementers.

## Review Focus

- Python/TypeScript/Solidity field names, enum values, hashes, and transaction states match exactly.
- Real agent signatures recover under the deployed contract's full-terms hash and account policies.
- UI never falls back to fixture CNP/ZK/signatures when the real response lacks them.
- Independent branch successes do not hide merged race conditions, duplicate chain submissions, or state drift.
- Final reports distinguish executed checks from unavailable external checks.

---

### Task I1: Merge the five PRs and validate handoffs/ownership

**Owner:** Lead 5 coordinates; every lead resolves conflicts in their owned area  
**Files:**
- Create: `integration/merge-manifest.json`
- Create: `scripts/validate_lead_handoffs.py`
- Create: `tests/integration/test_handoffs.py`
- Create: `integration/worktree/`

**Interfaces:**
- Consumes: five branches, commits, tests, and `integration/lead-N-handoff.md` files.
- Produces: one integration branch with documented commit ranges and conflict resolutions.

- [ ] **Step 1: Write failing handoff/ownership validation**

```python
EXPECTED_LEADS = {"lead-1", "lead-2", "lead-3", "lead-4", "lead-5"}
for lead in EXPECTED_LEADS:
    handoff = read_handoff(lead)
    assert handoff.branch and handoff.commit_range and handoff.test_results
    assert handoff.actual_exports and handoff.integration_wiring is not None
    assert not handoff.unowned_files_changed
```

- [ ] **Step 2: Run before integration and record missing/unclear contracts**

Run: `python scripts/validate_lead_handoffs.py`
Expected: FAIL for any missing PR, test result, export, deviation, or ownership violation. Resolve incomplete handoffs before merging code.

- [ ] **Step 3: Merge in a dedicated integration worktree**

Merge each reviewed PR in order of least to most cross-boundary surface: Lead 5 tooling, Lead 3 risk models, Lead 1 contracts/AA, Lead 2 backend, Lead 4 UI. The owner of each area resolves its conflicts; do not discard working code just to obtain a green merge.

- [ ] **Step 4: Run every lead's owned suite on the merged tree**

Run all commands listed in the five handoffs.
Expected: every previously passing owned suite passes or receives a documented integration regression test; no failures are deleted/skipped.

- [ ] **Step 5: Commit the merge manifest and conflict decisions**

```bash
git add integration/merge-manifest.json scripts/validate_lead_handoffs.py tests/integration/test_handoffs.py integration/lead-*-handoff.md
git commit -m "chore: merge independent lead workstreams with handoff manifest"
```

---

### Task I2: Wire risk, agents, chain, and durable state

**Owner:** Lead 2 coordinates with Leads 1 and 3  
**Files:**
- Modify: `api/core/schemas.py`
- Modify: `api/core/risk_integration.py`
- Modify: `api/agents/chain_gateway.py`
- Modify: `api/agents/signature_adapter.py`
- Modify: `api/core/chain_executor.py`
- Modify: `api/core/syndicate_fsm.py`
- Modify: `api/index.py`
- Create: `tests/integration/test_protocol_backend.py`

**Interfaces:**
- Re-exports: `risk_models.py` and `zk_models.py` through API schemas without duplicate divergent definitions.
- Connects: `RiskReport -> AgentPolicy -> CNPOutcome -> SignatureAdapterPayload -> ChainGateway/AA worker -> FacilityLedger`.
- Produces: real `EscrowExecutionResult` matching interface v1.

- [ ] **Step 1: Write failing real-wiring tests**

```python
def test_live_path_never_reads_fixtures_and_calls_real_components(monkeypatch, spies):
    monkeypatch.setattr(contract_pack, "load_fixture", fail_if_called)  # any fixture read on a live path fails
    result = execute_canonical_with_fixture_chain_transport()
    assert spies.build_risk_report.called and spies.run_cnp.called and spies.sign_final_terms.call_count == 4
    assert result.risk_report.data_root_hex == spies.build_risk_report.return_value.data_root_hex
    assert recover_signers(result.tx_result.signer_proofs, result.terms) == deployed_account_owners()
    assert math.isclose(result.capital_stack_bdt, 90462.33)

def test_non_canonical_input_changes_every_derived_artifact():
    result = execute_custom_with_fixture_chain_transport(principal=31000, tenor=20)
    assert result.risk_report.gross_repayment_bdt != 45462.33
    assert all(v.stake_bdt not in CANONICAL_STAKES for v in result.peer_votes)

def test_hash_and_state_contracts_match_across_boundaries():
    assert python_terms_hash() == solidity_terms_hash()
    assert ledger_after_timeout().status == "CHAIN_SETTLEMENT_PENDING"
    assert risk_report_hash(result.risk_report) == utility_reference_v1.risk_report_hash(result.risk_report.model_dump())
```

Assert provenance (which functions produced the artifact), not inequality with the fixture: a correct deterministic pipeline may legitimately reproduce fixture values for canonical inputs.

- [ ] **Step 2: Confirm fixture-bound behavior fails**

Run: `python -m pytest tests/integration/test_protocol_backend.py -q`
Expected: FAIL where models are duplicated, gateway is fixture-only, signatures are not accepted by the real chain adapter, or states diverge.

- [ ] **Step 3: Implement minimal adapters and schema re-exports**

Bind Lead 3 risk/attestation outputs into Lead 2 agent/FSM calls, Lead 2 signatures into Lead 1 chain executor, and Lead 1 receipts into Lead 2 `ChainGateway`. Preserve single-source models and exact v1 response fields. Remove fixture fallbacks from live paths. Inject Lead 3's `compute_utility_breakdown` as Lead 2's `UtilityFn`, wire Lead 3's `verify_attestation` in front of `ChainGateway.extend_monsoon_grace`, and delete the deprecated `run_flash_bailout` alias once the BFF `/api/kendra/bailout` route calls the grace path.

- [ ] **Step 4: Run backend and all owned unit suites**

Run: `python -m pytest tests/test_contract_pack_v1.py tests/integration/test_protocol_backend.py tests/agents tests/risk tests/test_prompt07_chain_executor.py tests/test_prompt08_syndicate_fsm.py -q`
Expected: real risk decisions, signatures, full-terms hashes, pending/failed/confirmed state, no-deal, and wash holds all work together with no fixture leakage.

- [ ] **Step 5: Commit the integrated backend**

```bash
git add api/core api/agents api/index.py tests/integration/test_protocol_backend.py
git commit -m "feat: wire risk agents chain and durable protocol state"
```

---

### Task I3: Bind the frontend to the real API and persistence

**Owner:** Lead 4 with Lead 2  
**Files:**
- Modify: `src/lib/execution-result.ts`
- Modify: `src/app/page.tsx`
- Modify: `src/components/ExecutionEvidencePanel.tsx`
- Modify: `src/components/CommandCenterScreen.tsx`
- Create: `tests/integration/test_frontend_backend.spec.ts`

**Interfaces:**
- Consumes: I2 real `EscrowExecutionResult`, ledger, appeal, and error states.
- Produces: UI behavior identical in schema to fixture mode but with no fixture fallback or false integrated claims.

- [ ] **Step 1: Write failing unmocked integration tests**

```ts
test("real custom execution renders only its actual evidence", async ({ page }) => {
  const response = await submitRealCustom25k15d(page);
  expect(response.ok()).toBeTruthy();
  await expect(page.getByText("25,000")).toBeVisible();
  await expect(page.getByText(/15 daily installments/)).toBeVisible();
  await expect(page.getByTestId("execution-evidence-panel").getByText("45,462.33")).toHaveCount(0);
});

test("real chain failure cannot fall back to fixture proof", async ({ page }) => {
  await forceRealChainFailure(page);
  await runCanonicalOrigination(page);
  await expect(page.getByText("CHAIN_SETTLEMENT_FAILED")).toBeVisible();
  await expect(page.getByText("SIM-FIXTURE")).toHaveCount(0);
  await expect(page.getByText(/CDS94 Range Proof VERIFIED/)).toHaveCount(0);
});
```

- [ ] **Step 2: Run without API mocks and confirm integration gaps**

Run: `npx playwright test tests/integration/test_frontend_backend.spec.ts`
Expected: FAIL wherever the UI expects fixture-only fields, API/BFF contracts differ, or failure/persistence behavior is not integrated.

- [ ] **Step 3: Implement minimal response and BFF reconciliation**

Align parser fields, error mapping, ledger/appeal rehydration, and evidence panels with the real API. Keep v1 fixtures only in clearly labelled component tests. Do not add fallback data to make the UI green.

- [ ] **Step 4: Run the full browser and type suites**

Run: `npx playwright test && npx vitest run --config tests/frontend/vitest.config.ts && npm run typecheck`
Expected: canonical, custom, blocked, no-deal, pending, failure, repayment, and reload flows pass against real Next.js/FastAPI without API mocks.

- [ ] **Step 5: Commit the integrated product path**

```bash
git add src tests/integration/test_frontend_backend.spec.ts tests/e2e tests/frontend
git commit -m "feat: bind product evidence to real protocol execution"
```

---

### Task I4: Verify the integrated protocol on Base Sepolia

**Owner:** Lead 1 with Leads 2/3/5  
**Files:**
- Modify: `scripts/verify_testnet_protocol.py`
- Modify: `contracts/deployment_receipt.json`
- Modify: `docs/ONCHAIN_EXECUTION_EVIDENCE.md`
- Create: `tests/integration/test_public_protocol_evidence.py`

**Interfaces:**
- Consumes: I2 actual risk/agent/signature flow and Lead 1 deployed contracts/AA worker.
- Produces: integrated origination, borrower-funded repayment, one-day default liquidation, and active-facility monsoon extension evidence.

- [ ] **Step 1: Write public-evidence validation**

```python
def test_public_protocol_evidence_matches_integrated_backend():
    evidence = verify_public_protocol()
    assert evidence.origination.risk_report_hash == backend_last_risk_hash()
    assert evidence.origination.peer_votes == backend_last_votes()
    assert evidence.repayment.payer == evidence.accounts.borrower
    assert evidence.default.facility.tenor_days == 1
    assert evidence.monsoon.due_at_delta == 14 * 86400
```

- [ ] **Step 2: Run before integrated broadcast**

Run: `python -m pytest tests/integration/test_public_protocol_evidence.py -q`
Expected: FAIL for missing evidence or evidence produced only from Lead 1's fixture flow.

- [ ] **Step 3: Execute the real integrated flow**

Use fresh protected keys, actual Lead 3 risk outputs, actual Lead 2 decisions/signatures, and Lead 1 contracts/worker. Originate and repay the canonical facility, originate a separate one-day facility and liquidate after actual maturity, and extend an existing active facility for monsoon. Wait for receipts and post-state reads; no fixture substitution.

- [ ] **Step 4: Validate public source and final state**

Run: `python scripts/verify_testnet_protocol.py && python -m pytest tests/integration/test_public_protocol_evidence.py -q`
Expected: EntryPoint UserOperations, containing transactions, verified source, exact signatures, payer/funder balances, collateral, default recovery, and grace state all match backend evidence on Base Sepolia.

- [ ] **Step 5: Commit redacted public evidence**

```bash
git add scripts/verify_testnet_protocol.py contracts/deployment_receipt.json docs/ONCHAIN_EXECUTION_EVIDENCE.md tests/integration/test_public_protocol_evidence.py
git commit -m "docs: verify integrated protocol on Base Sepolia"
```

---

### Task I5: Run independent adversarial and whole-branch verification

**Owner:** Lead 5 plus a non-author reviewer  
**Files:**
- Create: `tests/e2e/protocol-lifecycle.spec.ts`
- Create: `tests/agents/test_fault_matrix.py`
- Create: `docs/RED_TEAM_PROTOCOL_RESULTS.md`
- Modify: `scripts/run_full_verification.py`
- Modify: `.github/workflows/ci.yml` (remove the `hashFiles` guards on `test:aa`/`test:ui`)
- Modify: `docs/VERIFICATION_PROOF.md`
- Modify: `api/data/verification_summary.json`

**Interfaces:**
- Produces: independent attack results, fresh full-suite output, and broad whole-branch findings resolved before release.

- [ ] **Step 1: Execute the independent fault matrix**

Cover chain failure/timeout, no-deal, expired/revoked sessions, arbitrary selectors, forged/mutated terms, wash, unknown monsoon, MFS replay, partial default, stale UI response, reload, and fixture leakage.

Run: `npx playwright test tests/e2e/protocol-lifecycle.spec.ts && python -m pytest tests/agents/test_fault_matrix.py -q`
Expected: all protocol invariants hold; every failure gets a named regression test and owner.

- [ ] **Step 2: Resolve findings test-first and rerun scoped reviews**

The responsible lead writes a failing regression test, applies the smallest fix, and requests a scoped re-review. Do not rewrite test expectations merely to hide a defect.

- [ ] **Step 3: Run every final verification command**

```bash
npx prisma generate
npm run lint
npm run typecheck
npm run test:auth
npm run test:aa
npm run test:ui
npm run build
python -m pytest -q
cd contracts && forge test -vvv
cd .. && npm run test:e2e
python scripts/run_full_verification.py --with-e2e
python scripts/verify_postgres_security_live.py --dsn <DISPOSABLE_DSN>
python scripts/verify_testnet_protocol.py
python scripts/validate_usability_evidence.py
python scripts/validate_partner_evidence.py
```

Expected: zero failures and zero silently skipped required checks. Unavailable external checks are recorded as pending and corresponding claims narrowed.

- [ ] **Step 4: Obtain broad whole-branch review**

A fresh independent reviewer inspects the complete integration diff, all five handoffs, test evidence, and public receipts. Resolve every Critical/Important finding and rerun the relevant suite.

- [ ] **Step 5: Commit the verified integration branch**

```bash
git add .github/workflows/ci.yml tests/e2e/protocol-lifecycle.spec.ts tests/agents/test_fault_matrix.py docs/RED_TEAM_PROTOCOL_RESULTS.md scripts/run_full_verification.py docs/VERIFICATION_PROOF.md api/data/verification_summary.json
git commit -m "test: complete independent whole-branch protocol verification"
```

---

### Task I6: Freeze claims, venue replay, and release evidence

**Owner:** Lead 5 with all leads  
**Files:**
- Modify: `SCORECARD.md`
- Modify: `docs/FINAL_SUBMISSION_KIT.md`
- Modify: `docs/PITCH_SCRIPT_CLOUDDAMP.md`
- Modify: `docs/INVESTOR_ONE_PAGER.md`
- Create: `docs/FINAL_EVIDENCE_MATRIX.md`
- Create: `docs/evidence/integrated-usability-sessions.json`
- Create: `scripts/verify_release_claims.py`
- Create: `scripts/validate_integrated_usability.py`

**Interfaces:**
- Produces: final claim-to-evidence matrix, three-minute pitch, submission kit, and honest live/replay runbook.

- [ ] **Step 1: Validate every release claim**

```python
REQUIRED = [
    "fresh_ci_green", "contract_suite_green", "agent_suite_green",
    "browser_suite_green", "live_origination_userop",
    "borrower_repayment_userop", "one_day_default_liquidation",
    "monsoon_grace_extension", "database_security_proof",
    "independent_red_team", "five_fixture_backed_ui_sessions",
]
NARROWABLE = [  # missing evidence narrows the named claim instead of blocking release
    "five_integrated_usability_sessions", "paymaster_sponsorship", "partner_loi",
]
```

Also extend the doc-consistency scan from Lead 5–owned files to every active claim surface (UI strings, pitch, one-pager, scorecard, submission kit); historical logs carrying the retired-terminology notice are exempt. Reject `Nash`/empirical overclaims, real-money/partner/paymaster claims without evidence, or replay whose facility/terms hash differs. Clearly separate fixture-backed UI sessions from any later integrated usability validation.

- [ ] **Step 2: Narrow any claim whose evidence is missing**

Update scorecard, pitch, one-pager, UI, and submission documents. Do not hide unavailable checks or borrow stale reports. If a required protocol claim is missing, the release is not complete.

- [ ] **Step 3: Rehearse live and RPC-blocked modes**

Run the three-minute demo from a clean start and with RPC blocked. Live mode must show actual integrated state. Replay mode must use exact verified facility/terms receipts and say `REPLAY_OF_VERIFIED_TESTNET_TX`; otherwise show `OFFLINE_SIMULATION` with no hash.

If time allows before Dec 26, repeat the five consented merchant usability sessions against the integrated backend (the same participants are fine). Record these separately as `INTEGRATED_PROTOCOL_REVIEW`, not by rewriting the earlier `FIXTURE_BACKED_UI_REVIEW` records. If they cannot be completed, mark integrated usability evidence pending and narrow the associated claim rather than treating fixture sessions as live protocol validation.

- [ ] **Step 4: Validate the final matrix and repository state**

Run: `python scripts/verify_release_claims.py && python scripts/validate_integrated_usability.py && git status --short`
Expected: every visible/spoken claim maps to current evidence, generated evidence is distinguished from source, and no unrelated user changes are included.

- [ ] **Step 5: Commit the release candidate and use branch-finishing workflow**

```bash
git add SCORECARD.md docs/FINAL_SUBMISSION_KIT.md docs/PITCH_SCRIPT_CLOUDDAMP.md docs/INVESTOR_ONE_PAGER.md docs/FINAL_EVIDENCE_MATRIX.md docs/evidence/integrated-usability-sessions.json scripts/verify_release_claims.py scripts/validate_integrated_usability.py docs/VERIFICATION_PROOF.md api/data/verification_summary.json
git commit -m "docs: freeze release with integrated evidence matrix"
```

Then invoke `superpowers:finishing-a-development-branch` to review integration/PR options. Do not merge to main, push shared branches, publish deployment, or tag a release without explicit owner approval.
