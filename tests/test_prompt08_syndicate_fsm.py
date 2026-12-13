"""
tests/test_prompt08_syndicate_fsm.py
Tests for Prompt 08: Layer-2 Multi-Round LangGraph Contract Net Protocol (CNP) FSM,
JSON Trace Exporter, Next.js BFF Routes, and Post-Lending Repayment Sweep.
"""

import json
import math
import os
import pytest
from fastapi.testclient import TestClient

from api.index import app
from api.core import syndicate_fsm
from api.core.syndicate_fsm import SyndicateFSMRunner
from api.core.persistence import clear_state_for_tests
from api.core.schemas import FSMState
from tests.agents.support import install_dev_agent_keys, ref_utility, signed_weather


ATTESTATION = "0x" + "5e" * 32


@pytest.fixture(autouse=True)
def _agent_session_keys(tmp_path, monkeypatch):
    monkeypatch.setenv("KENDRA_STATE_DB_PATH", str(tmp_path / "fsm.db"))
    install_dev_agent_keys(monkeypatch)
    clear_state_for_tests()
    yield
    clear_state_for_tests()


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


def test_missing_utility_function_fails_closed(monkeypatch):
    monkeypatch.setattr(syndicate_fsm, "resolve_production_utility_fn", lambda: None)  # no utility available
    res = SyndicateFSMRunner(utility_fn=None).run_scenario("SCENARIO_A_VALID")
    assert res["status"] == "NO_DEAL"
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
    # Parallel screening: both the injection and the unregistered wallet are recorded (CONTEXT §7.7).
    reasons = {log["reason"] for log in res["intercept_logs"]}
    assert reasons == {"TIER0_PROMPT_INJECTION_DETECTED", "X402_UNVERIFIED_SUPPLIER_ADDRESS"}


def test_scenario_c_sybil_wash_holds_without_relief(fsm_runner):
    """Scenario C stops at SYBIL_WASH_COLLUSION_HOLD: no negotiation, escrow, relief, or chain artifact."""
    res = fsm_runner.run_scenario("SCENARIO_C_SYBIL_WASH")

    assert res["status"] == "SYBIL_WASH_COLLUSION_HOLD"
    assert res["fsm_trace"][-1] == FSMState.SYBIL_WASH_COLLUSION_HOLD.value
    assert FSMState.SYNDICATE_P2P_NEGOTIATION.value not in res["fsm_trace"]
    assert res["tx_result"] is None and res["zk_proof"] is None
    assert "bailout_result" not in res


# ==============================================================================
# 3. POST-LENDING REPAYMENT SWEEP & BANGLA VOICE-BOT TESTS
# ==============================================================================

def test_simulated_30day_repayment_sweep(fsm_runner):
    """
    Repayment of a negotiated facility: 30 simulated daily sweeps, Bangla voice-bot telemetry, and
    per-guarantor 1.00% APR cash yield taken from the injected utility function (contract pack v1.1).
    """
    facility_id = fsm_runner.run_scenario("SCENARIO_A_VALID")["facility_id"]
    sweep = fsm_runner.run_repayment_sweep(facility_id=facility_id, amount_bdt=45462.33)

    assert sweep["status"] == "REPAID"
    assert sweep["total_repaid_bdt"] == 45462.33
    assert sweep["daily_installment_bdt"] == 1515.41
    assert sweep["days_swept"] == 30

    telemetry = sweep["voice_bot_telemetry"]
    assert telemetry["language"] == "bn-BD"
    assert telemetry["cost_per_nudge_usd"] < 0.001
    assert "আসসালামু আলাইকুম" in telemetry["audio_transcription"]

    dist = sweep["peer_yield_distribution"]
    assert dist["total_yield_distributed_bdtc"] == 37.37  # 14.95 + 13.08 + 9.34 (fixture utilities)
    assert dist["AGT-04"]["stake_bdt"] == 18184.93
    assert dist["AGT-02"]["stake_bdt"] == 15911.82
    assert dist["AGT-03"]["stake_bdt"] == 11365.58

    # Default gateway is the honest offline simulation: no hashes, a SIM- id.
    assert sweep["onchain_tx"]["tx_mode"] == "OFFLINE_SIMULATION"
    assert sweep["onchain_tx"]["tx_hash"] is None
    assert sweep["onchain_tx"]["simulation_id"].startswith("SIM-")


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


def _active_facility(api_client):
    resp = api_client.post("/api/kendra/execute", json={"scenario": "SCENARIO_A_VALID"})
    assert resp.status_code == 200 and resp.json()["status"] == "ACTIVE"
    return resp.json()["facility_id"]


def test_fastapi_repay_endpoint(api_client):
    payload = {"facility_id": _active_facility(api_client), "amount_bdt": 45462.33}
    resp = api_client.post("/api/kendra/repay", json=payload)
    assert resp.status_code == 200
    data = resp.json()
    assert data["status"] == "REPAID"
    assert data["total_repaid_bdt"] == 45462.33
    assert data["voice_bot_telemetry"]["language"] == "bn-BD"


