# KendraFi Autonomous Agents and Backend Lifecycle Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace scripted negotiation and success-oriented backend state transitions with independent agent decisions, real no-deal paths, independent signatures, and receipt-confirmed lifecycle state.

**Architecture:** Each agent has its own policy and signing boundary. A deterministic allocator evaluates actual bids, clears feasible terms or returns no-deal, and only then asks agents to sign the complete final terms. The FSM separates adversarial/wash holds from weather relief and tracks pending, failed, and confirmed chain state independently of off-chain MFS receipt.

**Tech Stack:** Python 3.11, FastAPI, Pydantic v2, NumPy, LangGraph, SQLite/Supabase, TypeScript AA worker.

**Spec:** `docs/superpowers/specs/2026-12-08-kendrafi-bounded-autonomy-protocol-design.md` and shared interfaces in `docs/superpowers/plans/2026-12-08-kendrafi-master-roadmap.md`

## Global Constraints

Follow the master roadmap. No central key dictionary generating all signatures, no hardcoded CNP transcript, no fabricated non-negative utilities, no wash-triggered loan/bailout, no MFS-equals-chain-settlement assumption, and no terminal database state before confirmed evidence.

## Standalone Execution Contract

Work only in the `feat/agents-backend` worktree. You do not need any other lead's PR. Use v1 facility terms, risk reports, proof hashes, transaction receipts, and chain failures from `docs/superpowers/contracts/` and local test doubles. Own only the Lead 2 files in the master roadmap. Do not edit `chain_executor.py`, risk/ZK modules, frontend, root manifests, or Lead 3's tests. Put actual API exports and real chain/risk wiring requirements in `integration/lead-2-handoff.md`.

## Review Focus

- Highest accepted reservation yield, not a scripted 1.00%, determines clearing feasibility.
- Any under-covered syndicate returns `NO_DEAL` without ZK/signature/escrow artifacts.
- Missing one agent key prevents only that agent's signature; it never causes another service to sign on its behalf.
- A post-submit timeout is pending and reconciles by hash without duplicate payment or escrow calls.
- Sybil/wash holds terminate before bailout, while monsoon requires an existing active facility.
- Independent tests must pass with the v1 chain gateway without importing Lead 1 or Lead 3 implementation files.

---

### Task B1: Implement independent agent policy evaluation

**Owner:** Lead 2, using v1 risk-report fixtures  
**Files:**
- Create: `api/agents/__init__.py`
- Create: `api/agents/policy.py`
- Create: `api/data/agent_policies.json`
- Modify: `api/core/schemas.py`
- Create: `tests/agents/test_policy.py`
- Create: `integration/lead-2-handoff.md`

**Interfaces:**
- Consumes: `AgentPolicy`, `FacilityTerms`, and `RiskReport` from the master/Risk plan.
- Produces: `AgentPolicy.evaluate(terms: FacilityTerms, risk: RiskReport, candidate_alpha: float, offered_yield_bps: int) -> AgentBid`.

- [ ] **Step 1: Write failing policy tests**

```python
def test_stressed_agent_abstains_on_candidate_not_zero_stake_utility():
    bid = agt05_policy.evaluate(canonical_terms, canonical_risk, 0.25, 100)
    assert bid.action == "ABSTAIN"
    assert bid.expected_cash_utility_bdt < 0
    assert abstention_utility(alpha=0) == 0

def test_agt03_rejects_below_105bps_and_canonical_subsidy_is_explicit():
    rejected = agt03_policy.evaluate(canonical_terms, canonical_risk, 0.25, 100)
    assert rejected.action == "REJECT"
    accepted = agt03_policy.evaluate(canonical_terms, canonical_risk, 0.25, 105)
    assert accepted.action == "BID"
    assert accepted.authorized_subsidy_bdt == agt03_policy.max_subsidy_bdt
```

- [ ] **Step 2: Run tests and confirm missing implementation**

Run: `python -m pytest tests/agents/test_policy.py -q`
Expected: FAIL because independent policy evaluation does not exist.

