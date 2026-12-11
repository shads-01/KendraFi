"""Validate Base Sepolia protocol evidence in contracts/deployment_receipt.json.

Usage:  python scripts/verify_testnet_protocol.py            (structure + live chain checks)
        python scripts/verify_testnet_protocol.py --offline  (structure only)

Exit 0 only when every check passes. A missing receipt is reported as missing, never filled in.
Live checks read BASE_SEPOLIA_RPC_URL (default https://sepolia.base.org): each transaction exists
with status 1, origination/repayment contain the EntryPoint UserOperationEvent for the recorded
userOpHash and sender, and escrow post-state matches the recorded facilities.
"""

from __future__ import annotations

import json
import os
import re
import sys
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parent.parent
EVIDENCE_PATH = ROOT / "contracts" / "deployment_receipt.json"
CHAIN_ID = 84532
ENTRYPOINT_V07 = "0x0000000071727De22E5E9d8BAf0edAc6f37da032"
AGENTS = ("AGT-01", "AGT-02", "AGT-03", "AGT-04")
STATUS_REPAID, STATUS_DEFAULTED = 2, 5
MONSOON_DELTA = 14 * 86400
HASH32 = re.compile(r"^0x[0-9a-fA-F]{64}$")
ADDRESS = re.compile(r"^0x[0-9a-fA-F]{40}$")
USEROP_EVENT_SIG = "UserOperationEvent(bytes32,address,address,uint256,bool,uint256,uint256)"


class EvidenceMissing(FileNotFoundError):
    pass


def load_evidence(path: Path = EVIDENCE_PATH) -> dict:
    if not Path(path).exists():
        raise EvidenceMissing(f"NO_EVIDENCE: {path} does not exist (no live Base Sepolia run recorded)")
    return json.loads(Path(path).read_text(encoding="utf-8"))


def _is_checksummed(addr: Any) -> bool:
    from eth_utils import to_checksum_address

    return isinstance(addr, str) and bool(ADDRESS.match(addr)) and to_checksum_address(addr) == addr


def _hash_error(label: str, value: Any) -> str | None:
    if not isinstance(value, str) or not HASH32.match(value):
        return f"{label}: not a 32-byte hex hash"
    # Real keccak outputs use (almost) every hex digit; 0x00…, 0xabab… are hand-typed placeholders.
    if len(set(value[2:].lower())) < 8:
        return f"{label}: placeholder-looking hash {value}"
    return None


