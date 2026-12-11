"""Shared Lead 2 test support: v1.1 contract-pack fixtures, the frozen utility reference, and dev keys.

The utility reference is loaded exactly as tests/test_contract_pack_v1.py loads it and is only ever
injected as a UtilityFn; production code never imports it.
"""
from __future__ import annotations

import importlib.util
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
PACK = ROOT / "docs" / "superpowers" / "contracts"

_spec = importlib.util.spec_from_file_location("utility_reference_v1", PACK / "utility_reference_v1.py")
ref = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(ref)

CANONICAL = json.loads((PACK / "canonical-result-v1.json").read_text(encoding="utf-8"))
INTERFACE = json.loads((PACK / "interface-v1.json").read_text(encoding="utf-8"))
BLOCKED = json.loads((PACK / "blocked-result-v1.json").read_text(encoding="utf-8"))
FIXTURE_NOW = CANONICAL["risk_report"]["evidence_timestamp"]
SUPPLIER = "0x71C0000000000000000000000000000000000A91"
FUNDER = "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266"

# Public Foundry Anvil keys: valid only for chain 31337 / offline tests, never for a public chain.
DEV_AGENT_KEYS = {
    "AGT-01": "0x4bbbf85ce3377467afe5d46f804f221813b2bb87f24d81f60f1fcdbf7cbf4356",
    "AGT-02": "0xdbda1821b80551c9d65939329250298aa3472ba22feea921c0cf5d620ea67b97",
    "AGT-03": "0x2a871d0798f97d79848a013d4936a73bf4cc922c825d33c1cf7073dff6d409c6",
    "AGT-04": "0xf214f2b1792671c30f321eeba500f4ca4d10e2c1120224ab30c230d6240fde6c",
    "AGT-05": "0x701b615bbdf8e444fb0a5a97b15642da26725ea4f7382d270818452e79f0f08a",
}


def ref_utility(*args, **kwargs):
    return ref.compute_utility_breakdown(*args, **kwargs)


def install_dev_agent_keys(monkeypatch, agents=DEV_AGENT_KEYS):
    """Gives each agent signer its own env var, the way separate signer processes would receive them."""
    for agent_id, key in agents.items():
        monkeypatch.setenv(f"AGT_0{agent_id[-1]}_SESSION_PRIVATE_KEY", key)


def canonical_risk():
    from api.core.schemas import RiskReport

    return RiskReport(**CANONICAL["risk_report"])


def canonical_draft_terms(borrower: str):
    """Pre-negotiation terms: no guarantors or stakes yet; the CFP offers the canonical 100 bps."""
    from api.core.schemas import FacilityTerms, bdt_to_minor

    return FacilityTerms(
        invoice_id=CANONICAL["facility_id"],
        borrower=borrower,
        supplier=SUPPLIER,
        funder=FUNDER,
        principal=bdt_to_minor(CANONICAL["principal_bdt"]),
        gross_repayment=bdt_to_minor(CANONICAL["gross_repayment_bdt"]),
        tenor_days=30,
        grace_days=3,
        peer_yield_apr_bps=100,
        deadline=FIXTURE_NOW + 86400,
    )


# --- v1 chain gateway test doubles (interface-v1.json#TransactionResult) -------------------------------
USEROP_HASH = "0x" + "ab" * 32
TX_HASH = "0x" + "cd" * 32


def timeout_receipt(user_op_hash=USEROP_HASH):
    from api.core.schemas import TransactionResult

    return TransactionResult(tx_mode="LIVE_AA_USEROP", status="CHAIN_SETTLEMENT_PENDING", userOpHash=user_op_hash,
                             error="BUNDLER_RECEIPT_TIMEOUT")


def confirmed_receipt(user_op_hash=USEROP_HASH, tx_hash=TX_HASH):
    from api.core.schemas import TransactionResult

    return TransactionResult(tx_mode="LIVE_AA_USEROP", status="CHAIN_SETTLED", userOpHash=user_op_hash, tx_hash=tx_hash,
                             explorer_url=f"https://base-sepolia.blockscout.com/tx/{tx_hash}")


def failed_receipt(error="EXECUTION_REVERTED"):
    from api.core.schemas import TransactionResult

    return TransactionResult(tx_mode="ONCHAIN_ERROR", status="CHAIN_SETTLEMENT_FAILED", error=error)


class ScriptedChainGateway:
    """Records every call; returns queued results per operation (default: confirmed)."""

    def __init__(self):
        self.calls = []
        self.queued = {"escrow": [], "repay": [], "grace": [], "lookup": []}

    def returns(self, op, *results):
        self.queued[op].extend(results)
        return self

    def repayment_returns(self, *results):
        return self.returns("repay", *results)

    def _next(self, op):
        return self.queued[op].pop(0) if self.queued[op] else confirmed_receipt()

    def count(self, name):
        return sum(1 for c in self.calls if c[0] == name)

    escrow_calls = property(lambda self: self.count("execute_escrow"))
    repayment_calls = property(lambda self: self.count("repay_facility"))
    grace_calls = property(lambda self: self.count("extend_monsoon_grace"))
    bailout_calls = property(lambda self: 0)  # the gateway has no bailout operation at all

    def execute_escrow(self, terms, quorum_signatures):
        self.calls.append(("execute_escrow", terms.invoice_id, tuple(quorum_signatures)))
        return self._next("escrow")

    def repay_facility(self, facility_id, amount_minor):
        self.calls.append(("repay_facility", facility_id, amount_minor))
        return self._next("repay")

    def extend_monsoon_grace(self, facility_id, weather_attestation_hash):
        self.calls.append(("extend_monsoon_grace", facility_id, weather_attestation_hash))
        return self._next("grace")

    def get_transaction(self, handle):
        self.calls.append(("get_transaction", handle))
        return self._next("lookup")


def signed_weather(facility_id: str) -> dict:
    """Test-issuer weather attestation naming one facility (TEST_WEATHER_ATTESTATION, never a live oracle)."""
    import time

    from api.core.attestations import sign_attestation

    now = int(time.time())
    return sign_attestation(
        attestation_id=f"ATT-WEATHER-{facility_id}", subject_id=facility_id, kind="TEST_WEATHER_ATTESTATION",
        payload_hash="0x" + "41" * 32, issuer="TEST-WEATHER-ORACLE", issued_at=now - 60, expires_at=now + 3600,
    ).model_dump()


def weather_hash(attestation: dict) -> str:
    """The bytes32 the relayer receives: keccak256 of the attestation's canonical JSON."""
    from api.core.risk_integration import risk_report_hash

    return risk_report_hash(attestation)