- [ ] **Step 3: Implement policy-only decisions**

Store each agent's account, session, cap, reservation yield, CV ceiling, concentration limit, expiry, and explicit maximum subsidy in `agent_policies.json`. Evaluate actual candidate allocations, compare against zero-stake utility, and return a signed-free `AgentBid`. Do not use canonical early-return utilities and do not attach a signature until final-terms validation.

- [ ] **Step 4: Verify all policy branches**

Run: `python -m pytest tests/agents/test_policy.py -q`
Expected: abstention, reservation, cap, expiry, concentration, and explicit-subsidy tests pass against the v1 utility/risk fixtures.

- [ ] **Step 5: Commit**

```bash
git add api/agents api/data/agent_policies.json api/core/schemas.py tests/agents/test_policy.py
 git commit -m "feat: evaluate independent bounded agent policies"
```

---

### Task B2: Replace the transcript with real three-round CNP

**Owner:** Lead 2  
**Files:**
- Create: `api/core/cnp_negotiation.py`
- Modify: `api/core/syndicate_fsm.py`
- Modify: `api/core/schemas.py`
- Create: `tests/agents/test_cnp_negotiation.py`
- Modify: `tests/test_prompt08_syndicate_fsm.py`

**Interfaces:**
- Consumes: B1 policies and C1 terms.
- Produces: `run_cnp(request: GuaranteeRequest, agents: Mapping[str, AgentPolicy]) -> CNPOutcome` with real `CLEARED` and `NO_DEAL` outcomes.

- [ ] **Step 1: Write failing negotiation tests**

```python
def test_under_subscription_returns_no_deal_without_quorum_artifacts():
    outcome = run_cnp(canonical_request, only_low_capacity_agents)
    assert outcome.status == "NO_DEAL"
    assert outcome.no_deal_reason == "INSUFFICIENT_ACCEPTED_COVERAGE"
    assert outcome.votes == []
    assert all(m.message_type != "QUORUM_LOCKED" for m in outcome.messages)

def test_round_two_re_evaluates_at_highest_accepted_reservation():
    outcome = run_cnp(canonical_request, canonical_agents)
    assert outcome.status == "CLEARED"
    assert outcome.clearing_yield_apr_bps >= 105
    assert outcome.allocations["AGT-03"] == 0.25
    assert sum(outcome.allocations.values()) == 1.0
```

Add a test proving canonical subsidized mandates may accept at 100 bps without calling the outcome cash-profitable or Nash.

- [ ] **Step 2: Confirm the scripted implementation fails**

Run: `python -m pytest tests/agents/test_cnp_negotiation.py -q`
Expected: FAIL because the existing function always emits a fixed successful transcript.

- [ ] **Step 3: Implement genuine bid, allocation, re-evaluation, and no-deal flow**

Round 1 collects independent responses. The allocator caps each share at 40%, checks accepted coverage and reservations, and never invents bids. Round 2 offers the minimum feasible revised yield and asks agents to re-evaluate. Round 3 returns `QUORUM_LOCKED` only after complete final-terms acceptance. Stop immediately with `NO_DEAL` if coverage/consent cannot be reached.

- [ ] **Step 4: Verify negotiation and FSM branches**

Run: `python -m pytest tests/agents tests/test_prompt08_syndicate_fsm.py -q`
Expected: canonical, under-subscription, high-reservation, abstention, expiry, and no-deal tests pass with no predetermined transcript.

- [ ] **Step 5: Commit**

```bash
git add api/core/cnp_negotiation.py api/core/syndicate_fsm.py api/core/schemas.py tests/agents/test_cnp_negotiation.py tests/test_prompt08_syndicate_fsm.py
 git commit -m "feat: negotiate real agent bids with no-deal handling"
```

---

### Task B3: Separate agent signing boundaries

**Owner:** Lead 2  
**Files:**
- Create: `api/agents/signer.py`
- Create: `api/agents/signature_adapter.py`
- Modify: `api/agents/policy.py`
- Create: `tests/agents/test_signer_isolation.py`

