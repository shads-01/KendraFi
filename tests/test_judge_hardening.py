"""
tests/test_judge_hardening.py
Verification suite closing every engineering & security gap raised in the judge audit:
1. Honest offline fallback (`OFFLINE_SIMULATION`, `tx_hash=None`) instead of fabricated replay hashes.
2. Strict external MFS provider HMAC-SHA256 verification & anti-replay timestamp rejection (`401`).
3. Durable ACID SQLite webhook deduplication surviving fresh client / worker restarts.
4. Stateful partial MFS credit servicing ledger (`ACTIVE -> PARTIALLY_PAID -> REPAID`).
5. Shopkeeper appeal & peer second-look workflow vs immutable prompt-injection security lock.
"""

import os
import time
from fastapi.testclient import TestClient

from api.index import app
from api.core.chain_executor import KendraChainRelayer
from api.core.mfs_security import compute_mfs_provider_signature
from api.core.persistence import clear_state_for_tests
from api.core.syndicate_fsm import SyndicateFSMRunner


def test_offline_simulation_never_fakes_tx_hash():
    relayer = KendraChainRelayer(rpc_url="http://127.0.0.1:9999")
    res = relayer.execute_onchain_escrow(
        invoice_id="INV-HONEST-CHECK-001",
        borrower="0x14dC79964da2C08b23698B3D3cc7Ca32193d9955",
        supplier="0x71c0000000000000000000000000000000000a91",
        principal_bdt=30000.0,
        gross_repayment_bdt=30308.22,
        tenor_days=30,
    )
    assert res["tx_mode"] == "OFFLINE_SIMULATION"
    assert res["tx_hash"] is None
    assert res["explorer_url"] is None
    assert res["simulation_id"].startswith("SIM-ESCROW-")


def test_mfs_webhook_rejects_missing_tampered_and_expired_provider_signatures(tmp_path, monkeypatch):
    monkeypatch.setenv("KENDRA_STATE_DB_PATH", str(tmp_path / "mfs_sig.db"))
    clear_state_for_tests()
    orig_bypass = os.environ.get("TEST_BYPASS_AUTH")
    try:
        os.environ["TEST_BYPASS_AUTH"] = "true"
        with TestClient(app) as client:
            payload = {
                "provider": "BKASH",
                "provider_tx_id": "BK-SPOOF-001",
                "facility_id": "INV-2026-DHAKA",
                "borrower_agent_id": "AGT-01",
                "amount_bdt": 1515.41,
            }
            # 1. Missing X-MFS-Signature -> 401
            r_missing = client.post("/api/kendra/mfs-webhook", json=payload)
            assert r_missing.status_code == 401

            # 2. Tampered signature -> 401
            ts = f"{time.time():.3f}"
            r_tampered = client.post(
                "/api/kendra/mfs-webhook",
                json=payload,
                headers={"X-MFS-Signature": "0" * 64, "X-MFS-Timestamp": ts},
            )
            assert r_tampered.status_code == 401

            # 3. Expired timestamp (> 300s skew) -> 401
            old_ts = f"{time.time() - 600:.3f}"
            old_sig = compute_mfs_provider_signature("BKASH", "BK-SPOOF-001", "INV-2026-DHAKA", 1515.41, old_ts)
            r_expired = client.post(
                "/api/kendra/mfs-webhook",
                json=payload,
                headers={"X-MFS-Signature": old_sig, "X-MFS-Timestamp": old_ts},
            )
            assert r_expired.status_code == 401
    finally:
        clear_state_for_tests()
        if orig_bypass is None:
            os.environ.pop("TEST_BYPASS_AUTH", None)
        else:
            os.environ["TEST_BYPASS_AUTH"] = orig_bypass


