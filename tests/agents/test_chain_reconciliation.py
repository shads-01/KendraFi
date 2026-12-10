"""B4: wash holds terminate, monsoon relief is a grace extension on an ACTIVE facility, and durable state
follows confirmed chain evidence through the ChainGateway (v1 test doubles only)."""
import json

import pytest

from api.agents.chain_gateway import OfflineSimulationGateway, reconcile_chain_result
from api.core.persistence import (
    FacilityConflictError,
    FacilityNotFoundError,
    FacilityValidationError,
    clear_state_for_tests,
    get_facility_ledger,
    register_facility,
)
from api.core.schemas import EscrowExecutionResult
from api.core.syndicate_fsm import SyndicateFSMRunner
from tests.agents.support import (
    BLOCKED,
    INTERFACE,
    TX_HASH,
    USEROP_HASH,
    ScriptedChainGateway,
    confirmed_receipt,
    failed_receipt,
    install_dev_agent_keys,
    ref_utility,
    signed_weather,
    timeout_receipt,
    weather_hash,
)

ATTESTATION = "0x" + "5e" * 32
DURABLE = {s.split("(")[0].strip() for s in INTERFACE["DurableState"].split("|")}


@pytest.fixture(autouse=True)
def isolated(tmp_path, monkeypatch):
    monkeypatch.setenv("KENDRA_STATE_DB_PATH", str(tmp_path / "chain.db"))
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    install_dev_agent_keys(monkeypatch)
    clear_state_for_tests()
    yield
    clear_state_for_tests()


@pytest.fixture
def mock_relayer():
    return ScriptedChainGateway()


@pytest.fixture
def runner(mock_relayer):
    return SyndicateFSMRunner(utility_fn=ref_utility, chain_gateway=mock_relayer)


def test_wash_hold_never_calls_escrow_or_bailout(runner, mock_relayer):
    state = runner.run_scenario("SCENARIO_C_SYBIL_WASH")
    assert state["status"] == "SYBIL_WASH_COLLUSION_HOLD"
    assert state["fsm_trace"] == BLOCKED["fsm_trace"]
    assert mock_relayer.calls == []
    assert mock_relayer.escrow_calls == 0 and mock_relayer.bailout_calls == 0
    assert state["tx_result"] is None and state["zk_proof"] is None and state["cnp_messages"] == []
    assert state["risk_report"]["status"] == "SYBIL_WASH_COLLUSION_HOLD"
    assert state["capital_stack_bdt"] == 0
    ledger = get_facility_ledger(state["facility_id"])
    assert ledger["status"] == "SYBIL_WASH_COLLUSION_HOLD" and ledger["collateral_unlocked"] is False
    with pytest.raises(FacilityConflictError):
        runner.run_monsoon_grace(state["facility_id"], signed_weather(state["facility_id"]))
    assert mock_relayer.calls == []


def test_timeout_is_pending_and_does_not_finalize_ledger():
    register_facility("FAC-1", "AGT-01", 45000.0, 45462.33, status="READY_FOR_CHAIN")
    ledger = reconcile_chain_result("FAC-1", timeout_receipt(), operation="ESCROW")
    assert ledger["status"] == "CHAIN_SETTLEMENT_PENDING"
    assert ledger["collateral_unlocked"] is False
    assert ledger["tx_result"]["userOpHash"] == USEROP_HASH


def test_pending_escrow_reconciles_by_hash_without_resubmitting(runner, mock_relayer):
    mock_relayer.returns("escrow", timeout_receipt()).returns("lookup", timeout_receipt(), confirmed_receipt())
    res = runner.run_scenario("SCENARIO_A_VALID")
    fid = res["facility_id"]
    assert res["status"] == "CHAIN_SETTLEMENT_PENDING"
    assert res["tx_result"]["status"] == "CHAIN_SETTLEMENT_PENDING"
    assert mock_relayer.escrow_calls == 1

    still = runner.reconcile_pending(fid)
    assert still["status"] == "CHAIN_SETTLEMENT_PENDING"
    done = runner.reconcile_pending(fid)
    assert done["status"] == "ACTIVE" and done["tx_result"]["tx_hash"] == TX_HASH
    assert mock_relayer.escrow_calls == 1  # never resubmitted blindly
    assert [c[1] for c in mock_relayer.calls if c[0] == "get_transaction"] == [USEROP_HASH, USEROP_HASH]
    assert runner.reconcile_pending(fid)["status"] == "ACTIVE"  # nothing pending: no further chain calls
    assert mock_relayer.count("get_transaction") == 2


