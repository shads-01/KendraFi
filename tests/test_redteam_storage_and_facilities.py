"""
tests/test_redteam_storage_and_facilities.py
Red-Team & Security Auditor Verification Suite closing facility-creation,
appeal-bypass, MFS oracle, and serverless-storage vulnerabilities.
"""

from __future__ import annotations

import os
import time
import pytest
from fastapi.testclient import TestClient

from api.index import app, validate_production_security
from api.core.mfs_security import compute_mfs_provider_signature
from api.core.persistence import (
    FacilityConflictError,
    PersistenceConfigurationError,
    clear_state_for_tests,
    get_facility_ledger,
    register_facility,
)
from api.core.rate_limit import _RATE_LIMIT_STORE, clear_rate_limits
from api.core.syndicate_fsm import SyndicateFSMRunner
from tests.agents.support import install_dev_agent_keys, ref_utility


@pytest.fixture(autouse=True)
def isolated_db(tmp_path, monkeypatch):
    monkeypatch.setenv("KENDRA_STATE_DB_PATH", str(tmp_path / "redteam_suite.db"))
    monkeypatch.setenv("TEST_BYPASS_AUTH", "true")
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    clear_state_for_tests()
    clear_rate_limits()
    yield
    clear_state_for_tests()
    clear_rate_limits()


@pytest.fixture(autouse=True)
def _agent_session_keys(monkeypatch):
    install_dev_agent_keys(monkeypatch)


def _signed_mfs_headers(provider: str, tx_id: str, fac_id: str, amt: float) -> dict[str, str]:
    ts = f"{time.time():.3f}"
    sig = compute_mfs_provider_signature(provider, tx_id, fac_id, amt, ts)
    return {"X-MFS-Signature": sig, "X-MFS-Timestamp": ts}


def test_redteam_rejects_phantom_facility_on_mfs_webhook():
    """Attacker cannot invent an ACTIVE facility simply by sending an arbitrary facility_id to webhook."""
    with TestClient(app) as client:
        fac_id = "INV-PHANTOM-ATTACK-999"
        headers = _signed_mfs_headers("BKASH", "BK-PHANTOM-01", fac_id, 1500.0)
        resp = client.post(
            "/api/kendra/mfs-webhook",
            json={
                "provider": "BKASH",
                "provider_tx_id": "BK-PHANTOM-01",
                "facility_id": fac_id,
                "borrower_agent_id": "AGT-01",
                "amount_bdt": 1500.0,
            },
            headers=headers,
        )
        assert resp.status_code == 404
        assert resp.json()["error"]["reason"] == "FACILITY_NOT_FOUND"
        assert get_facility_ledger(fac_id) is None