def validate_structure(e: dict) -> list[str]:
    """Offline checks: shape, binding between sections, and anti-fabrication heuristics."""
    errors: list[str] = []
    for section in ("contracts", "accounts", "origination", "repayment", "default", "monsoon", "replay"):
        if not isinstance(e.get(section), dict):
            errors.append(f"{section}: missing section")
    if errors:
        return errors

    if e.get("chain_id") != CHAIN_ID:
        errors.append(f"chain_id: expected {CHAIN_ID}, got {e.get('chain_id')}")
    c = e["contracts"]
    if c.get("entryPoint") != ENTRYPOINT_V07:
        errors.append("contracts.entryPoint: not the canonical EntryPoint v0.7")
    for name in ("escrow", "bdtc"):
        if not _is_checksummed(c.get(name)):
            errors.append(f"contracts.{name}: missing or not an EIP-55 checksum address")
    accounts = e["accounts"]
    for aid in AGENTS:
        if not _is_checksummed(accounts.get(aid)):
            errors.append(f"accounts.{aid}: missing or not an EIP-55 checksum address")

    o, r, d, m, rp = (e[k] for k in ("origination", "repayment", "default", "monsoon", "replay"))
    hashes = {
        "origination.userOpHash": o.get("userOpHash"),
        "origination.tx_hash": o.get("tx_hash"),
        "origination.termsHash": o.get("termsHash"),
        "origination.invoiceId": o.get("invoiceId"),
        "repayment.userOpHash": r.get("userOpHash"),
        "repayment.tx_hash": r.get("tx_hash"),
        "default.invoiceId": d.get("invoiceId"),
        "default.origination_tx_hash": d.get("origination_tx_hash"),
        "default.tx_hash": d.get("tx_hash"),
        "monsoon.invoiceId": m.get("invoiceId"),
        "monsoon.tx_hash": m.get("tx_hash"),
        "monsoon.weatherAttestationHash": m.get("weatherAttestationHash"),
    }
    errors += [err for label, v in hashes.items() if (err := _hash_error(label, v))]

    for label, section in (("origination", o), ("repayment", r)):
        if section.get("tx_mode") != "LIVE_AA_USEROP":
            errors.append(f"{label}.tx_mode: must be LIVE_AA_USEROP")
    if o.get("sender") != accounts.get("AGT-01"):
        errors.append("origination.sender: must be the AGT-01 smart account")
    if r.get("payer") != accounts.get("AGT-01"):
        errors.append("repayment.payer: must be the AGT-01 smart account (borrower-funded)")
    if r.get("invoiceId") != o.get("invoiceId"):
        errors.append("repayment.invoiceId: must repay the originated facility")
    if d.get("invoiceId") == o.get("invoiceId"):
        errors.append("default.invoiceId: must be a separate facility")
    if (d.get("facility") or {}).get("tenorDays") != 1:
        errors.append("default.facility.tenorDays: must be the one-day facility")
    if (d.get("facility") or {}).get("status") != "DEFAULTED":
        errors.append("default.facility.status: must be DEFAULTED")
    if m.get("dueAtDelta") != MONSOON_DELTA:
        errors.append(f"monsoon.dueAtDelta: must be {MONSOON_DELTA}")
    if rp.get("termsHash") != o.get("termsHash") or rp.get("rejected") is not True:
        errors.append("replay: must re-submit the origination termsHash and be rejected")

    txs = [v for k, v in hashes.items() if k.endswith(("tx_hash", "userOpHash"))]
    if len(set(txs)) != len(txs):
        errors.append("transaction and userOp hashes must be distinct")
    return errors


def validate_integration(e: dict) -> list[str]:
    """I4: the origination must be the integrated backend's run (ledger row, Lead 3 report, Lead 2 votes)."""
    from api.agents.chain_gateway import chain_terms
    from api.core.chain_executor import hash_facility_terms
    from api.core.risk_integration import risk_report_hash
    from api.core.schemas import FacilityTerms

    o = e.get("origination") or {}
    backend = o.get("backend_facility")
    if not isinstance(backend, dict) or not isinstance(backend.get("terms"), dict):
        return ["origination.backend_facility: missing integrated backend ledger row (fixture-only evidence)"]
    errors: list[str] = []
    try:
        terms = FacilityTerms(**backend["terms"])
    except Exception as exc:  # noqa: BLE001 - any invalid terms is a finding, not a crash
        return [f"origination.backend_facility.terms: invalid FacilityTerms ({exc})"]
    if "0x" + hash_facility_terms(chain_terms(terms)).hex() != str(o.get("termsHash", "")).lower():
        errors.append("origination.termsHash: does not hash the backend ledger terms")
    report = o.get("risk_report")
    if not isinstance(report, dict) or risk_report_hash(report) != terms.risk_report_hash:
        errors.append("origination.risk_report: missing or does not hash to the terms riskReportHash")
    if o.get("risk_report_hash") != terms.risk_report_hash:
        errors.append("origination.risk_report_hash: differs from the backend terms")
    votes = [{"guarantor": g, "stake": s} for g, s in zip(terms.guarantors, terms.guarantor_stakes)]
    if o.get("peer_votes") != votes:
        errors.append("origination.peer_votes: differ from the backend guarantor allocation")
    tx = (backend.get("tx_result") or {}).get("origination") or backend.get("tx_result") or {}  # kept through later ops
    if tx.get("tx_mode") != "LIVE_AA_USEROP" or tx.get("userOpHash") != o.get("userOpHash"):
        errors.append("origination.backend_facility.tx_result: not the live UserOp recorded on-chain")
    if (e.get("accounts") or {}).get(backend.get("borrower_agent_id")) != o.get("sender"):
        errors.append("origination.sender: is not the backend borrower agent's account")
    return errors


