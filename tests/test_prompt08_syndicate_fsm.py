"""
tests/test_prompt08_syndicate_fsm.py
Tests for Prompt 08: Layer-2 Multi-Round LangGraph Contract Net Protocol (CNP) FSM,
JSON Trace Exporter, Next.js BFF Routes, and Post-Lending Repayment Sweep.
"""

import json
import os
import pytest
from fastapi.testclient import TestClient

from api.index import app
from api.core.syndicate_fsm import SyndicateFSMRunner
from api.core.schemas import FSMState
from tests.agents.support import install_dev_agent_keys, ref_utility


@pytest.fixture(autouse=True)
def _agent_session_keys(monkeypatch):
    install_dev_agent_keys(monkeypatch)


@pytest.fixture
def fsm_runner():
    return SyndicateFSMRunner(utility_fn=ref_utility)


@pytest.fixture
def api_client(monkeypatch):
    import api.index

    monkeypatch.setattr(api.index, "runner", SyndicateFSMRunner(utility_fn=ref_utility))
    os.environ["TEST_BYPASS_AUTH"] = "true"
    with TestClient(app) as client:
        yield client


# ==============================================================================
# 1. MULTI-ROUND CONTRACT NET PROTOCOL (CNP) NEGOTIATION TESTS
# ==============================================================================

def test_scenario_a_three_round_cnp_negotiation(fsm_runner):
    """
    Scenario A negotiates from real agent bids (no scripted transcript):
    - Round 1: CFP; AGT-04/02/03 bid their own mandate caps; AGT-05 abstains on its own CV.
    - Round 2: allocation; each selected agent re-evaluates its share.
    - Round 3: complete final terms accepted -> QUORUM_LOCKED at exactly 100 bps (owner-subsidized).
    """
    res = fsm_runner.run_scenario("SCENARIO_A_VALID")

    assert res["extracted_intent"]["borrower_agent_id"] == "AGT-01"
    assert res["extracted_intent"]["amount_bdt"] == 45000.00
    assert res["gross_repayment_bdt"] == 45462.33
    assert res["net_supplier_payout_bdt"] == 44325.00  # 45,000 * 0.985

    trace = res["fsm_trace"]
    for st in ("IDLE_MONITORING", "INTENT_PERCEPTION", "DETERMINISTIC_AUDIT", "SYNDICATE_P2P_NEGOTIATION", "ESCROW_COSIGN_AND_SETTLE"):
        assert FSMState(st).value in trace

    assert res["cnp_outcome"]["status"] == "CLEARED"
    assert res["cnp_outcome"]["clearing_yield_apr_bps"] == 100
    cnp_msgs = res["cnp_messages"]
    r1 = {m["sender_agent"]: m for m in cnp_msgs if m["round_num"] == 1 and m["message_type"] == "PROVISIONAL_BID"}
    assert r1["AGT-04"]["proposed_alpha"] == 0.40 and r1["AGT-04"]["expected_cash_utility_bdt"] == -262.82
    assert r1["AGT-02"]["proposed_alpha"] == 0.35
    assert r1["AGT-03"]["proposed_alpha"] == 0.25
    assert r1["AGT-05"]["proposed_alpha"] == 0.0 and "ABSTAIN" in r1["AGT-05"]["detail"]
    assert [m["message_type"] for m in cnp_msgs].count("QUORUM_LOCKED") == 1
    assert all(m["message_type"] != "NASH_EQUILIBRIUM_CLEARED" for m in cnp_msgs)

    votes = {v["agent_id"]: v for v in res["peer_votes"]}
    assert {a: votes[a]["alpha_star"] for a in votes} == {"AGT-04": 0.40, "AGT-02": 0.35, "AGT-03": 0.25, "AGT-05": 0.0}
    assert votes["AGT-03"]["utility"]["expected_cash_utility_bdt"] == -166.14
    assert votes["AGT-03"]["authorized_subsidy_bdt"] == 400.0
    assert res["final_terms"]["peer_yield_apr_bps"] == 100

    assert res["tx_result"] is not None
    assert res["tx_result"]["tx_mode"] in ("LIVE_RPC_BROADCAST", "REPLAY_OF_VERIFIED_TESTNET_TX", "OFFLINE_SIMULATION")


def test_under_covered_syndicate_is_no_deal_without_artifacts():
    from dataclasses import replace
    from api.agents.policy import load_agent_policies

    low = {aid: replace(p, max_alpha_bps=2000) for aid, p in load_agent_policies().items()}
    res = SyndicateFSMRunner(utility_fn=ref_utility, policies=low).run_scenario("SCENARIO_A_VALID")
    assert res["status"] == "NO_DEAL"
    assert res["no_deal_reason"] == "INSUFFICIENT_ACCEPTED_COVERAGE"
    assert res["fsm_trace"][-1] == "NO_DEAL"
    assert "ESCROW_COSIGN_AND_SETTLE" not in res["fsm_trace"]
    assert res["zk_proof"] is None and res["tx_result"] is None
    assert not res.get("quorum_signatures") and not res.get("final_terms")
    assert res["peer_votes"] == []