def test_fastapi_bailout_endpoint_is_monsoon_grace(api_client):
    """Deprecated /bailout route: one-shot 14-day grace on an ACTIVE facility; collateral stays locked."""
    facility_id = _active_facility(api_client)
    payload = {"facility_id": facility_id, "trigger_reason": "COVARIANT_MONSOON_FLOODING_EXOGENOUS_SHOCK"}
    assert api_client.post("/api/kendra/bailout", json=payload).status_code == 400  # attestation required

    bare_hash = {**payload, "weather_attestation_hash": ATTESTATION}  # no signed provenance
    assert api_client.post("/api/kendra/bailout", json=bare_hash).status_code == 400
    attested = {**payload, "weather_attestation": signed_weather(facility_id)}
    resp = api_client.post("/api/kendra/bailout", json=attested)
    assert resp.status_code == 200
    data = resp.json()
    assert data["status"] == "GRACE_EXTENDED"
    assert data["collateral_status"] == "LOCKED"
    assert data["grace_extension_days"] == 14
    assert api_client.post("/api/kendra/bailout", json=attested).status_code == 409


def test_sandbox_attestor_grants_grace_labelled_and_never_in_production(api_client, monkeypatch):
    """The UI's monsoon request uses the sandbox TEST issuer, labelled as such; production refuses it."""
    facility_id = _active_facility(api_client)
    payload = {"facility_id": facility_id, "use_sandbox_attestor": True}

    import api.index
    from api.core.attestations import issue_sandbox_weather_attestation

    monkeypatch.setenv("KENDRA_ENV", "production")
    assert issue_sandbox_weather_attestation(facility_id) is None  # the public test key proves nothing there
    monkeypatch.delenv("KENDRA_ENV")
    with monkeypatch.context() as m:
        m.setattr(api.index, "issue_sandbox_weather_attestation", lambda _fid: None)
        refused = api_client.post("/api/kendra/bailout", json=payload)
    assert refused.status_code == 400 and "SANDBOX_ATTESTOR_DISABLED_IN_PRODUCTION" in refused.text

    resp = api_client.post("/api/kendra/bailout", json=payload)
    assert resp.status_code == 200, resp.text
    data = resp.json()
    assert data["status"] == "GRACE_EXTENDED" and data["attestation_source"] == "SANDBOX_TEST_ISSUER"
    # The extension moves maturity out by exactly the 14 monsoon days.
    ledger = api_client.get("/api/kendra/ledger", params={"facility_id": facility_id}).json()["facility"]
    assert ledger["matures_at"] == syndicate_fsm.facility_matures_at(ledger)


def test_environment_reports_modes_without_secrets(api_client, monkeypatch):
    monkeypatch.delenv("KENDRA_ENV", raising=False)
    env = api_client.get("/api/kendra/environment").json()
    assert env == {
        "production": False,
        "chain_mode": "OFFLINE_SIMULATION",
        "mfs_mode": "MFS_SANDBOX",
        "weather_attestor": "SANDBOX_TEST_ISSUER",
        "perception": env["perception"],
    }
    assert env["perception"] in {"GEMINI", "RULE_BASED_BANGLA_PARSER"}


def test_ledger_reports_maturity_from_tenor_and_grace(api_client):
    facility_id = _active_facility(api_client)
    row = api_client.get("/api/kendra/ledger", params={"facility_id": facility_id}).json()["facility"]
    started = float(row.get("created_at") or row["updated_at"])
    grace = int((row.get("terms") or {}).get("grace_days", 3))
    assert row["matures_at"] == started + (row["tenor_days"] + grace) * 86400


def test_fastapi_ledger_endpoint_rehydrates_a_facility(api_client):
    """Regression (I3): the UI rehydrates after reload from /api/kendra/ledger; 8138683 had removed it."""
    facility_id = _active_facility(api_client)
    resp = api_client.get("/api/kendra/ledger", params={"facility_id": facility_id})
    assert resp.status_code == 200
    assert resp.json()["facility"]["facility_id"] == facility_id and resp.json()["facility"]["status"] == "ACTIVE"
    assert api_client.get("/api/kendra/ledger", params={"facility_id": "INV-DOES-NOT-EXIST"}).status_code == 404
    assert facility_id in {f["facility_id"] for f in api_client.get("/api/kendra/ledger").json()["facilities"]}


def test_fastapi_state_endpoint(api_client):
    empty = api_client.get("/api/kendra/state").json()  # no fixture facility is presented as live state
    assert empty["current_facility"] is None and empty["guarantor_quorum"] == []
    assert len(empty["agent_mandates"]) == 5

    facility_id = _active_facility(api_client)
    resp = api_client.get("/api/kendra/state")
    assert resp.status_code == 200
    data = resp.json()
    assert data["status"] == "OPERATIONAL"
    assert data["current_facility"]["facility_id"] == facility_id
    quorum = data["guarantor_quorum"]
    assert len(quorum) == 3 and math.isclose(sum(g["stake_bdt"] for g in quorum), data["current_facility"]["gross_repayment_bdt"], abs_tol=0.01)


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
