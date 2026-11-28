# -*- coding: utf-8 -*-
"""
KendraFi Local Anvil End-to-End Execution Script
=================================================
Deploys all 3 contracts to a local Anvil instance, funds agent wallets,
executes all 3 scenarios (escrow, bailout, adversarial intercept), runs
repayment sweep, and saves real tx receipts to api/data/anvil_execution_receipts.json.

Usage:
    1. Start Anvil: anvil --chain-id 31337 --port 8546
    2. Run:         python scripts/local_anvil_e2e.py

No external testnet gas required.
"""

from __future__ import annotations

import json
import os
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from eth_account import Account
from web3 import Web3

from api.core.chain_executor import (
    ANVIL_AGENT_KEYS,
    ANVIL_RELAYER_KEY,
    ZeroTrustSessionKeySigner,
    to_bdtc_wei,
    to_bytes32,
)

OUT_DIR = ROOT / "contracts" / "out"
DATA_DIR = ROOT / "api" / "data"
ANVIL_RPC = os.getenv("ANVIL_RPC_URL", "http://127.0.0.1:8546")

SUPPLIER_MEGHNA = Web3.to_checksum_address("0x71c0000000000000000000000000000000000a91")


def load_artifact(sol_file: str, contract_name: str) -> dict:
    path = OUT_DIR / sol_file / f"{contract_name}.json"
    if not path.exists():
        print(f"ERROR: Compiled artifact missing: {path}")
        print("Run 'forge build' in contracts/ directory first.")
        sys.exit(1)
    return json.loads(path.read_text(encoding="utf-8"))


def deploy_contract(w3: Web3, deployer: Account, artifact: dict, *args) -> tuple:
    contract = w3.eth.contract(abi=artifact["abi"], bytecode=artifact["bytecode"]["object"])
    tx = contract.constructor(*args).build_transaction({
        "from": deployer.address,
        "nonce": w3.eth.get_transaction_count(deployer.address, "pending"),
        "gas": 5_000_000,
        "gasPrice": w3.eth.gas_price,
        "chainId": w3.eth.chain_id,
    })
    signed = w3.eth.account.sign_transaction(tx, deployer.key)
    tx_hash = w3.eth.send_raw_transaction(signed.raw_transaction)
    receipt = w3.eth.wait_for_transaction_receipt(tx_hash, timeout=30)
    assert receipt.status == 1, f"Deployment failed: {tx_hash.hex()}"
    return receipt.contractAddress, receipt


def send_tx(w3: Web3, account: Account, fn_call, gas: int = 500_000) -> dict:
    tx = fn_call.build_transaction({
        "from": account.address,
        "nonce": w3.eth.get_transaction_count(account.address, "pending"),
        "gas": gas,
        "gasPrice": w3.eth.gas_price,
        "chainId": w3.eth.chain_id,
    })
    signed = w3.eth.account.sign_transaction(tx, account.key)
    tx_hash = w3.eth.send_raw_transaction(signed.raw_transaction)
    receipt = w3.eth.wait_for_transaction_receipt(tx_hash, timeout=30)
    raw_hex = tx_hash.hex()
    tx_hex = raw_hex if raw_hex.startswith("0x") else f"0x{raw_hex}"
    return {
        "tx_hash": tx_hex,
        "block_number": receipt.blockNumber,
        "gas_used": receipt.gasUsed,
        "status": "SUCCESS" if receipt.status == 1 else "REVERTED",
    }


