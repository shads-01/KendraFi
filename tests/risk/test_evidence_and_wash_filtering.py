"""R2: risk reports fail closed on missing evidence and reconstruct the borrower's own flows.

The projection formula is restated here from the spec (not imported from the implementation)
so the test proves behaviour, not arithmetic identity.
"""
import math

import numpy as np
import pytest

from api.core.risk_engine import build_risk_report
from api.core.risk_models import RiskReport

BORROWER = "0x1111111111111111111111111111111111111111"
OTHER_A = "0x5555555555555555555555555555555555555555"
OTHER_B = "0xBAaa000000000000000000000000000000000001"
START = 1784073600  # 2026-07-15, sandbox day 1
C_SUB = 2200.0
GROSS = 45462.33


def _flows(days=30, net=5050.0):
    return [
        {
            "day_index": i + 1,
            "date": "2026-07-15",
            "timestamp_sec": START + 86400 * i,
            "inflow_bdt": 8500.0,
            "outflow_bdt": 8500.0 - net,
            "net_flow_bdt": net,
        }
        for i in range(days)
    ]


def _sales(days=30, receiver=BORROWER):
    return [
        {
            "tx_id": f"TX-SALE-{i}",
            "sender_hash": f"customer-{i:02d}",
            "receiver_hash": receiver,
            "amount_bdt": 8500.0,
            "timestamp_sec": START + 86400 * i,
            "category": "RETAIL_SALE",
            "is_circular_wash": False,
        }
        for i in range(days)
    ]


def _invoices():
    return [
        {"supplier_id": "MEGHNA-01", "amount_bdt": 45000.0},
        {"supplier_id": "ISLAMPUR-02", "amount_bdt": 30000.0},
    ]


def _projected(net_flows, tenor_days=30, c_sub=C_SUB):
    """Spec formula: (mu_net - c_sub) * tenor - 1.645 * sigma_net * sqrt(tenor)."""
    arr = np.array(net_flows, dtype=np.float64)
    mu = float(np.mean(arr))
    sigma = float(np.std(arr, ddof=1)) if len(arr) > 1 else 0.0
    return round((mu - c_sub) * tenor_days - 1.645 * sigma * math.sqrt(tenor_days), 2)


def test_missing_entropy_evidence_does_not_pass():
    report = build_risk_report(cashflows=_flows(), mfs_graph=[], supplier_invoices=[], borrower_wallet=BORROWER)
    assert report.status == "INSUFFICIENT_EVIDENCE"
    assert report.dscr is None
    assert report.gross_repayment_bdt is None
    assert report.projected_net_cashflow_bdt is None
    assert report.entropy_metrics == {}


def test_missing_supplier_or_wallet_evidence_does_not_pass():
    assert build_risk_report(_flows(), _sales(), [], borrower_wallet=BORROWER).status == "INSUFFICIENT_EVIDENCE"
    assert build_risk_report(_flows(), _sales(), _invoices()).status == "INSUFFICIENT_EVIDENCE"
    assert build_risk_report([], _sales(), _invoices(), borrower_wallet=BORROWER).status == "INSUFFICIENT_EVIDENCE"


def test_health_is_not_assumed_from_a_timestamp_free_graph():
    untimed = [{k: v for k, v in tx.items() if k != "timestamp_sec"} for tx in _sales()]
    report = build_risk_report(_flows(), untimed, _invoices(), borrower_wallet=BORROWER)
    assert report.status == "INSUFFICIENT_EVIDENCE"
    assert report.dscr is None


def test_other_agents_wash_does_not_discount_borrower_cashflows():
    other_wash = [
        {"tx_id": "W-1", "sender_hash": OTHER_A, "receiver_hash": OTHER_B, "amount_bdt": 25000.0,
         "timestamp_sec": START + 86400 * 4, "category": "CIRCULAR_WASH", "is_circular_wash": True},
        {"tx_id": "W-2", "sender_hash": OTHER_B, "receiver_hash": OTHER_A, "amount_bdt": 24900.0,
         "timestamp_sec": START + 86400 * 4 + 30, "category": "CIRCULAR_WASH", "is_circular_wash": True},
    ]
    report = build_risk_report(_flows(), _sales() + other_wash, _invoices(), borrower_wallet=BORROWER)
    assert report.status == "VERIFIED"
    assert report.projected_net_cashflow_bdt == _projected([5050.0] * 30)


