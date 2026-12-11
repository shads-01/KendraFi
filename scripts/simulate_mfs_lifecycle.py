# -*- coding: utf-8 -*-
"""
KendraFi MFS Webhook Lifecycle Simulator
=========================================
Demonstrates the two-ledger MFS repayment lifecycle with the explicitly SIMULATED MFS provider
(HMAC-SHA256 receipts), ACID SQLite persistence, replay protection, and chain repayment through the
ChainGateway (OfflineSimulationGateway here: no transaction is broadcast, no hash is claimed).

Usage:
    python scripts/simulate_mfs_lifecycle.py

This script:
1. Registers a facility in the ACID ledger
2. Sends 30 daily HMAC-signed webhook installments (1,515.41 BDT each)
3. Verifies deduplication (replay same tx_id — rejected)
4. Verifies status transitions: ACTIVE (partials) → OFFCHAIN_PAID (MFS ledger) → REPAID (chain ledger)
5. Verifies expired timestamp rejection
6. Verifies wrong HMAC rejection
7. Outputs a summary JSON showing the complete audit trail
"""

from __future__ import annotations

import json
import os
import sys
import time
from pathlib import Path

for _stream in (sys.stdout, sys.stderr):
    if hasattr(_stream, "reconfigure"):
        try:
            _stream.reconfigure(encoding="utf-8", errors="replace")
        except Exception:
            pass

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

# Use test database to avoid polluting production data
os.environ["KENDRA_STATE_DB_PATH"] = str(ROOT / "api" / "data" / "mfs_lifecycle_demo.db")

from api.agents.chain_gateway import OfflineSimulationGateway
from api.core.mfs_provider import SimulatedMFSProvider
from api.core.mfs_security import compute_mfs_provider_signature
from api.core.persistence import (
    clear_state_for_tests,
    get_facility_ledger,
    list_facility_ledgers,
    process_mfs_payment_atomic,
    register_facility,
)

PROVIDER_IMPL = SimulatedMFSProvider()
verify_mfs_provider_signature = PROVIDER_IMPL.verify_receipt

FACILITY_ID = "INV-2026-DHAKA-001"
BORROWER = "AGT-01"
PRINCIPAL = 45000.00
GROSS_REPAYMENT = 45462.33
DAILY_INSTALLMENT = round(GROSS_REPAYMENT / 30, 2)  # 1515.41
PROVIDER = "BKASH"