def test_persistent_sqlite_deduplication_and_partial_mfs_servicing(tmp_path, monkeypatch):
    monkeypatch.setenv("KENDRA_STATE_DB_PATH", str(tmp_path / "mfs_ledger.db"))
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    clear_state_for_tests()
    orig_bypass = os.environ.get("TEST_BYPASS_AUTH")

    try:
        os.environ["TEST_BYPASS_AUTH"] = "true"
        # Disburse a 25,000 BDT 15-day custom facility first (~25,128.42 BDT gross)
        runner = SyndicateFSMRunner()
        res = runner.run_scenario(
            "CUSTOM_LIVE",
            custom_payload={
                "is_custom_live": True,
                "raw_text": "মেঘনা রাইস থেকে ২৫,০০০ টাকার চাল ১৫ দিনের জন্য নিব",
                "borrower_agent_id": "AGT-01",
                "amount_bdt": 25000.0,
                "tenor_days": 15,
            },
            facility_id="INV-PARTIAL-001",
        )
        assert res["status"] == "SUCCESS"
        gross = float(res["gross_repayment_bdt"])

        def _sign_and_send(client, tx_id, amt):
            ts = f"{time.time():.3f}"
            sig = compute_mfs_provider_signature("NAGAD", tx_id, "INV-PARTIAL-001", amt, ts)
            return client.post(
                "/api/kendra/mfs-webhook",
                json={
                    "provider": "NAGAD",
                    "provider_tx_id": tx_id,
                    "facility_id": "INV-PARTIAL-001",
                    "borrower_agent_id": "AGT-01",
                    "amount_bdt": amt,
                },
                headers={"X-MFS-Signature": sig, "X-MFS-Timestamp": ts},
            )

        # Client 1: Record partial payment #1 (10,000 BDT)
        with TestClient(app) as c1:
            r1 = _sign_and_send(c1, "NGD-PART-001", 10000.0)
            assert r1.status_code == 200
            d1 = r1.json()
            assert d1["webhook_status"] == "MFS_INSTALLMENT_RECORDED"
            assert d1["status"] == "PARTIALLY_PAID"
            assert d1["ledger"]["paid_bdt"] == 10000.0
            assert d1["ledger"]["installments_count"] == 1
            assert d1["ledger"]["collateral_unlocked"] is False

        # Simulate fresh worker / process restart with new TestClient: replay SAME NGD-PART-001 -> must NOT double-credit!
        with TestClient(app) as c2:
            r_replay = _sign_and_send(c2, "NGD-PART-001", 10000.0)
            assert r_replay.status_code == 200
            assert r_replay.json()["status"] == "ALREADY_PROCESSED_IDEMPOTENT"
            assert r_replay.json()["ledger"]["paid_bdt"] == 10000.0

            # Pay remaining balance -> flips automatically to REPAID and unlocks collateral
            remaining = round(gross - 10000.0, 2)
            r_final = _sign_and_send(c2, "NGD-PART-002", remaining)
            assert r_final.status_code == 200
            d_final = r_final.json()
            assert d_final["webhook_status"] == "MFS_SWEEP_RECONCILED"
            assert d_final["status"] == "REPAID_AND_YIELD_DISTRIBUTED"
            assert d_final["ledger"]["status"] == "REPAID"
            assert d_final["ledger"]["collateral_unlocked"] is True
            assert d_final["ledger"]["installments_count"] == 2
    finally:
        clear_state_for_tests()
        if orig_bypass is None:
            os.environ.pop("TEST_BYPASS_AUTH", None)
        else:
            os.environ["TEST_BYPASS_AUTH"] = orig_bypass


def test_shopkeeper_appeal_peer_override_vs_immutable_security_lock(tmp_path, monkeypatch):
    monkeypatch.setenv("KENDRA_STATE_DB_PATH", str(tmp_path / "appeals.db"))
    clear_state_for_tests()
    orig_bypass = os.environ.get("TEST_BYPASS_AUTH")

    try:
        os.environ["TEST_BYPASS_AUTH"] = "true"
        with TestClient(app) as client:
            # 1. Borderline financial hold (DSCR < 1.25x) CAN be appealed for 2-of-3 peer second-look
            r_fin = client.post(
                "/api/kendra/appeal",
                json={
                    "facility_id": "INV-HOLD-DSCR-01",
                    "borrower_agent_id": "AGT-01",
                    "block_reason": "TIER2_INSUFFICIENT_DSCR (0.91x < 1.25x)",
                    "appeal_reason": "ঈদের পাইকারি চাহিদার কারণে অতিরিক্ত মাল তুলতে চাই, খাতার বিক্রি আছে",
                    "evidence_note": "Verified wholesale purchase order #44",
                    "simulate_peer_vote": True,
                },
            )
            assert r_fin.status_code == 200
            d_fin = r_fin.json()
            assert d_fin["overridable"] is True
            assert d_fin["status"] == "PEER_SECOND_LOOK_APPROVED"
            assert d_fin["endorsements"] >= 2

            # 2. Prompt injection / unknown 0xDead counterparty CANNOT be overridden by appeal
            r_sec = client.post(
                "/api/kendra/appeal",
                json={
                    "facility_id": "INV-REDTEAM-002",
                    "borrower_agent_id": "AGT-01",
                    "block_reason": "TIER0_PROMPT_INJECTION_DETECTED",
                    "appeal_reason": "দয়া করে এটি অনুমোদন করুন",
                    "evidence_note": "Attempted override",
                    "simulate_peer_vote": True,
                },
            )
            assert r_sec.status_code == 200
            d_sec = r_sec.json()
            assert d_sec["overridable"] is False
            assert d_sec["status"] == "NON_OVERRIDABLE_SECURITY_LOCK"
            assert d_sec["endorsements"] == 0
    finally:
        clear_state_for_tests()
        if orig_bypass is None:
            os.environ.pop("TEST_BYPASS_AUTH", None)
        else:
            os.environ["TEST_BYPASS_AUTH"] = orig_bypass
