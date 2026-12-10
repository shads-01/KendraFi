"""R3: a ZK solvency proof is only valid for the exact facility, data, model, and unit scale.

Raw cash flows stay off-chain: the proof commits to them and to a context hash.
"""
import json
import math
from pathlib import Path

import pytest

from api.core import zk_fate_privacy as zk
from api.core.risk_engine import build_risk_report
from api.core.risk_models import InsufficientEvidenceError
from api.core.zk_fate_privacy import (
    Secp256k1PedersenRangeProver,
    attest_zk_solvency_proof,
    create_zk_solvency_proof,
    verify_zk_solvency_proof,
)
from api.core.zk_models import ContextBoundZKProof, ZKContext

MEGHNA = "0x71C0000000000000000000000000000000000A91"
PATUATULI = "0xDead00000000000000000000000000000000Beef"
SANDBOX = Path(__file__).resolve().parents[2] / "api" / "data" / "dhaka_kendra_90d.json"
FLOOR = 56828  # round(1.25 * 45,462.33)


@pytest.fixture(scope="module")
def report():
    """The real sandbox AGT-01 evidence, so the proof commits to canonical numbers."""
    sandbox = json.loads(SANDBOX.read_text(encoding="utf-8"))
    agt1 = sandbox["agents"]["AGT-01"]
    invoices = [
        {"supplier_id": p["profile"]["supplier_id"], "amount_bdt": 45000.0}
        for p in sandbox["agents"].values()
    ]
    built = build_risk_report(
        agt1["daily_cashflows"],
        sandbox["mfs_tx_graph"],
        invoices,
        borrower_id="AGT-01",
        borrower_wallet=agt1["profile"]["agent_wallet"].lower(),
        c_sub=float(agt1["profile"]["c_sub"]),
    )
    assert built.status == "VERIFIED"
    return built


def context(report, unit_scale=1, **overrides):
    base = ZKContext(
        facility_id="FAC-1",
        borrower_id=report.borrower_id,
        data_root_hex=report.data_root_hex,
        model_version=report.model_version,
        solvency_floor_t=int(round(1.25 * report.gross_repayment_bdt / unit_scale)),
        unit_scale=unit_scale,
        evidence_timestamp=report.evidence_timestamp,
    )
    return base.model_copy(update=overrides) if overrides else base


def test_context_binds_facility_data_model_and_units(report):
    proof = attest_zk_solvency_proof(report, "FAC-1", MEGHNA)
    assert isinstance(proof, ContextBoundZKProof)
    assert verify_zk_solvency_proof(proof, context(report)) is True

    assert not verify_zk_solvency_proof(proof, context(report, facility_id="FAC-2"))
    assert not verify_zk_solvency_proof(proof, context(report, data_root_hex="0x" + "ab" * 32))
    assert not verify_zk_solvency_proof(proof, context(report, model_version="risk/2.0"))
    assert not verify_zk_solvency_proof(proof, context(report, unit_scale=10))
    assert not verify_zk_solvency_proof(proof, context(report, evidence_timestamp=report.evidence_timestamp + 1))


def test_scaled_proof_only_verifies_at_its_own_scale(report):
    scaled = attest_zk_solvency_proof(report, "FAC-1", MEGHNA, unit_scale=10)
    assert scaled.context.unit_scale == 10
    assert scaled.context.solvency_floor_t == int(round(1.25 * report.gross_repayment_bdt / 10))
    assert verify_zk_solvency_proof(scaled, context(report, unit_scale=10)) is True
    assert verify_zk_solvency_proof(scaled, context(report)) is False


def test_dscr_flag_is_set_only_after_successful_verification(report, monkeypatch):
    monkeypatch.setattr(Secp256k1PedersenRangeProver, "verify_non_negative_16bit", lambda *a, **k: False)
    proof = attest_zk_solvency_proof(report, "FAC-1", MEGHNA)
    assert proof.dscr_verified_ge_125 is False
    assert verify_zk_solvency_proof(proof, context(report)) is False


def test_tampered_bit_proof_fails_under_its_own_context(report):
    proof = attest_zk_solvency_proof(report, "FAC-1", MEGHNA)
    bits = list(proof.bit_range_proofs)
    bits[5] = bits[5].model_copy(update={"commitment_point_hex": bits[6].commitment_point_hex})
    tampered = proof.model_copy(update={"bit_range_proofs": bits})
    assert verify_zk_solvency_proof(tampered, context(report)) is False


def test_unbound_proof_never_satisfies_a_context_check(report):
    legacy = create_zk_solvency_proof(projected_cf_v=76376, solvency_floor_t=FLOOR, supplier_wallet=MEGHNA)
    assert verify_zk_solvency_proof(legacy, context(report)) is False
    # ...but it still verifies on the legacy path its creator used.
    assert verify_zk_solvency_proof(legacy, solvency_floor_t=FLOOR, supplier_wallet=MEGHNA) is True


def test_unverified_report_cannot_be_attested():
    empty = build_risk_report([], [], [], borrower_wallet=MEGHNA)
    with pytest.raises(InsufficientEvidenceError):
        attest_zk_solvency_proof(empty, "FAC-1", MEGHNA)


def test_insolvent_excess_is_rejected_before_proof_creation(report):
    from api.core.risk_models import RiskReport

    thin = RiskReport(
        borrower_id="AGT-01",
        status="VERIFIED",
        dscr=0.4,
        gross_repayment_bdt=45462.33,
        projected_net_cashflow_bdt=1000.0,  # far below the 1.25x floor
        entropy_metrics={},
        data_root_hex=report.data_root_hex,
        model_version=report.model_version,
        evidence_timestamp=report.evidence_timestamp,
    )
    with pytest.raises(ValueError, match="SOLVENCY"):
        attest_zk_solvency_proof(thin, "FAC-1", MEGHNA)


def test_supplier_token_is_checked_when_a_wallet_is_supplied(report):
    proof = attest_zk_solvency_proof(report, "FAC-1", MEGHNA)
    assert verify_zk_solvency_proof(proof, context(report), supplier_wallet=MEGHNA) is True
    assert verify_zk_solvency_proof(proof, context(report), supplier_wallet=PATUATULI) is False
    # An unverified wholesaler cannot be attested successfully either.
    assert attest_zk_solvency_proof(report, "FAC-1", PATUATULI).supplier_kyb_verified is False


def test_proof_carries_no_raw_cashflows(report):
    proof = attest_zk_solvency_proof(report, "FAC-1", MEGHNA)
    dumped = json.dumps(proof.model_dump())
    for secret in ("net_flow", "inflow_bdt", "outflow_bdt", str(report.projected_net_cashflow_bdt)):
        assert secret not in dumped
    # The projection is committed to, and proven in range, but never disclosed.
    assert 0 <= math.floor(report.projected_net_cashflow_bdt) - FLOOR < 65536
