"""B5: an MFS receipt credits the off-chain ledger once (OFFCHAIN_PAID); REPAID needs confirmed chain
evidence through the ChainGateway. Provider receipts are SimulatedMFSProvider receipts (v1 test doubles)."""
import time

import pytest
from fastapi.testclient import TestClient

import api.index
from api.core.mfs_provider import SimulatedMFSProvider
from api.core.mfs_security import compute_mfs_provider_signature
from api.core.persistence import clear_state_for_tests, get_facility_ledger
from api.core.rate_limit import clear_rate_limits
from api.core.syndicate_fsm import SyndicateFSMRunner
from tests.agents.support import ScriptedChainGateway, install_dev_agent_keys, ref_utility, timeout_receipt

DAILY, LAST = 1515.41, 1515.44  # 29 x 1,515.41 + 1,515.44 = 45,462.33


@pytest.fixture
def mock_chain():
    return ScriptedChainGateway()


@pytest.fixture
def client(tmp_path, monkeypatch, mock_chain):
    monkeypatch.setenv("KENDRA_STATE_DB_PATH", str(tmp_path / "mfs.db"))
    monkeypatch.setenv("TEST_BYPASS_AUTH", "true")
    install_dev_agent_keys(monkeypatch)
    clear_state_for_tests()
    runner = SyndicateFSMRunner(utility_fn=ref_utility, chain_gateway=mock_chain)
    monkeypatch.setattr(api.index, "runner", runner)
    with TestClient(api.index.app) as c:
        c.facility_id = runner.run_scenario("SCENARIO_A_VALID")["facility_id"]
        yield c
    clear_state_for_tests()


def webhook(client, tx_id, amount, *, ts=None, sig=None, signed_amount=None):
    clear_rate_limits()  # a 30-day schedule replayed in one test exceeds the 30/min webhook limit
    ts = ts or f"{time.time():.3f}"
    body = {"provider": "BKASH", "provider_tx_id": tx_id, "facility_id": client.facility_id,
            "borrower_agent_id": "AGT-01", "amount_bdt": amount, "msisdn_masked": "017XX-XXX890"}
    sig = sig or compute_mfs_provider_signature("BKASH", tx_id, client.facility_id, signed_amount or amount, ts)
    return client.post("/api/kendra/mfs-webhook", json=body, headers={"X-MFS-Signature": sig, "X-MFS-Timestamp": ts})


def pay_installments(client, days=29):
    for day in range(days):
        assert webhook(client, f"BK-DAY-{day:02d}", DAILY).status_code == 200


def test_simulated_provider_is_explicitly_simulated():
    assert SimulatedMFSProvider().simulated is True


def test_partial_receipts_keep_facility_active_without_chain_call(client, mock_chain):
    pay_installments(client, days=3)
    ledger = get_facility_ledger(client.facility_id)
    assert ledger["status"] == "ACTIVE" and ledger["paid_bdt"] == round(3 * DAILY, 2)
    assert ledger["yield_distributed_bdt"] == 0.0
    assert mock_chain.repayment_calls == 0


def test_mfs_receipt_credits_offchain_once_without_claiming_chain_repayment(client, mock_chain):
    mock_chain.repayment_returns(timeout_receipt())
    pay_installments(client)
    first = webhook(client, "BK-DAY-29", LAST).json()
    replay = webhook(client, "BK-DAY-29", LAST).json()
    assert first["offchain_status"] == "OFFCHAIN_PAID"
    assert first["ledger"]["paid_bdt"] == 45462.33
    assert replay["status"] == "ALREADY_PROCESSED_IDEMPOTENT"
    assert mock_chain.repayment_calls <= 1


def test_chain_timeout_after_mfs_receipt_is_pending_not_repaid(client, mock_chain):
    mock_chain.repayment_returns(timeout_receipt())
    pay_installments(client)
    result = webhook(client, "BK-DAY-29", LAST).json()
    assert result["ledger"]["status"] == "CHAIN_SETTLEMENT_PENDING"
    assert result["ledger"]["collateral_unlocked"] is False
    assert result["peer_yield_distribution"] is None


def test_confirmed_chain_repayment_finalizes_repaid_with_yield(client, mock_chain):
    pay_installments(client)
    result = webhook(client, "BK-DAY-29", LAST).json()
    assert result["status"] == "REPAID" and mock_chain.repayment_calls == 1
    assert result["ledger"]["collateral_unlocked"] is True
    assert result["peer_yield_distribution"]["total_yield_distributed_bdtc"] == 37.37


def test_pending_repayment_reconciles_by_hash_without_resubmitting(client, mock_chain):
    mock_chain.repayment_returns(timeout_receipt())
    pay_installments(client)
    webhook(client, "BK-DAY-29", LAST)
    ledger = api.index.runner.reconcile_pending(client.facility_id)
    assert ledger["status"] == "REPAID" and mock_chain.repayment_calls == 1


@pytest.mark.parametrize("case", ["expired", "wrong_signature", "tampered_amount"])
def test_invalid_receipts_are_rejected_without_credit(client, mock_chain, case):
    if case == "expired":
        resp = webhook(client, "BK-BAD", DAILY, ts=f"{time.time() - 3600:.3f}")
    elif case == "wrong_signature":
        resp = webhook(client, "BK-BAD", DAILY, sig="0" * 64)
    else:
        resp = webhook(client, "BK-BAD", 45462.33, signed_amount=DAILY)
    assert resp.status_code == 401
    assert get_facility_ledger(client.facility_id)["paid_bdt"] == 0.0
    assert mock_chain.repayment_calls == 0
