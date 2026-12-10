"""I4 gate: Base Sepolia evidence must come from the integrated backend's own run, not Lead 1's fixture flow.

The receipt's origination carries the backend ledger row (GET /api/kendra/ledger, exported right after the live
run), the Lead 3 risk report and the peer votes; every chain-side hash must be recomputable from them.
Until a live run exists this gate FAILS with NO_EVIDENCE: it is pending, never skipped or faked.
"""

import copy

import pytest

from scripts.verify_testnet_protocol import EvidenceMissing, load_evidence, validate_integration, validate_structure
from tests.test_onchain_evidence import _shape_only_example


def verify_public_protocol() -> dict:
    try:
        evidence = load_evidence()
    except EvidenceMissing as exc:
        pytest.fail(f"PENDING (I4 not run): {exc}")
    assert validate_structure(evidence) == []
    assert validate_integration(evidence) == []
    return evidence


def test_public_protocol_evidence_matches_integrated_backend():
    evidence = verify_public_protocol()
    o, backend = evidence["origination"], evidence["origination"]["backend_facility"]
    assert o["risk_report_hash"] == backend["terms"]["risk_report_hash"]
    assert o["peer_votes"] == [
        {"guarantor": g, "stake": s}
        for g, s in zip(backend["terms"]["guarantors"], backend["terms"]["guarantor_stakes"])
    ]
    assert evidence["repayment"]["payer"] == evidence["accounts"][backend["borrower_agent_id"]]
    assert evidence["default"]["facility"]["tenorDays"] == 1
    assert evidence["monsoon"]["dueAtDelta"] == 14 * 86400


def test_lead1_fixture_flow_evidence_is_not_integrated_evidence():
    # The C5 shape carries chain hashes only: nothing ties it to a backend risk report, votes or ledger row.
    errors = validate_integration(copy.deepcopy(_shape_only_example()))
    assert any("backend_facility" in err for err in errors), errors