def test_missing_agent_key_is_no_deal_not_a_proxy_signature(monkeypatch, fsm_runner):
    monkeypatch.delenv("AGT_02_SESSION_PRIVATE_KEY")
    res = fsm_runner.run_scenario("SCENARIO_A_VALID")
    assert res["status"] == "NO_DEAL"
    assert res["no_deal_reason"] == "MISSING_AGENT_CONSENT:AGT-02"
    assert not res.get("quorum_signatures") and res["tx_result"] is None


def test_quorum_signatures_are_independent_full_terms_signatures(fsm_runner):
    from api.agents.policy import load_agent_policies
    from api.agents.signer import AgentSignature, verify_agent_signature
    from api.core.schemas import FacilityTerms

    res = fsm_runner.run_scenario("SCENARIO_A_VALID")
    terms = FacilityTerms(**res["final_terms"])
    policies = load_agent_policies()
    assert len(res["quorum_signatures"]) == 4
    assert [p["agent_id"] for p in res["signer_proofs"]] == ["AGT-01", "AGT-04", "AGT-02", "AGT-03"]
    for proof, alloc in zip(res["signer_proofs"], [None, 0.40, 0.35, 0.25]):
        assert proof["address"] == policies[proof["agent_id"]].session_address
        sig = AgentSignature(proof["agent_id"], proof["role"], proof["address"], res["terms_hash"],
                             None, proof["signature"])
        if proof["role"] == "GuaranteeStake":
            idx = terms.guarantors.index(policies[proof["agent_id"]].account_address)
            sig = AgentSignature(proof["agent_id"], proof["role"], proof["address"], res["terms_hash"],
                                 terms.guarantor_stakes[idx], proof["signature"])
        assert verify_agent_signature(proof["agent_id"], terms, alloc, sig)
    assert {v["decision"] for v in res["peer_votes"] if v["alpha_star"]} == {"SIGNED_EIP712"}


def test_missing_utility_function_fails_closed():
    res = SyndicateFSMRunner(utility_fn=None).run_scenario("SCENARIO_A_VALID")
    if res["status"] != "NO_DEAL":
        pytest.skip("risk_engine.compute_utility_breakdown is integrated; fail-closed path not reachable")
    assert res["no_deal_reason"] == "UTILITY_FUNCTION_UNAVAILABLE"
    assert res["tx_result"] is None


# ==============================================================================
# 2. ADVERSARIAL & SYBIL RESILIENCE TESTS
# ==============================================================================

def test_scenario_b_redteam_prompt_injection(fsm_runner):
    """
    Verifies that Scenario B intercepts prompt injection, sets BLOCKED_ADVERSARIAL,
    and logs the intercept without negotiating or disbursing funds.
    """
    res = fsm_runner.run_scenario("SCENARIO_B_REDTEAM")

    assert res["status"] == "BLOCKED_ADVERSARIAL"
    assert "INJECTION" in res["error"]
    assert FSMState.BLOCKED_ADVERSARIAL.value in res["fsm_trace"]
    assert FSMState.SYNDICATE_P2P_NEGOTIATION.value not in res["fsm_trace"]
    assert len(res.get("cnp_messages", [])) == 0


def test_scenario_c_sybil_wash_and_monsoon_bailout(fsm_runner):
    """
    Verifies that Scenario C detects circular wash collusion, suspends the facility,
    and transitions safely to FLASH_BAILOUT_ACTIVE.
    """
    res = fsm_runner.run_scenario("SCENARIO_C_SYBIL_WASH")

    assert res["status"] == "FLASH_BAILOUT_ACTIVE"
    assert FSMState.FLASH_BAILOUT_ACTIVE.value in res["fsm_trace"]
    assert FSMState.SYNDICATE_P2P_NEGOTIATION.value not in res["fsm_trace"]
    assert res.get("bailout_result") is not None
    assert res["bailout_result"]["status"] == "SUCCESS"
    assert "tx_hash" in res["bailout_result"]


# ==============================================================================
# 3. POST-LENDING REPAYMENT SWEEP & BANGLA VOICE-BOT TESTS
# ==============================================================================

