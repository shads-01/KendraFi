"""Gate for Base Sepolia protocol evidence (Lead 1, Task C5).

The validator itself is tested on every run. The real-evidence test needs
contracts/deployment_receipt.json produced by a live run; until that exists it is reported as
PENDING (skipped) rather than faked. Set REQUIRE_TESTNET_EVIDENCE=1 to turn the absence into a
hard failure (release gate).
"""

import copy
import os

import pytest

from scripts.verify_testnet_protocol import (
    EVIDENCE_PATH,
    EvidenceMissing,
    load_evidence,
    validate_structure,
)

ACCOUNTS = {
    "AGT-01": "0x14dC79964da2C08b23698B3D3cc7Ca32193d9955",
    "AGT-02": "0x23618e81E3f5cdF7f54C3d65f7FBc0aBf5B21E8f",
    "AGT-03": "0xa0Ee7A142d267C1f36714E4a8F75612F20a79720",
    "AGT-04": "0xBcd4042DE499D14e55001CcbB24a551F3b954096",
}


def _h(seed: str) -> str:
    """Distinct, non-degenerate 32-byte hex for shape tests (not chain data)."""
    import hashlib

    return "0x" + hashlib.sha256(seed.encode()).hexdigest()


def _shape_only_example() -> dict:
    terms = _h("terms")
    return {
        "chain_id": 84532,
        "contracts": {
            "escrow": "0x5FbDB2315678afecb367f032d93F642f64180aa3",
            "bdtc": "0xe7f1725E7734CE288F8367e1Bb143E90bb3F0512",
            "entryPoint": "0x0000000071727De22E5E9d8BAf0edAc6f37da032",
        },
        "accounts": dict(ACCOUNTS),
        "origination": {"tx_mode": "LIVE_AA_USEROP", "userOpHash": _h("o-op"), "tx_hash": _h("o-tx"),
                        "invoiceId": _h("inv-1"), "termsHash": terms, "sender": ACCOUNTS["AGT-01"]},
        "repayment": {"tx_mode": "LIVE_AA_USEROP", "userOpHash": _h("r-op"), "tx_hash": _h("r-tx"),
                      "invoiceId": _h("inv-1"), "payer": ACCOUNTS["AGT-01"]},
        "default": {"invoiceId": _h("inv-2"), "origination_tx_hash": _h("d-otx"), "tx_hash": _h("d-tx"),
                    "facility": {"tenorDays": 1, "status": "DEFAULTED"}},
        "monsoon": {"invoiceId": _h("inv-3"), "tx_hash": _h("m-tx"), "dueAtDelta": 14 * 86400,
                    "weatherAttestationHash": _h("wx")},
        "replay": {"termsHash": terms, "rejected": True, "error": "FACILITY_ALREADY_EXISTS"},
    }


# ---------------------------------------------------------------- validator self-tests


def test_shape_only_example_passes_structure():
    assert validate_structure(_shape_only_example()) == []


@pytest.mark.parametrize(
    "mutate, expected",
    [
        (lambda e: e.update(chain_id=31337), "chain_id"),
        (lambda e: e["origination"].update(userOpHash="0x" + "00" * 32), "placeholder"),
        (lambda e: e["origination"].update(tx_hash="0x" + "ab" * 32), "placeholder"),
        (lambda e: e["origination"].update(tx_mode="OFFLINE_SIMULATION"), "LIVE_AA_USEROP"),
        (lambda e: e["repayment"].update(payer=ACCOUNTS["AGT-02"]), "payer"),
        (lambda e: e["default"]["facility"].update(tenorDays=30), "tenorDays"),
        (lambda e: e["monsoon"].update(dueAtDelta=86400), "dueAtDelta"),
        (lambda e: e["replay"].update(termsHash=_h("other")), "replay"),
        (lambda e: e["replay"].update(rejected=False), "replay"),
        (lambda e: e["repayment"].update(tx_hash=e["origination"]["tx_hash"]), "distinct"),
        (lambda e: e["accounts"].update({"AGT-01": ACCOUNTS["AGT-01"].lower()}), "checksum"),
        (lambda e: e["contracts"].update(entryPoint="0x5FF137D4b0FDCD49DcA30c7CF57E578a026d2789"), "entryPoint"),
        (lambda e: e.pop("monsoon"), "monsoon"),
    ],
)
def test_validator_rejects_fabricated_or_unbound_evidence(mutate, expected):
    evidence = copy.deepcopy(_shape_only_example())
    mutate(evidence)
    errors = validate_structure(evidence)
    assert any(expected in err for err in errors), errors


def test_missing_receipt_is_reported_not_invented(tmp_path):
    with pytest.raises(EvidenceMissing):
        load_evidence(tmp_path / "deployment_receipt.json")


# ---------------------------------------------------------------- the real gate


def test_evidence_is_real_and_bound_to_exact_facilities():
    if not EVIDENCE_PATH.exists() and os.getenv("REQUIRE_TESTNET_EVIDENCE") != "1":
        pytest.skip("PENDING: no Base Sepolia evidence yet (C5 blocked: no bundler or funded keys)")
    evidence = load_evidence()
    assert validate_structure(evidence) == []
    assert evidence["chain_id"] == 84532
    assert evidence["origination"]["userOpHash"].startswith("0x")
    assert evidence["repayment"]["payer"] == evidence["accounts"]["AGT-01"]
    assert evidence["default"]["facility"]["tenorDays"] == 1
    assert evidence["monsoon"]["dueAtDelta"] == 14 * 86400
    assert evidence["replay"]["termsHash"] == evidence["origination"]["termsHash"]