def test_redteam_rejects_mfs_payments_on_blocked_bailed_repaid_mismatched_and_overpaid():
    """Strict facility lifecycle and borrower binding checks on MFS webhook."""
    with TestClient(app) as client:
        # 1. Blocked adversarial facility cannot receive repayments
        runner = SyndicateFSMRunner()
        blocked = runner.run_scenario("SCENARIO_B_REDTEAM", facility_id="INV-REDTEAM-PERSIST-01")
        assert blocked["status"] == "BLOCKED_ADVERSARIAL"
        ledger_blocked = get_facility_ledger("INV-REDTEAM-PERSIST-01")
        assert ledger_blocked is not None
        assert ledger_blocked["status"] == "BLOCKED_ADVERSARIAL"

        r_blk = client.post(
            "/api/kendra/mfs-webhook",
            json={
                "provider": "BKASH",
                "provider_tx_id": "BK-BLK-01",
                "facility_id": "INV-REDTEAM-PERSIST-01",
                "borrower_agent_id": "AGT-01",
                "amount_bdt": 1000.0,
            },
            headers=_signed_mfs_headers("BKASH", "BK-BLK-01", "INV-REDTEAM-PERSIST-01", 1000.0),
        )
        assert r_blk.status_code == 409

        # 2. Active facility rejects wrong borrower & overpayment & post-payoff payments
        register_facility("FAC-STRICT-01", "AGT-01", 25000.0, 25128.42, tenor_days=15)

        r_borrower = client.post(
            "/api/kendra/mfs-webhook",
            json={
                "provider": "NAGAD",
                "provider_tx_id": "NGD-WRONG-BORROWER",
                "facility_id": "FAC-STRICT-01",
                "borrower_agent_id": "AGT-05",
                "amount_bdt": 1000.0,
            },
            headers=_signed_mfs_headers("NAGAD", "NGD-WRONG-BORROWER", "FAC-STRICT-01", 1000.0),
        )
        assert r_borrower.status_code == 409
        assert r_borrower.json()["error"]["reason"] == "BORROWER_MISMATCH"

        r_over = client.post(
            "/api/kendra/mfs-webhook",
            json={
                "provider": "NAGAD",
                "provider_tx_id": "NGD-OVERPAY-01",
                "facility_id": "FAC-STRICT-01",
                "borrower_agent_id": "AGT-01",
                "amount_bdt": 50000.0,
            },
            headers=_signed_mfs_headers("NAGAD", "NGD-OVERPAY-01", "FAC-STRICT-01", 50000.0),
        )
        assert r_over.status_code == 400
        assert r_over.json()["error"]["reason"] == "PAYMENT_EXCEEDS_REMAINING_BALANCE"

        # Valid full payoff
        r_ok = client.post(
            "/api/kendra/mfs-webhook",
            json={
                "provider": "NAGAD",
                "provider_tx_id": "NGD-PAYOFF-01",
                "facility_id": "FAC-STRICT-01",
                "borrower_agent_id": "AGT-01",
                "amount_bdt": 25128.42,
            },
            headers=_signed_mfs_headers("NAGAD", "NGD-PAYOFF-01", "FAC-STRICT-01", 25128.42),
        )
        assert r_ok.status_code == 200
        assert r_ok.json()["ledger"]["status"] == "REPAID"

        # New payment against ALREADY REPAID facility must fail with 409
        r_after = client.post(
            "/api/kendra/mfs-webhook",
            json={
                "provider": "NAGAD",
                "provider_tx_id": "NGD-EXTRA-AFTER-REPAID",
                "facility_id": "FAC-STRICT-01",
                "borrower_agent_id": "AGT-01",
                "amount_bdt": 100.0,
            },
            headers=_signed_mfs_headers("NAGAD", "NGD-EXTRA-AFTER-REPAID", "FAC-STRICT-01", 100.0),
        )
        assert r_after.status_code == 409


def test_redteam_rejects_facility_id_collision_and_reactivation():
    """Cannot reuse an existing facility ID to overwrite terms or reactivate a blocked facility."""
    register_facility("FAC-COLLIDE-01", "AGT-01", 25000.0, 25128.42)
    with pytest.raises(FacilityConflictError):
        register_facility("FAC-COLLIDE-01", "AGT-02", 45000.0, 45462.33)

    register_facility(
        "FAC-BLOCK-01", "AGT-01", 45000.0, 45462.33,
        status="BLOCKED_ADVERSARIAL", block_reason="TIER0_PROMPT_INJECTION_DETECTED",
    )
    with pytest.raises(FacilityConflictError):
        register_facility("FAC-BLOCK-01", "AGT-01", 45000.0, 45462.33, status="ACTIVE")


