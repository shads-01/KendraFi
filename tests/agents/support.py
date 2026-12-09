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