def test_failed_escrow_is_not_active(runner, mock_relayer):
    mock_relayer.returns("escrow", failed_receipt())
    res = runner.run_scenario("SCENARIO_A_VALID")
    assert res["status"] == "CHAIN_SETTLEMENT_FAILED"
    ledger = get_facility_ledger(res["facility_id"])
    assert ledger["status"] == "CHAIN_SETTLEMENT_FAILED" and ledger["tx_result"]["error"] == "EXECUTION_REVERTED"
    with pytest.raises(FacilityConflictError):
        runner.run_monsoon_grace(res["facility_id"], signed_weather(res["facility_id"]))


def test_confirmed_escrow_is_active_with_full_terms_and_signatures(runner, mock_relayer):
    res = runner.run_scenario("SCENARIO_A_VALID")
    assert res["status"] == "ACTIVE" and res["tx_result"]["tx_mode"] == "LIVE_AA_USEROP"
    (_, invoice_id, sigs), = [c for c in mock_relayer.calls if c[0] == "execute_escrow"]
    assert invoice_id == res["facility_id"] and list(sigs) == res["quorum_signatures"]
    assert res["tx_result"]["signer_proofs"] == res["signer_proofs"]
    ledger = get_facility_ledger(res["facility_id"])
    assert ledger["terms"]["guarantor_stakes"] == res["final_terms"]["guarantor_stakes"]
    envelope = EscrowExecutionResult(**{k: res[k] for k in EscrowExecutionResult.model_fields})
    assert envelope.status in DURABLE and envelope.capital_stack_bdt == 90462.33


def test_offline_simulation_is_labelled_and_never_a_live_claim():
    res = SyndicateFSMRunner(utility_fn=ref_utility, chain_gateway=OfflineSimulationGateway()).run_scenario("SCENARIO_A_VALID")
    assert res["status"] == "ACTIVE"
    tx = res["tx_result"]
    assert (tx["tx_mode"], tx["status"], tx["tx_hash"], tx["userOpHash"]) == ("OFFLINE_SIMULATION", "OFFLINE_SIMULATED", None, None)
    assert tx["simulation_id"].startswith("SIM-")
    assert get_facility_ledger(res["facility_id"])["settlement_mode"] == "OFFLINE_SIMULATION"


def test_monsoon_requires_existing_active_facility(runner, mock_relayer):
    with pytest.raises(FacilityNotFoundError):
        runner.run_monsoon_grace("UNKNOWN-FACILITY", signed_weather("UNKNOWN-FACILITY"))
    res = runner.run_scenario("SCENARIO_A_VALID")
    fid = res["facility_id"]
    with pytest.raises(FacilityValidationError):
        runner.run_monsoon_grace(fid, None)
    with pytest.raises(FacilityValidationError):
        runner.run_monsoon_grace(fid, "0x" + "00" * 32)
    with pytest.raises(FacilityValidationError):
        runner.run_monsoon_grace(fid, ATTESTATION)  # a bare hash carries no verifiable provenance
    with pytest.raises(FacilityValidationError):
        runner.run_monsoon_grace(fid, signed_weather("ANOTHER-FACILITY"))  # replay for another facility
    assert mock_relayer.grace_calls == 0

    attestation = signed_weather(fid)
    out = runner.run_monsoon_grace(fid, attestation)
    assert out["status"] == "GRACE_EXTENDED"
    assert out["ledger"]["status"] == "GRACE_EXTENDED"
    assert out["ledger"]["collateral_unlocked"] is False
    assert out["collateral_status"] == "LOCKED"
    assert mock_relayer.grace_calls == 1 and mock_relayer.calls[-1] == ("extend_monsoon_grace", fid, weather_hash(attestation))
    with pytest.raises(FacilityConflictError):
        runner.run_monsoon_grace(fid, attestation)  # one-shot
    assert mock_relayer.grace_calls == 1


def test_bailed_out_is_never_written():
    import api.core.syndicate_fsm as fsm
    import inspect

    assert '"BAILED_OUT"' not in inspect.getsource(fsm)
    assert "execute_onchain_monsoon_bailout" not in inspect.getsource(fsm)
    assert "chain_executor" not in inspect.getsource(fsm)  # chain behavior only through ChainGateway
    assert json.dumps(BLOCKED["ledger"]).count("collateral_unlocked") == 1