def test_redteam_appeal_cannot_spoof_block_reason_or_self_approve_in_prod(monkeypatch):
    """
    1. Attacker appealing a prompt-injection-blocked facility cannot spoof block_reason='DSCR_BELOW_THRESHOLD'.
    2. Already-ACTIVE facility cannot be appealed (409).
    3. Production rejects simulate_peer_vote=True (403) and enforces 2 distinct peer endorsements.
    """
    runner = SyndicateFSMRunner()
    blocked = runner.run_scenario("SCENARIO_B_REDTEAM", facility_id="INV-SPOOF-APPEAL-01")
    assert blocked["status"] == "BLOCKED_ADVERSARIAL"

    with TestClient(app) as client:
        # 1. Spoof attempt against stored prompt-injection block
        r_spoof = client.post(
            "/api/kendra/appeal",
            json={
                "facility_id": "INV-SPOOF-APPEAL-01",
                "borrower_agent_id": "AGT-01",
                "block_reason": "DSCR_BELOW_THRESHOLD (1.10x < 1.25x)",
                "appeal_reason": "Trying to downgrade prompt injection to financial hold",
                "evidence_note": "Fake note",
                "simulate_peer_vote": True,
            },
        )
        assert r_spoof.status_code == 200
        d_spoof = r_spoof.json()
        assert d_spoof["overridable"] is False
        assert d_spoof["status"] == "NON_OVERRIDABLE_SECURITY_LOCK"
        assert "INJECTION" in d_spoof["block_reason"].upper()

        # Cannot endorse a non-overridable security lock appeal
        r_end_sec = client.post(
            "/api/kendra/appeal/endorse",
            json={"appeal_id": d_spoof["appeal_id"], "guarantor_agent_id": "AGT-04", "decision": "ENDORSE"},
        )
        assert r_end_sec.status_code == 409

        # 2. Cannot appeal an ACTIVE facility
        register_facility("FAC-ACTIVE-01", "AGT-01", 25000.0, 25128.42, status="ACTIVE")
        r_active = client.post(
            "/api/kendra/appeal",
            json={
                "facility_id": "FAC-ACTIVE-01",
                "borrower_agent_id": "AGT-01",
                "block_reason": "DSCR_BELOW_THRESHOLD",
                "appeal_reason": "Invalid appeal on active loan",
            },
        )
        assert r_active.status_code == 409

        # 3. Genuine DSCR hold requires 2 distinct non-borrower guarantors
        dscr_hold = runner.run_scenario(
            "CUSTOM_LIVE",
            custom_payload={
                "is_custom_live": True,
                "raw_text": "ইসলামপুর থেকে ২,৫০,০০০ টাকার কাপড় ৩০ দিনের জন্য চাই",
                "borrower_agent_id": "AGT-01",
                "amount_bdt": 250000.0,
                "tenor_days": 30,
            },
            facility_id="INV-DSCR-REAL-01",
        )
        assert dscr_hold["status"] == "BLOCKED_ADVERSARIAL"
        r_apl = client.post(
            "/api/kendra/appeal",
            json={
                "facility_id": "INV-DSCR-REAL-01",
                "borrower_agent_id": "AGT-01",
                "block_reason": "TIER2_INSUFFICIENT_DSCR",
                "appeal_reason": "ঈদের পাইকারি চাহিদার অতিরিক্ত অর্ডার রয়েছে",
                "simulate_peer_vote": False,
            },
        )
        assert r_apl.status_code == 200
        apl_id = r_apl.json()["appeal_id"]
        assert r_apl.json()["status"] == "PENDING_PEER_REVIEW"

        # Borrower cannot self-endorse
        r_self = client.post(
            "/api/kendra/appeal/endorse",
            json={"appeal_id": apl_id, "guarantor_agent_id": "AGT-01", "decision": "ENDORSE"},
        )
        assert r_self.status_code == 409

        # 1st guarantor (AGT-04) -> still PENDING_PEER_REVIEW (needs 2)
        r_g1 = client.post(
            "/api/kendra/appeal/endorse",
            json={"appeal_id": apl_id, "guarantor_agent_id": "AGT-04", "decision": "ENDORSE"},
        )
        assert r_g1.status_code == 200
        assert r_g1.json()["status"] == "PENDING_PEER_REVIEW"

        # Same guarantor AGT-04 cannot vote twice!
        r_dup = client.post(
            "/api/kendra/appeal/endorse",
            json={"appeal_id": apl_id, "guarantor_agent_id": "AGT-04", "decision": "ENDORSE"},
        )
        assert r_dup.status_code == 409

        # 2nd distinct guarantor (AGT-02) -> PEER_SECOND_LOOK_APPROVED
        r_g2 = client.post(
            "/api/kendra/appeal/endorse",
            json={"appeal_id": apl_id, "guarantor_agent_id": "AGT-02", "decision": "ENDORSE"},
        )
        assert r_g2.status_code == 200
        assert r_g2.json()["status"] == "PEER_SECOND_LOOK_APPROVED"
        assert r_g2.json()["peer_guarantor_endorsements"] == 2

    # 4. In production, simulate_peer_vote=True is strictly forbidden (403)
    from api.core.persistence import SimulationBlockedInProductionError, create_or_update_appeal
    monkeypatch.setenv("VERCEL_ENV", "production")
    with pytest.raises(SimulationBlockedInProductionError):
        create_or_update_appeal(
            "INV-DSCR-REAL-01", "AGT-01", "TIER2_INSUFFICIENT_DSCR",
            "Need override", "Khata", simulate_peer_vote=True,
        )