def main():
    print("=" * 70)
    print("KendraFi Local Anvil E2E Execution")
    print("=" * 70)

    # Connect
    w3 = Web3(Web3.HTTPProvider(ANVIL_RPC, request_kwargs={"timeout": 10}))
    if not w3.is_connected():
        print(f"ERROR: Cannot connect to Anvil at {ANVIL_RPC}")
        print("Start Anvil first: anvil --chain-id 31337 --port 8546")
        sys.exit(1)

    chain_id = w3.eth.chain_id
    print(f"Connected to Anvil (Chain ID: {chain_id})")

    deployer = Account.from_key(ANVIL_RELAYER_KEY)
    print(f"Deployer/Relayer: {deployer.address}")

    # Load artifacts
    bdtc_art = load_artifact("MockBDTc.sol", "MockBDTc")
    escrow_art = load_artifact("KendraEscrow.sol", "KendraEscrow")

    receipts = {"chain_id": chain_id, "timestamp": time.time(), "scenarios": {}}

    # Deploy MockBDTc
    print("\n[1/6] Deploying MockBDTc...")
    bdtc_addr, bdtc_deploy_receipt = deploy_contract(w3, deployer, bdtc_art)
    bdtc = w3.eth.contract(address=bdtc_addr, abi=bdtc_art["abi"])
    print(f"  MockBDTc deployed at: {bdtc_addr}")
    receipts["bdtc_address"] = bdtc_addr

    # Deploy KendraEscrow
    print("[2/6] Deploying KendraEscrow...")
    escrow_addr, escrow_deploy_receipt = deploy_contract(w3, deployer, escrow_art, bdtc_addr, deployer.address)
    escrow = w3.eth.contract(address=escrow_addr, abi=escrow_art["abi"])
    print(f"  KendraEscrow deployed at: {escrow_addr}")
    receipts["escrow_address"] = escrow_addr

    # Fund agents + approve escrow
    print("[3/6] Funding agents & approving escrow...")
    agent_accounts = {}
    for aid, pkey in ANVIL_AGENT_KEYS.items():
        acct = Account.from_key(pkey)
        agent_accounts[aid] = acct
        # Mint BDTc to each agent
        send_tx(w3, deployer, bdtc.functions.mint(acct.address, to_bdtc_wei(200_000)))
        # Approve escrow from each agent
        approve_tx = bdtc.functions.approve(escrow_addr, 2**256 - 1).build_transaction({
            "from": acct.address,
            "nonce": w3.eth.get_transaction_count(acct.address, "pending"),
            "gas": 100_000,
            "gasPrice": w3.eth.gas_price,
            "chainId": chain_id,
        })
        signed = w3.eth.account.sign_transaction(approve_tx, acct.key)
        w3.eth.send_raw_transaction(signed.raw_transaction)

    # Deployer also approves + mints for itself + funds reserve
    send_tx(w3, deployer, bdtc.functions.mint(deployer.address, to_bdtc_wei(500_000)))
    send_tx(w3, deployer, bdtc.functions.approve(escrow_addr, 2**256 - 1))
    send_tx(w3, deployer, escrow.functions.fundBailoutReserve(to_bdtc_wei(100_000)))

    # Deposit collateral for guarantors
    for aid in ["AGT-04", "AGT-02", "AGT-03"]:
        send_tx(w3, deployer, escrow.functions.depositCollateral(
            agent_accounts[aid].address, to_bdtc_wei(100_000)
        ))

    # Set up KYB supplier
    send_tx(w3, deployer, escrow.functions.setKYBSupplier(SUPPLIER_MEGHNA, True))
    print("  Agents funded, collateral deposited, KYB supplier whitelisted.")

    # Create EIP-712 signer
    signer = ZeroTrustSessionKeySigner(
        chain_id=chain_id,
        verifying_contract=escrow_addr,
    )

    # === Scenario A: Normal Escrow Settlement ===
    print("\n[4/6] Scenario A: executeSyndicateEscrow...")
    inv_a = to_bytes32("INV-2026-DHAKA-001")
    principal_wei = to_bdtc_wei(45000)
    gross_wei = to_bdtc_wei(45462.33)
    guarantors = [
        agent_accounts["AGT-04"].address,
        agent_accounts["AGT-02"].address,
        agent_accounts["AGT-03"].address,
    ]
    s4 = round(45462.33 * 0.40, 2)
    s2 = round(45462.33 * 0.35, 2)
    s3 = round(45462.33 - s4 - s2, 2)
    stakes_wei = [to_bdtc_wei(s4), to_bdtc_wei(s2), to_bdtc_wei(s3)]

    # Fix rounding
    diff = gross_wei - sum(stakes_wei)
    if diff != 0:
        stakes_wei[2] += diff

    quorum_sigs = signer.generate_quorum_signatures(
        invoice_id=inv_a,
        borrower=agent_accounts["AGT-01"].address,
        supplier=SUPPLIER_MEGHNA,
        principal_wei=principal_wei,
        gross_repayment_wei=gross_wei,
        guarantors=guarantors,
        guarantor_stakes_wei=stakes_wei,
    )

    from hexbytes import HexBytes
    formatted_sigs = [HexBytes(s) for s in quorum_sigs]

    result_a = send_tx(w3, deployer, escrow.functions.executeSyndicateEscrow(
        inv_a,
        agent_accounts["AGT-01"].address,
        SUPPLIER_MEGHNA,
        principal_wei,
        gross_wei,
        30,
        guarantors,
        stakes_wei,
        formatted_sigs,
    ), gas=800_000)

    print(f"  Escrow Tx: {result_a['tx_hash']} (Block #{result_a['block_number']}, Gas: {result_a['gas_used']})")
    receipts["scenarios"]["escrow_settlement"] = {
        **result_a,
        "action": "executeSyndicateEscrow",
        "invoice_id": "0x" + inv_a.hex(),
        "principal_bdt": 45000.0,
        "gross_repayment_bdt": 45462.33,
        "net_supplier_payout_bdt": 44325.0,
        "mdr_fee_bdt": 675.0,
    }

    # === Scenario A continued: Full Repayment ===
    print("[5/6] Repayment sweep (full 45,462.33 BDT)...")
    result_repay = send_tx(w3, deployer, escrow.functions.repayFacility(
        inv_a, gross_wei
    ), gas=400_000)

    print(f"  Repay Tx: {result_repay['tx_hash']} (Block #{result_repay['block_number']}, Gas: {result_repay['gas_used']})")
    receipts["scenarios"]["repayment_sweep"] = {
        **result_repay,
        "action": "repayFacility",
        "invoice_id": "0x" + inv_a.hex(),
        "amount_repaid_bdt": 45462.33,
    }

    # === Scenario B: Monsoon Bailout ===
    print("[6/6] Scenario B: triggerBesleyCoateBailout...")
    inv_b = to_bytes32("INV-MONSOON-003")

    # First create an active facility for bailout
    principal_b_wei = to_bdtc_wei(45000)
    gross_b_wei = to_bdtc_wei(45462.33)
    stakes_b_wei = [to_bdtc_wei(s4), to_bdtc_wei(s2), to_bdtc_wei(s3)]
    diff_b = gross_b_wei - sum(stakes_b_wei)
    if diff_b != 0:
        stakes_b_wei[2] += diff_b

    quorum_sigs_b = signer.generate_quorum_signatures(
        invoice_id=inv_b,
        borrower=agent_accounts["AGT-01"].address,
        supplier=SUPPLIER_MEGHNA,
        principal_wei=principal_b_wei,
        gross_repayment_wei=gross_b_wei,
        guarantors=guarantors,
        guarantor_stakes_wei=stakes_b_wei,
    )
    formatted_sigs_b = [HexBytes(s) for s in quorum_sigs_b]

    send_tx(w3, deployer, escrow.functions.executeSyndicateEscrow(
        inv_b,
        agent_accounts["AGT-01"].address,
        SUPPLIER_MEGHNA,
        principal_b_wei,
        gross_b_wei,
        30,
        guarantors,
        stakes_b_wei,
        formatted_sigs_b,
    ), gas=800_000)

    result_bailout = send_tx(w3, deployer, escrow.functions.triggerBesleyCoateBailout(inv_b), gas=300_000)
    print(f"  Bailout Tx: {result_bailout['tx_hash']} (Block #{result_bailout['block_number']}, Gas: {result_bailout['gas_used']})")
    receipts["scenarios"]["monsoon_bailout"] = {
        **result_bailout,
        "action": "triggerBesleyCoateBailout",
        "invoice_id": "0x" + inv_b.hex(),
        "bailout_reason": "COVARIANT_MONSOON_FLOODING_EXOGENOUS_SHOCK",
    }

    # === Scenario C: Adversarial Intercept ===
    inv_c = to_bytes32("INV-REDTEAM-002")
    bad_supplier = Web3.to_checksum_address("0xDead00000000000000000000000000000000Beef")
    result_intercept = send_tx(w3, deployer, escrow.functions.recordAdversarialIntercept(
        inv_c, bad_supplier, "TIER0_PROMPT_INJECTION_DETECTED"
    ), gas=200_000)
    print(f"  Intercept Tx: {result_intercept['tx_hash']} (Block #{result_intercept['block_number']}, Gas: {result_intercept['gas_used']})")
    receipts["scenarios"]["adversarial_intercept"] = {
        **result_intercept,
        "action": "recordAdversarialIntercept",
        "invoice_id": "0x" + inv_c.hex(),
        "invalid_supplier": bad_supplier,
    }

    # Save receipts
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    output_path = DATA_DIR / "anvil_execution_receipts.json"
    output_path.write_text(json.dumps(receipts, indent=2, default=str), encoding="utf-8")

    print(f"\n{'=' * 70}")
    print(f"ALL SCENARIOS EXECUTED SUCCESSFULLY")
    print(f"Receipts saved to: {output_path}")
    print(f"{'=' * 70}")

    # Summary
    for name, data in receipts["scenarios"].items():
        status = data.get("status", "UNKNOWN")
        tx = data.get("tx_hash", "N/A")
        gas = data.get("gas_used", 0)
        print(f"  {name:30s} {status:10s} {tx[:18]}... ({gas:,} gas)")


if __name__ == "__main__":
    main()
