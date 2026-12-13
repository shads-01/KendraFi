"""
api/core/attestations.py
Lead 3 signed-data boundary (R4).

Provenance is explicit: a risk report or a monsoon event is only usable when a signed,
unexpired attestation binds the exact subject and payload hash it claims to cover. The
signatures here are issuer-scoped HMACs for local/test use only — production MFS and weather
signers are external integrations, not simulated truth.
"""

from __future__ import annotations

import hashlib
import hmac
import json
import time
from pathlib import Path
from typing import Any, Optional

from pydantic import BaseModel, ConfigDict, Field

ATTESTATION_FIELDS = (
    "attestation_id",
    "subject_id",
    "kind",
    "payload_hash",
    "issuer",
    "issued_at",
    "expires_at",
)

# Test-only issuers. Each kind has exactly one authorized issuer, so a weather key can never
# sign cash-flow provenance (or vice versa).
TEST_ISSUER_KEYS: dict[str, bytes] = {
    "TEST-MFS-SIGNER": b"kendrafi/test-only/mfs-cashflow-signer/v1",
    "TEST-WEATHER-ORACLE": b"kendrafi/test-only/weather-oracle/v1",
}
KIND_ISSUER: dict[str, str] = {
    "MFS_CASHFLOW_DATA": "TEST-MFS-SIGNER",
    "TEST_WEATHER_ATTESTATION": "TEST-WEATHER-ORACLE",
}
CLOCK_SKEW_SEC = 300

WEATHER_FIXTURE = Path(__file__).resolve().parents[1] / "data" / "attestations" / "test_weather_attestation.json"


class SignedDataAttestation(BaseModel):
    """What was signed, by whom, about what, and until when. No instructions, only provenance."""

    model_config = ConfigDict(frozen=True)

    attestation_id: str = Field(..., min_length=1)
    subject_id: str = Field(..., min_length=1, description="Borrower agent id or facility id")
    kind: str = Field(..., min_length=1, description="e.g. MFS_CASHFLOW_DATA, TEST_WEATHER_ATTESTATION")
    payload_hash: str = Field(..., pattern=r"^0x[0-9a-fA-F]{64}$", description="Evidence commitment")
    issuer: str = Field(..., min_length=1)
    issued_at: int = Field(..., ge=0, description="Epoch seconds")
    expires_at: int = Field(..., ge=0, description="Epoch seconds; must be after issued_at")
    signature: str = Field(..., description="Issuer HMAC over the fields above; empty means unsigned")


def _message(attestation: SignedDataAttestation) -> bytes:
    payload = {name: getattr(attestation, name) for name in ATTESTATION_FIELDS}
    canonical = json.dumps(payload, sort_keys=True, separators=(",", ":"), ensure_ascii=False)
    return canonical.encode("utf-8")


def _signature(attestation: SignedDataAttestation) -> str:
    key = TEST_ISSUER_KEYS.get(attestation.issuer)
    if key is None:
        return ""
    return hmac.new(key, _message(attestation), hashlib.sha256).hexdigest()


def sign_attestation(**fields: Any) -> SignedDataAttestation:
    """Signs an attestation with the test issuer key for its kind's issuer."""
    unsigned = SignedDataAttestation(signature="", **fields)
    return unsigned.model_copy(update={"signature": _signature(unsigned)})


def verify_attestation(
    attestation: SignedDataAttestation,
    expected_kind: str,
    subject_id: str,
) -> bool:
    """
    True only for a correctly signed, unexpired attestation of the expected kind and subject.

    The subject and payload hash are what prevent replay: an attestation for another facility,
    borrower, or data root fails here instead of being reused.
    """
    try:
        if attestation.kind != expected_kind or attestation.subject_id != subject_id:
            return False
        if attestation.issuer != KIND_ISSUER.get(expected_kind):
            return False
        if attestation.expires_at <= attestation.issued_at:
            return False
        now = int(time.time())
        if attestation.issued_at > now + CLOCK_SKEW_SEC or attestation.expires_at <= now:
            return False
        expected = _signature(attestation)
        return bool(expected) and hmac.compare_digest(expected, attestation.signature)
    except Exception:
        return False


def verify_monsoon_attestation(attestation: SignedDataAttestation, facility_id: str) -> bool:
    """
    A monsoon shock may only extend an *existing* facility: the attestation must name that
    facility. The fixture is a labelled test attestation, never a live oracle reading.

    Production refuses it: the test issuer key is public in this repository, so anyone could forge one.
    There is no production weather oracle yet, so production has no monsoon extension.
    """
    from api.core.zerotrust_guard import is_production_runtime

    if is_production_runtime():
        return False
    return verify_attestation(attestation, "TEST_WEATHER_ATTESTATION", facility_id)


SANDBOX_WEATHER_TTL_SEC = 15 * 60


def issue_sandbox_weather_attestation(facility_id: str) -> Optional[SignedDataAttestation]:
    """
    Sandbox-only weather attestation naming one facility, signed with the public TEST issuer key.

    It is labelled SANDBOX_TEST_ISSUER wherever it is shown: it is NOT a rainfall reading. Production
    returns None (the key is public, so such an attestation proves nothing there).
    """
    from api.core.zerotrust_guard import is_production_runtime

    if is_production_runtime():
        return None
    now = int(time.time())
    payload = {"facility_id": facility_id, "source": "SANDBOX_TEST_ISSUER", "issued_at": now}
    text = json.dumps(payload, sort_keys=True, separators=(",", ":"))
    return sign_attestation(
        attestation_id=f"ATT-WEATHER-SANDBOX-{facility_id}-{now}",
        subject_id=facility_id,
        kind="TEST_WEATHER_ATTESTATION",
        payload_hash="0x" + hashlib.sha256(text.encode("utf-8")).hexdigest(),
        issuer=KIND_ISSUER["TEST_WEATHER_ATTESTATION"],
        issued_at=now,
        expires_at=now + SANDBOX_WEATHER_TTL_SEC,
    )


def load_test_weather_attestation() -> SignedDataAttestation:
    return SignedDataAttestation(**json.loads(WEATHER_FIXTURE.read_text(encoding="utf-8")))
