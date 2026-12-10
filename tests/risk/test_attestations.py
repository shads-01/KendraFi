"""R4: provenance is a signed boundary, and the weather fixture is a labelled test attestation."""
import json
import time
from pathlib import Path

import pytest

from api.core.attestations import (
    SignedDataAttestation,
    load_test_weather_attestation,
    sign_attestation,
    verify_attestation,
    verify_monsoon_attestation,
)
from api.core.risk_engine import build_risk_report
from api.core.risk_models import InsufficientEvidenceError

ROOT = Path(__file__).resolve().parents[2]
BORROWER = "0x1111111111111111111111111111111111111111"
SUPPLIER = "0x71C0000000000000000000000000000000000A91"
START = 1784073600  # 2026-07-15, sandbox day 1
NOW = int(time.time())
FACILITY = "FAC-1"


def _flows():
    return [
        {
            "day_index": i + 1,
            "date": "2026-07-15",
            "timestamp_sec": START + 86400 * i,
            "inflow_bdt": 8500.0,
            "outflow_bdt": 3450.0,
            "net_flow_bdt": 5050.0,
        }
        for i in range(30)
    ]


def _sales():
    return [
        {
            "tx_id": f"TX-SALE-{i}",
            "sender_hash": f"customer-{i:02d}",
            "receiver_hash": BORROWER,
            "amount_bdt": 8500.0,
            "timestamp_sec": START + 86400 * i,
            "category": "RETAIL_SALE",
            "is_circular_wash": False,
        }
        for i in range(30)
    ]


def _invoices():
    return [{"supplier_id": "MEGHNA-01", "amount_bdt": 45000.0}]


def _evidence_root():
    return build_risk_report(_flows(), _sales(), _invoices(), borrower_wallet=BORROWER).data_root_hex


def _cashflow_attestation(**overrides):
    fields = {
        "attestation_id": "ATT-CF-1",
        "subject_id": "AGT-01",
        "kind": "MFS_CASHFLOW_DATA",
        "payload_hash": _evidence_root(),
        "issuer": "TEST-MFS-SIGNER",
        "issued_at": START,
        "expires_at": NOW + 3600,
    }
    fields.update(overrides)
    return sign_attestation(**fields)


def test_valid_data_attestation_is_accepted_and_bound_to_the_data_root():
    attestation = _cashflow_attestation()
    report = build_risk_report(
        _flows(), _sales(), _invoices(), borrower_wallet=BORROWER, attestation=attestation
    )
    assert report.status == "VERIFIED"
    assert report.dscr is not None


def test_unsigned_attestation_fails_closed():
    attestation = _cashflow_attestation().model_copy(update={"signature": ""})
    with pytest.raises(InsufficientEvidenceError):
        build_risk_report(_flows(), _sales(), _invoices(), borrower_wallet=BORROWER, attestation=attestation)
    assert verify_attestation(attestation, "MFS_CASHFLOW_DATA", "AGT-01") is False


def test_tampered_payload_hash_is_rejected():
    attestation = _cashflow_attestation().model_copy(update={"payload_hash": "0x" + "cd" * 32})
    with pytest.raises(InsufficientEvidenceError):
        build_risk_report(_flows(), _sales(), _invoices(), borrower_wallet=BORROWER, attestation=attestation)


def test_attestation_must_commit_to_the_evidence_actually_used():
    other_root = build_risk_report(
        _flows()[1:], _sales()[1:], _invoices(), borrower_wallet=BORROWER
    ).data_root_hex
    attestation = _cashflow_attestation(payload_hash=other_root)  # correctly signed, wrong evidence
    assert verify_attestation(attestation, "MFS_CASHFLOW_DATA", "AGT-01") is True
    with pytest.raises(InsufficientEvidenceError):
        build_risk_report(_flows(), _sales(), _invoices(), borrower_wallet=BORROWER, attestation=attestation)


def test_expired_and_future_attestations_are_rejected():
    expired = _cashflow_attestation(issued_at=START, expires_at=NOW - 1)
    assert verify_attestation(expired, "MFS_CASHFLOW_DATA", "AGT-01") is False
    with pytest.raises(InsufficientEvidenceError):
        build_risk_report(_flows(), _sales(), _invoices(), borrower_wallet=BORROWER, attestation=expired)

    future = _cashflow_attestation(issued_at=NOW + 86400, expires_at=NOW + 90000)
    assert verify_attestation(future, "MFS_CASHFLOW_DATA", "AGT-01") is False


def test_wrong_kind_or_subject_is_rejected():
    attestation = _cashflow_attestation()
    assert verify_attestation(attestation, "TEST_WEATHER_ATTESTATION", "AGT-01") is False
    assert verify_attestation(attestation, "MFS_CASHFLOW_DATA", "AGT-02") is False
    with pytest.raises(InsufficientEvidenceError):
        build_risk_report(
            _flows(), _sales(), _invoices(), borrower_wallet=BORROWER, borrower_id="AGT-02",
            attestation=attestation,
        )


def test_unknown_issuer_cannot_sign_a_known_kind():
    forged = _cashflow_attestation(issuer="TEST-WEATHER-ORACLE")
    assert verify_attestation(forged, "MFS_CASHFLOW_DATA", "AGT-01") is False


def test_fixture_is_a_labelled_test_weather_attestation():
    weather = load_test_weather_attestation()
    assert weather.kind == "TEST_WEATHER_ATTESTATION"
    assert "TEST" in weather.issuer
    assert verify_attestation(weather, "TEST_WEATHER_ATTESTATION", FACILITY) is True


def test_monsoon_requires_valid_attestation_for_existing_facility():
    weather = load_test_weather_attestation()
    assert verify_monsoon_attestation(weather, "UNKNOWN-FACILITY") is False
    assert verify_monsoon_attestation(weather, FACILITY) is True


def test_weather_attestation_cannot_be_replayed_for_another_facility_or_kind():
    weather = load_test_weather_attestation()
    assert verify_monsoon_attestation(weather.model_copy(update={"subject_id": "FAC-2"}), FACILITY) is False
    assert verify_monsoon_attestation(weather, "FAC-1") is True


def test_attestation_surface_is_data_only_and_frozen():
    assert set(SignedDataAttestation.model_fields) == {
        "attestation_id", "subject_id", "kind", "payload_hash", "issuer", "issued_at", "expires_at", "signature",
    }
    with pytest.raises(Exception):
        load_test_weather_attestation().subject_id = "FAC-2"


def test_fixture_file_is_committed_json_not_generated():
    raw = json.loads((ROOT / "api" / "data" / "attestations" / "test_weather_attestation.json").read_text("utf-8"))
    assert raw["kind"] == "TEST_WEATHER_ATTESTATION"
    assert raw["subject_id"] == FACILITY