def verify_onchain(e: dict, rpc_url: str) -> list[str]:
    from web3 import Web3

    w3 = Web3(Web3.HTTPProvider(rpc_url, request_kwargs={"timeout": 30}))
    errors: list[str] = []
    if w3.eth.chain_id != CHAIN_ID:
        return [f"rpc chain_id {w3.eth.chain_id} != {CHAIN_ID}"]
    if len(w3.eth.get_code(Web3.to_checksum_address(e["contracts"]["escrow"]))) == 0:
        errors.append("escrow: no code at address")

    topic0 = Web3.keccak(text=USEROP_EVENT_SIG).hex().removeprefix("0x")
    for label in ("origination", "repayment", "default", "monsoon"):
        tx = e[label]["tx_hash"]
        try:
            receipt = w3.eth.get_transaction_receipt(tx)
        except Exception as exc:  # noqa: BLE001 - report every missing tx, not just the first
            errors.append(f"{label}: receipt for {tx} not found ({exc})")
            continue
        if receipt["status"] != 1:
            errors.append(f"{label}: {tx} reverted")
        if label in ("origination", "repayment"):
            want_op = e[label]["userOpHash"].lower().removeprefix("0x")
            want_sender = e["accounts"]["AGT-01"].lower().removeprefix("0x").rjust(64, "0")
            match = [
                log for log in receipt["logs"]
                if log["address"].lower() == ENTRYPOINT_V07.lower()
                and log["topics"][0].hex().removeprefix("0x") == topic0
                and log["topics"][1].hex().removeprefix("0x") == want_op
                and log["topics"][2].hex().removeprefix("0x") == want_sender
            ]
            # data = nonce, success, actualGasCost, actualGasUsed (32 bytes each)
            if not match or int.from_bytes(bytes(match[0]["data"])[32:64], "big") != 1:
                errors.append(f"{label}: no successful UserOperationEvent for {e[label]['userOpHash']} from AGT-01")

    abi = [
        {"name": "getFacility", "type": "function", "stateMutability": "view",
         "inputs": [{"name": "id", "type": "bytes32"}],
         "outputs": [{"type": t} for t in ("bytes32", "address", "address", "uint256", "uint256", "uint256", "uint256", "uint8")]},
        {"name": "facilityTermsHash", "type": "function", "stateMutability": "view",
         "inputs": [{"name": "id", "type": "bytes32"}], "outputs": [{"type": "bytes32"}]},
        {"name": "weatherAttestationHash", "type": "function", "stateMutability": "view",
         "inputs": [{"name": "id", "type": "bytes32"}], "outputs": [{"type": "bytes32"}]},
    ]
    escrow = w3.eth.contract(address=Web3.to_checksum_address(e["contracts"]["escrow"]), abi=abi)
    orig_id, default_id = e["origination"]["invoiceId"], e["default"]["invoiceId"]
    if escrow.functions.getFacility(orig_id).call()[7] != STATUS_REPAID:
        errors.append("origination facility is not REPAID on-chain")
    if "0x" + escrow.functions.facilityTermsHash(orig_id).call().hex().removeprefix("0x") != e["origination"]["termsHash"].lower():
        errors.append("origination termsHash does not match on-chain facilityTermsHash")
    fac = escrow.functions.getFacility(default_id).call()
    if fac[7] != STATUS_DEFAULTED or fac[6] != 1:
        errors.append("default facility is not a one-day DEFAULTED facility on-chain")
    wx = escrow.functions.weatherAttestationHash(e["monsoon"]["invoiceId"]).call().hex().removeprefix("0x")
    if "0x" + wx != e["monsoon"]["weatherAttestationHash"].lower():
        errors.append("monsoon weatherAttestationHash does not match on-chain")
    return errors


def main(argv: list[str]) -> int:
    try:
        evidence = load_evidence()
    except EvidenceMissing as exc:
        print(f"FAIL {exc}")
        return 1
    errors = validate_structure(evidence) + validate_integration(evidence)
    if not errors and "--offline" not in argv:
        errors = verify_onchain(evidence, os.getenv("BASE_SEPOLIA_RPC_URL") or "https://sepolia.base.org")
    for err in errors:
        print(f"FAIL {err}")
    print("PASS: evidence verified" if not errors else f"{len(errors)} check(s) failed")
    return 1 if errors else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