def test_timestamped_borrower_wash_is_removed_before_reconstruction():
    ring = [
        {"tx_id": "BW-1", "sender_hash": BORROWER, "receiver_hash": OTHER_A, "amount_bdt": 2000.0,
         "timestamp_sec": START + 86400 * 4, "category": "CIRCULAR_WASH", "is_circular_wash": True},
        {"tx_id": "BW-2", "sender_hash": OTHER_A, "receiver_hash": BORROWER, "amount_bdt": 1900.0,
         "timestamp_sec": START + 86400 * 4 + 60, "category": "CIRCULAR_WASH", "is_circular_wash": True},
    ]
    report = build_risk_report(_flows(), ring + _sales(), _invoices(), borrower_wallet=BORROWER)
    expected_series = [5050.0] * 30
    expected_series[4] -= 1900.0
    assert report.status == "VERIFIED"
    assert report.projected_net_cashflow_bdt == _projected(expected_series)


def test_borrower_sybil_ring_holds_instead_of_producing_dscr():
    ring = [
        {"tx_id": "R-1", "sender_hash": BORROWER, "receiver_hash": OTHER_A, "amount_bdt": 20000.0,
         "timestamp_sec": START, "category": "CIRCULAR_WASH", "is_circular_wash": True},
        {"tx_id": "R-2", "sender_hash": OTHER_A, "receiver_hash": OTHER_B, "amount_bdt": 20000.0,
         "timestamp_sec": START + 60, "category": "CIRCULAR_WASH", "is_circular_wash": True},
        {"tx_id": "R-3", "sender_hash": OTHER_B, "receiver_hash": BORROWER, "amount_bdt": 19800.0,
         "timestamp_sec": START + 120, "category": "CIRCULAR_WASH", "is_circular_wash": True},
    ]
    report = build_risk_report(_flows(), ring, _invoices(), borrower_wallet=BORROWER)
    assert report.status == "SYBIL_WASH_COLLUSION_HOLD"
    assert report.dscr is None
    assert report.entropy_metrics["circular_wash_ratio"] > 0.05


def test_unplaceable_borrower_wash_fails_closed():
    ring = [
        {"tx_id": "BW-1", "sender_hash": BORROWER, "receiver_hash": OTHER_A, "amount_bdt": 100.0,
         "timestamp_sec": START, "category": "CIRCULAR_WASH", "is_circular_wash": True},
        {"tx_id": "BW-2", "sender_hash": OTHER_A, "receiver_hash": BORROWER, "amount_bdt": 100.0,
         "category": "CIRCULAR_WASH", "is_circular_wash": True},
    ]
    report = build_risk_report(_flows(), ring + _sales(), _invoices(), borrower_wallet=BORROWER)
    assert report.status == "INSUFFICIENT_EVIDENCE"
    assert report.dscr is None


def test_verified_report_carries_bound_context_fields():
    report = build_risk_report(
        _flows(), _sales(), _invoices(),
        borrower_id="AGT-01", borrower_wallet=BORROWER, principal_bdt=45000.0, tenor_days=30,
    )
    assert isinstance(report, RiskReport)
    assert report.status == "VERIFIED"
    assert report.dscr == round(_projected([5050.0] * 30) / GROSS, 4)
    assert report.gross_repayment_bdt == GROSS
    assert report.model_version.startswith("risk/")
    assert len(report.data_root_hex) == 66 and report.data_root_hex.startswith("0x")
    assert report.evidence_timestamp == START + 86400 * 29


def test_data_root_changes_with_the_evidence_it_commits_to():
    base = build_risk_report(_flows(), _sales(), _invoices(), borrower_wallet=BORROWER)
    changed = build_risk_report(_flows(), _sales(), _invoices(), borrower_wallet=BORROWER, borrower_id="AGT-02")
    assert base.data_root_hex == changed.data_root_hex  # same evidence, same root
    priced = build_risk_report(_flows(net=5000.0), _sales(), _invoices(), borrower_wallet=BORROWER)
    assert priced.data_root_hex != base.data_root_hex


def test_risk_integration_hold_has_no_downstream_evidence():
    from api.core.risk_integration import blocked_result

    report = build_risk_report(_flows(), [], [], borrower_wallet=BORROWER)
    result = blocked_result(report, "FAC-TEST-1")
    assert result["status"] == "INSUFFICIENT_EVIDENCE"
    assert result["cnp_negotiation_log"] == []
    assert result["peer_votes"] == []
    assert result["zk_proof"] is None
    assert result["tx_result"] is None
    assert result["gross_repayment_bdt"] == 0.0
    assert result["capital_stack_bdt"] == 0.0
    assert report.model_dump() == result["risk_report"]


def test_entropy_without_evidence_is_not_healthy():
    from api.core.risk_engine import DeterministicRiskEngine

    is_valid, reason, metrics = DeterministicRiskEngine.compute_collusion_entropy()
    assert is_valid is False
    assert reason == "INSUFFICIENT_EVIDENCE"
    assert metrics["h_st"] < 0.65