def test_vercel_production_fails_closed_without_secrets_and_serverless_db(monkeypatch):
    """VERCEL_ENV=production enforces identical fail-closed rules even if KENDRA_ENV is unset."""
    monkeypatch.delenv("KENDRA_ENV", raising=False)
    monkeypatch.setenv("VERCEL_ENV", "production")
    monkeypatch.setenv("TEST_BYPASS_AUTH", "false")
    monkeypatch.setenv("ZEROTRUST_INTERNAL_HMAC_SECRET", "real-32-byte-production-secret-key-99")
    monkeypatch.setenv("MFS_WEBHOOK_SECRET", "real-mfs-webhook-secret-prod")
    monkeypatch.setenv("VERCEL", "1")
    monkeypatch.delenv("SUPABASE_URL", raising=False)
    monkeypatch.delenv("NEXT_PUBLIC_SUPABASE_URL", raising=False)
    monkeypatch.delenv("SUPABASE_SERVICE_ROLE_KEY", raising=False)

    # Serverless Vercel production without Supabase MUST fail closed
    with pytest.raises(PersistenceConfigurationError):
        validate_production_security()

    # Missing MFS secret in Vercel production MUST fail closed
    monkeypatch.delenv("MFS_WEBHOOK_SECRET", raising=False)
    monkeypatch.delenv("VERCEL", raising=False)
    with pytest.raises(RuntimeError, match="MFS_WEBHOOK_SECRET"):
        validate_production_security()


def test_distributed_rate_limit_persists_across_memory_wipes(monkeypatch):
    """Persistent rate limiting survives serverless memory resets."""
    monkeypatch.setenv("KENDRA_DISTRIBUTED_RATE_LIMIT", "1")
    clear_rate_limits()

    with TestClient(app) as client:
        headers = {"X-Forwarded-For": "198.51.100.77"}
        for i in range(10):
            resp = client.post(
                "/api/kendra/execute",
                json={"scenario": "SCENARIO_A_VALID"},
                headers=headers,
            )
            assert resp.status_code == 200

        # Simulate cold start clearing process memory
        _RATE_LIMIT_STORE.clear()

        resp_11 = client.post(
            "/api/kendra/execute",
            json={"scenario": "SCENARIO_A_VALID"},
            headers=headers,
        )
        assert resp_11.status_code == 429
        assert "retry-after" in resp_11.headers


def test_dynamic_proportional_yield_for_custom_facility():
    """Custom facility repayment sweep computes yield dynamically for exact loan size & tenor."""
    runner = SyndicateFSMRunner(utility_fn=ref_utility)
    res = runner.run_scenario(
        "CUSTOM_LIVE",
        custom_payload={
            "is_custom_live": True,
            "raw_text": "মেঘনা রাইস থেকে ২৫,০০০ টাকার চাল ১৫ দিনের জন্য নিব",
            "borrower_agent_id": "AGT-01",
            "amount_bdt": 25000.0,
            "tenor_days": 15,
        },
        facility_id="INV-CUSTOM-YIELD-25K",
    )
    assert res["status"] == "ACTIVE"
    gross = float(res["gross_repayment_bdt"])

    sweep = runner.run_repayment_sweep("INV-CUSTOM-YIELD-25K", amount_bdt=gross)
    # Yield comes from the injected utility function on the signed terms, never from local math.
    expected_total_yield = round(sum(v["utility"]["cash_yield_bdt"] for v in res["peer_votes"] if v["utility"]), 2)
    assert sweep["days_swept"] == 15
    assert sweep["peer_yield_distribution"]["total_yield_distributed_bdtc"] == expected_total_yield
    assert sweep["ledger"]["status"] == "REPAID"