**Interfaces:**
- Consumes: v1 complete-terms hashes and B2 accepted outcomes; Lead 1's real hash implementation is integrated later.
- Produces: `sign_final_terms(agent_id, terms, allocation) -> AgentSignature` and `SignatureAdapterPayload` for Lead 1/integration; orchestrator consumes but cannot manufacture signatures.

- [ ] **Step 1: Write failing isolation and mutation tests**

```python
def test_orchestrator_cannot_sign_for_missing_agent_key(monkeypatch):
    remove_agent_key("AGT-02")
    with pytest.raises(AgentKeyUnavailable):
        sign_final_terms("AGT-02", canonical_terms, 0.35)

def test_signature_covers_complete_final_terms():
    signature = sign_final_terms("AGT-02", canonical_terms, 0.35)
    changed = replace(canonical_terms, tenor_days=31)
    assert not verify_agent_signature("AGT-02", changed, 0.35, signature)
```

- [ ] **Step 2: Confirm the current central signer violates isolation**

Run: `python -m pytest tests/agents/test_signer_isolation.py -q`
Expected: FAIL because `DEFAULT_AGENT_KEYS` lets one signer sign for every agent.

- [ ] **Step 3: Implement per-agent signing services**

Each agent signer receives only its own key from its own protected environment and signs the full terms hash. The orchestrator transports signatures but has no agent-key dictionary. Use distinct account owners/session keys and account addresses from deployment. For the co-located demo, run separate processes and disclose shared host custody.

- [ ] **Step 4: Verify isolation and contract hash parity**

Run: `python -m pytest tests/agents -q`
Expected: independent signatures recover correctly against the v1 hash fixture, missing keys fail closed, mutated terms fail, and no central signing fallback remains. `signature_adapter.py` exposes the exact payload Lead 1/integration will consume.

- [ ] **Step 5: Commit**

```bash
git add api/agents tests/agents/test_signer_isolation.py integration/lead-2-handoff.md
 git commit -m "fix: isolate agent signing authority and final consent"
```

---

### Task B4: Split holds from relief and reconcile chain outcomes

**Owner:** Lead 2  
**Files:**
- Modify: `api/core/syndicate_fsm.py`
- Create: `api/agents/chain_gateway.py`
- Modify: `api/core/persistence.py`
- Modify: `api/index.py`
- Modify: `api/core/schemas.py`
- Create: `tests/agents/test_chain_reconciliation.py`
- Modify: `tests/test_prompt08_syndicate_fsm.py`
- Modify: `tests/test_redteam_storage_and_facilities.py`

**Interfaces:**
- Consumes: v1 lifecycle/worker receipt fixtures and B2 outcomes.
- Produces: master durable states, wash terminal hold, active-only monsoon, `reconcile_chain_result(facility_id, tx_result) -> FacilityLedger`, and a `ChainGateway` protocol whose real implementation is wired during integration.

- [ ] **Step 1: Write failing safety and pending-state tests**

```python
def test_wash_hold_never_calls_escrow_or_bailout(mock_relayer):
    state = runner.run_scenario("SCENARIO_C_SYBIL_WASH")
    assert state["status"] == "SYBIL_WASH_COLLUSION_HOLD"
    assert mock_relayer.escrow_calls == 0
    assert mock_relayer.bailout_calls == 0

def test_timeout_is_pending_and_does_not_finalize_ledger():
    ledger = reconcile_chain_result("FAC-1", timeout_receipt())
    assert ledger.status == "CHAIN_SETTLEMENT_PENDING"
    assert ledger.collateral_unlocked is False

def test_monsoon_requires_existing_active_facility():
    with pytest.raises(FacilityNotFoundError):
        runner.run_flash_bailout("UNKNOWN-FACILITY")
```

- [ ] **Step 2: Confirm current unsafe behavior fails**

Run: `python -m pytest tests/agents/test_chain_reconciliation.py -q`
Expected: FAIL because wash routes to bailout and repayment/bailout finalize regardless of receipt.

- [ ] **Step 3: Implement explicit transition and reconciliation rules**