def main():
    print("=" * 70)
    print("KendraFi MFS Webhook Lifecycle Simulator")
    print("=" * 70)

    # Clean slate
    clear_state_for_tests()

    results = {
        "facility_id": FACILITY_ID,
        "principal_bdt": PRINCIPAL,
        "gross_repayment_bdt": GROSS_REPAYMENT,
        "daily_installment_bdt": DAILY_INSTALLMENT,
        "simulated_mfs_provider": PROVIDER_IMPL.simulated,
        "installments": [],
        "security_tests": [],
    }

    # Step 1: Register facility
    print("\n[1/6] Registering facility in ACID ledger...")
    ledger = register_facility(FACILITY_ID, BORROWER, PRINCIPAL, GROSS_REPAYMENT)
    print(f"  Status: {ledger['status']}, Paid: {ledger['paid_bdt']}, Remaining: {ledger['remaining_bdt']}")
    assert ledger["status"] == "ACTIVE"

    # Step 2: Send 30 daily installments
    print("\n[2/6] Sending 30 daily HMAC-signed MFS installments...")
    for day in range(1, 31):
        amount = round(GROSS_REPAYMENT - DAILY_INSTALLMENT * 29, 2) if day == 30 else DAILY_INSTALLMENT
        ts = str(time.time())
        tx_id = f"BKASH-TX-DAY{day:02d}-{int(time.time())}"
        signature = compute_mfs_provider_signature(
            provider=PROVIDER,
            provider_tx_id=tx_id,
            facility_id=FACILITY_ID,
            amount_bdt=amount,
            timestamp=ts,
        )

        # Verify signature first
        valid, reason = verify_mfs_provider_signature(
            provider=PROVIDER,
            provider_tx_id=tx_id,
            facility_id=FACILITY_ID,
            amount_bdt=amount,
            signature=signature,
            timestamp=ts,
        )
        assert valid, f"Day {day}: Signature verification failed: {reason}"

        # Process payment
        is_new, updated_ledger = process_mfs_payment_atomic(
            provider=PROVIDER,
            provider_tx_id=tx_id,
            facility_id=FACILITY_ID,
            borrower_agent_id=BORROWER,
            amount_bdt=amount,
            signature_digest=signature,
        )
        assert is_new, f"Day {day}: Expected new payment but got duplicate"

        results["installments"].append({
            "day": day,
            "tx_id": tx_id,
            "amount_bdt": amount,
            "status": updated_ledger["status"],
            "paid_bdt": updated_ledger["paid_bdt"],
            "remaining_bdt": updated_ledger["remaining_bdt"],
            "progress_pct": updated_ledger["repayment_progress_pct"],
        })

        if day == 1 or day == 15 or day == 30:
            print(f"  Day {day:2d}: {updated_ledger['status']:15s} Paid ৳{updated_ledger['paid_bdt']:>10,.2f} ({updated_ledger['repayment_progress_pct']:.1f}%)")

    total = round(sum(i["amount_bdt"] for i in results["installments"]), 2)
    assert total == GROSS_REPAYMENT, f"29 x {DAILY_INSTALLMENT} + final must equal {GROSS_REPAYMENT}, got {total}"
    final_ledger = get_facility_ledger(FACILITY_ID)
    assert final_ledger is not None
    assert all(i["status"] == "ACTIVE" for i in results["installments"][:-1])
    assert final_ledger["status"] == "OFFCHAIN_PAID", f"Expected OFFCHAIN_PAID, got {final_ledger['status']}"
    assert final_ledger["collateral_unlocked"] is False
    print(f"  MFS ledger: {final_ledger['status']} (collateral still locked; chain repayment not yet confirmed)")

    # Chain ledger: repayment through the gateway; REPAID only on its (here: simulated) evidence.
    from api.core.syndicate_fsm import SyndicateFSMRunner

    chain_ledger = SyndicateFSMRunner(chain_gateway=OfflineSimulationGateway()).settle_repayment(FACILITY_ID)
    assert chain_ledger["status"] == "REPAID" and chain_ledger["settlement_mode"] == "OFFLINE_SIMULATION"
    results["offchain_status"] = final_ledger["status"]
    results["chain_status"] = chain_ledger["status"]
    results["chain_tx_result"] = chain_ledger["tx_result"]
    print(f"  Chain ledger: {chain_ledger['status']} via {chain_ledger['tx_result']['tx_mode']} "
          f"({chain_ledger['tx_result']['simulation_id']}) — offline simulation, not testnet evidence")

    # Step 3: Deduplication test — replay same tx_id
    print("\n[3/6] Testing deduplication (replay attack)...")
    replay_tx_id = results["installments"][0]["tx_id"]
    ts = str(time.time())
    sig = compute_mfs_provider_signature(PROVIDER, replay_tx_id, FACILITY_ID, DAILY_INSTALLMENT, ts)
    is_new, _ = process_mfs_payment_atomic(PROVIDER, replay_tx_id, FACILITY_ID, BORROWER, DAILY_INSTALLMENT, sig)
    assert not is_new, "ERROR: Replay attack should have been rejected!"
    print(f"  PASS: Duplicate tx_id '{replay_tx_id}' correctly rejected (is_new=False)")
    results["security_tests"].append({"test": "duplicate_replay", "result": "REJECTED", "status": "PASS"})

    # Step 4: Expired timestamp test
    print("\n[4/6] Testing expired timestamp rejection...")
    expired_ts = str(time.time() - 600)  # 10 minutes ago (> 300s limit)
    fresh_tx_id = "BKASH-TX-EXPIRED-TEST"
    sig = compute_mfs_provider_signature(PROVIDER, fresh_tx_id, FACILITY_ID, DAILY_INSTALLMENT, expired_ts)
    valid, reason = verify_mfs_provider_signature(PROVIDER, fresh_tx_id, FACILITY_ID, DAILY_INSTALLMENT, sig, expired_ts)
    assert not valid, "ERROR: Expired timestamp should have been rejected!"
    assert reason == "MFS_PROVIDER_TIMESTAMP_EXPIRED"
    print(f"  PASS: Expired timestamp correctly rejected ({reason})")
    results["security_tests"].append({"test": "expired_timestamp", "result": reason, "status": "PASS"})

    # Step 5: Wrong HMAC test
    print("\n[5/6] Testing wrong HMAC signature rejection...")
    ts = str(time.time())
    wrong_sig = "deadbeef" * 8  # 64-char fake signature
    valid, reason = verify_mfs_provider_signature(PROVIDER, "BKASH-TX-WRONG-SIG", FACILITY_ID, DAILY_INSTALLMENT, wrong_sig, ts)
    assert not valid, "ERROR: Wrong HMAC should have been rejected!"
    assert reason == "MFS_PROVIDER_SIGNATURE_MISMATCH"
    print(f"  PASS: Wrong HMAC correctly rejected ({reason})")
    results["security_tests"].append({"test": "wrong_hmac", "result": reason, "status": "PASS"})

    # Step 6: Wrong amount test
    print("\n[6/6] Testing tampered amount rejection...")
    ts = str(time.time())
    correct_sig = compute_mfs_provider_signature(PROVIDER, "BKASH-TX-TAMPERED", FACILITY_ID, DAILY_INSTALLMENT, ts)
    # Verify with different amount
    valid, reason = verify_mfs_provider_signature(PROVIDER, "BKASH-TX-TAMPERED", FACILITY_ID, 999999.99, correct_sig, ts)
    assert not valid, "ERROR: Tampered amount should have been rejected!"
    assert reason == "MFS_PROVIDER_SIGNATURE_MISMATCH"
    print(f"  PASS: Tampered amount correctly rejected ({reason})")
    results["security_tests"].append({"test": "tampered_amount", "result": reason, "status": "PASS"})

    # Save results
    output_path = ROOT / "api" / "data" / "mfs_lifecycle_results.json"
    output_path.parent.mkdir(parents=True, exist_ok=True)
    output_path.write_text(json.dumps(results, indent=2), encoding="utf-8")

    print(f"\n{'=' * 70}")
    print(f"ALL 6 MFS LIFECYCLE TESTS PASSED")
    print(f"Results saved to: {output_path}")
    print(f"Status transitions: ACTIVE → OFFCHAIN_PAID → REPAID (offline-simulated chain) ✓")
    print(f"Security: Replay ✗ | Expired ✗ | Wrong HMAC ✗ | Tampered Amount ✗")
    print(f"{'=' * 70}")


if __name__ == "__main__":
    main()