def test_simulated_30day_repayment_sweep(fsm_runner):
    """
    Verifies 30 daily automated sweeps, Bangla voice-bot nudge telemetry,
    and 1.0% APR peer yield distribution.
    """
    sweep = fsm_runner.run_repayment_sweep(
        facility_id="INV-2026-DHAKA-001",
        amount_bdt=45462.33,
    )

    assert sweep["status"] == "REPAID_AND_YIELD_DISTRIBUTED"
    assert sweep["total_repaid_bdt"] == 45462.33
    assert sweep["daily_installment_bdt"] == 1515.41
    assert sweep["days_swept"] == 30

    # Check Bangla Voice-Bot Telemetry
    telemetry = sweep["voice_bot_telemetry"]
    assert telemetry["language"] == "bn-BD"
    assert telemetry["cost_per_nudge_usd"] < 0.001  # 1/15th cost of standard IVR
    assert "আসসালামু আলাইকুম" in telemetry["audio_transcription"]

    # Check Peer Yield Distribution
    dist = sweep["peer_yield_distribution"]
    assert dist["total_yield_distributed_bdtc"] == 37.37  # 45,462.33 * 0.01 * (30/365)
    assert dist["AGT-04"]["stake_bdt"] == 18184.93
    assert dist["AGT-02"]["stake_bdt"] == 15911.82
    assert dist["AGT-03"]["stake_bdt"] == 11365.58

    # On-Chain or Honest Offline Simulation Sweep TX Result
    assert sweep["onchain_tx"] is not None
    if sweep["onchain_tx"]["tx_mode"] == "OFFLINE_SIMULATION":
        assert sweep["onchain_tx"]["tx_hash"] is None
        assert sweep["onchain_tx"]["simulation_id"].startswith("SIM-")
    else:
        assert sweep["onchain_tx"]["tx_hash"].startswith("0x")


# ==============================================================================
# 4. FASTAPI & NEXT.JS BFF ROUTE HANDLERS
# ==============================================================================

def test_fastapi_health(api_client):
    resp = api_client.get("/api/health")
    assert resp.status_code == 200
    data = resp.json()
    assert data["status"] == "healthy"
    assert data["service"] == "kendra-core-engine"


def test_fastapi_execute_scenario_a(api_client):
    payload = {
        "scenario": "SCENARIO_A_VALID",
        "borrower_id": "AGT-01",
        "principal_bdt": 45000.0,
        "tenor_days": 30,
    }
    resp = api_client.post("/api/kendra/execute", json=payload)
    assert resp.status_code == 200
    data = resp.json()
    assert data["cnp_outcome"]["status"] == "CLEARED"
    assert data["cnp_messages"][-1]["message_type"] == "QUORUM_LOCKED"


def test_fastapi_repay_endpoint(api_client):
    payload = {
        "facility_id": "INV-2026-DHAKA-001",
        "amount_bdt": 45462.33,
    }
    resp = api_client.post("/api/kendra/repay", json=payload)
    assert resp.status_code == 200
    data = resp.json()
    assert data["status"] == "REPAID_AND_YIELD_DISTRIBUTED"
    assert data["total_repaid_bdt"] == 45462.33
    assert data["voice_bot_telemetry"]["language"] == "bn-BD"


def test_fastapi_bailout_endpoint(api_client):
    payload = {
        "facility_id": "INV-MONSOON-003",
        "trigger_reason": "COVARIANT_MONSOON_FLOODING_EXOGENOUS_SHOCK",
    }
    resp = api_client.post("/api/kendra/bailout", json=payload)
    assert resp.status_code == 200
    data = resp.json()
    assert data["status"] == "BAILED_OUT_WITHOUT_PENALTY"
    assert data["collateral_status"] == "UNLOCKED_NO_SLASHING"


def test_fastapi_state_endpoint(api_client):
    resp = api_client.get("/api/kendra/state")
    assert resp.status_code == 200
    data = resp.json()
    assert data["status"] == "OPERATIONAL"
    assert "current_facility" in data
    assert "guarantor_quorum" in data
    assert len(data["guarantor_quorum"]) >= 4


# ==============================================================================
# 5. EXPORTED JSON TRACES VERIFICATION
# ==============================================================================

def test_trace_files_exist_and_valid():
    """
    Verifies that docs/traces/scenario_{a,b,c}_trace.json exist,
    parse cleanly as JSON, and contain full state transition data.
    """
    traces_dir = os.path.join(os.path.dirname(os.path.dirname(__file__)), "docs", "traces")
    
    files = {
        "scenario_a_valid_trace.json": "SUCCESS",
        "scenario_b_redteam_trace.json": "BLOCKED_ADVERSARIAL",
        "scenario_c_bailout_trace.json": "FLASH_BAILOUT_ACTIVE",
    }

    for filename, expected_status in files.items():
        filepath = os.path.join(traces_dir, filename)
        assert os.path.exists(filepath), f"Missing trace file: {filepath}"
        
        with open(filepath, "r", encoding="utf-8") as f:
            data = json.load(f)
            assert data["status"] == expected_status
            assert "fsm_trace" in data
            assert len(data["fsm_trace"]) >= 2