Create a terminal wash node with no relayer call. Remove facility auto-creation from bailout and require existing `ACTIVE`. Separate off-chain payment, pending submission, confirmed chain state, failure, repayment, default, and grace. On timeout, store the hash and query by hash on retry; never resubmit blindly. Simulation is marked `OFFLINE_SIMULATION` in the ledger. Invoke all chain behavior through `ChainGateway` with v1 pending/failed/confirmed test doubles; do not edit Lead 1's chain implementation.

- [ ] **Step 4: Verify fault paths and existing persistence**

Run: `python -m pytest tests/agents tests/test_prompt08_syndicate_fsm.py tests/test_redteam_storage_and_facilities.py -q`
Expected: wash, unknown monsoon, pending, failure, confirmation, replay, and existing facility tests pass.

- [ ] **Step 5: Commit**

```bash
git add api/core/syndicate_fsm.py api/agents/chain_gateway.py api/core/persistence.py api/index.py api/core/schemas.py tests/agents/test_chain_reconciliation.py tests/test_prompt08_syndicate_fsm.py tests/test_redteam_storage_and_facilities.py integration/lead-2-handoff.md
 git commit -m "fix: reconcile protocol state from confirmed execution evidence"
```

---

### Task B5: Make MFS receipt and chain settlement independent

**Owner:** Lead 2  
**Files:**
- Modify: `api/index.py`
- Modify: `api/core/persistence.py`
- Modify: `api/core/mfs_security.py`
- Create: `api/core/mfs_provider.py`
- Create: `tests/agents/test_mfs_reconciliation.py`
- Modify: `tests/test_value_upgrades.py`

**Interfaces:**
- Consumes: B4 durable states and v1 submission results through `ChainGateway`.
- Produces: `MFSProvider` interface plus explicit `SimulatedMFSProvider`; real bKash implementation remains outside contest until credentials exist.

- [ ] **Step 1: Write failing MFS independence tests**

```python
def test_mfs_receipt_credits_offchain_once_without_claiming_chain_repayment(mock_chain):
    first = ingest_valid_mfs_webhook()
    replay = ingest_same_mfs_webhook()
    assert first.ledger.status == "OFFCHAIN_PAID"
    assert replay.status == "ALREADY_PROCESSED_IDEMPOTENT"
    assert mock_chain.repayment_calls <= 1

def test_chain_timeout_after_mfs_receipt_is_pending_not_repaid(mock_chain):
    mock_chain.repayment_returns(timeout_receipt())
    result = ingest_final_mfs_installment()
    assert result.ledger.status == "CHAIN_SETTLEMENT_PENDING"
    assert result.ledger.collateral_unlocked is False
```

- [ ] **Step 2: Confirm current final-installment behavior fails**

Run: `python -m pytest tests/agents/test_mfs_reconciliation.py -q`
Expected: FAIL because the ledger becomes repaid before chain submission completes.

- [ ] **Step 3: Implement provider abstraction and two-ledger reconciliation**

Keep `SimulatedMFSProvider` explicitly simulated. Credit valid provider receipts atomically once, record `OFFCHAIN_PAID`, then submit chain repayment idempotently. Finalize `REPAID` only after confirmed chain/post-state evidence. Do not build a fake bKash provider; document the real interface for later credentials.

- [ ] **Step 4: Verify MFS suite and replay behavior**

Run: `python -m pytest tests/agents/test_mfs_reconciliation.py tests/test_value_upgrades.py tests/test_api_hardening.py -q && python scripts/simulate_mfs_lifecycle.py`
Expected: duplicate, expired, wrong-signature, tampered amount, pending, and confirmed reconciliation tests pass; the 30-day fixture totals 29 × 1,515.41 + 1,515.44 = 45,462.33.

- [ ] **Step 5: Commit**

```bash
git add api/index.py api/core/persistence.py api/core/mfs_security.py api/core/mfs_provider.py tests/agents/test_mfs_reconciliation.py tests/test_value_upgrades.py
 git commit -m "fix: separate MFS receipt from confirmed chain repayment"
```
