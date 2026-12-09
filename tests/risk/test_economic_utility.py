"""R1: agent cash utility comes from the actual facility terms, not reconciled constants.

The frozen reference ``docs/superpowers/contracts/utility_reference_v1.py`` is imported
directly so production math can never drift from the shared contract pack.
"""
import importlib.util
from pathlib import Path

import pytest

from api.core.risk_engine import compute_expected_utility, compute_utility_breakdown
from api.core.risk_models import UtilityBreakdown

PACK = Path(__file__).resolve().parents[2] / "docs" / "superpowers" / "contracts"
_spec = importlib.util.spec_from_file_location("utility_reference_v1", PACK / "utility_reference_v1.py")
ref = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(ref)


def test_zero_stake_has_zero_cash_utility():
    result = compute_utility_breakdown("AGT-02", 0, 45462.33, 30, 100, 0.015, 0, 0.35)
    assert result.expected_cash_utility_bdt == 0


def test_canonical_cash_loss_is_visible_and_yield_basis_is_gross():
    result = compute_utility_breakdown("AGT-02", 0.35, 45462.33, 30, 100, 0.015, 0, 0.35)
    assert result.cash_yield_bdt == round(0.35 * 37.37, 2)
    assert result.expected_loss_bdt == round(0.015 * 0.35 * 45462.33, 2)
    assert result.expected_cash_utility_bdt < 0


def test_formula_result_not_the_retired_constant():
    # 64.12 was the fabricated AGT-02 constant; the formula must never return it.
    result = compute_utility_breakdown("AGT-02", 0.35, 45462.33, 30, 100, 0.015, 0, 5.0)
    assert result.expected_cash_utility_bdt == -230.60
    assert result.expected_cash_utility_bdt != 64.12


def test_enforceable_benefit_defaults_to_zero_and_is_not_a_subsidy_channel():
    default = compute_utility_breakdown("AGT-03", 0.25, 45462.33, 30, 100, 0.015, 0, 5.0)
    assert default.enforceable_benefit_bdt == 0.0
    with_benefit = compute_utility_breakdown("AGT-03", 0.25, 45462.33, 30, 100, 0.015, 0, 5.0, 10.0)
    assert with_benefit.expected_cash_utility_bdt == default.expected_cash_utility_bdt + 10.0


def test_canonical_fixture_utilities_match_reference_exactly():
    """The canonical-result-v1 fixture is the byte-for-byte parity target."""
    for alpha, cash, loss, utility in (
        (0.40, 14.95, 272.77, -262.82),
        (0.35, 13.08, 238.68, -230.60),
        (0.25, 9.34, 170.48, -166.14),
    ):
        row = compute_utility_breakdown("AGT-X", alpha, 45462.33, 30, 100, 0.015, 0, 5.0)
        assert (row.cash_yield_bdt, row.expected_loss_bdt, row.expected_cash_utility_bdt) == (cash, loss, utility)


@pytest.mark.parametrize("alpha", [0, 0.0001, 0.1, 0.25, 0.35, 0.4, 1.0])
@pytest.mark.parametrize("tenor", [1, 15, 30, 90])
@pytest.mark.parametrize("bps,pd,recovery,vol,benefit", [
    (0, 0.0, 0.0, 0, 0),
    (100, 0.015, 0.0, 5.0, 0),
    (105, 0.1, 0.5, 3.33, 100.5),
    (1250, 0.4, 1.0, 0.0001, 12.345),
])
def test_engine_matches_reference_on_grid(alpha, tenor, bps, pd, recovery, vol, benefit):
    expected = ref.compute_utility_breakdown("AGT-02", alpha, 45462.33, tenor, bps, pd, recovery, vol, benefit)
    actual = compute_utility_breakdown("AGT-02", alpha, 45462.33, tenor, bps, pd, recovery, vol, benefit)
    assert actual.model_dump() == expected


def test_expected_utility_wrapper_uses_the_same_formula():
    """CV-based callers (staking/CNP) get the same economics, with zero stake at zero."""
    assert compute_expected_utility("AGT-05", 0.0, 12000.0, 2600.0 / 4100.0) == 0.0
    active = compute_expected_utility("AGT-04", 0.40, 85000.0, 950.0 / 11200.0)
    assert active < 0  # 1% APR on 40% stake cannot pay a 1.5% PD loss
    breakdown = compute_utility_breakdown(
        "AGT-04", 0.40, 45462.33, 30, 100, 0.015, 0.0,
        round(0.1760 * (950.0 / 11200.0) ** 2 * 0.40 * 45462.33, 2),
    )
    assert active == breakdown.expected_cash_utility_bdt


def test_breakdown_is_a_typed_model():
    assert isinstance(compute_utility_breakdown("AGT-04", 0.4, 45462.33, 30, 100, 0.015, 0, 5.0), UtilityBreakdown)


def test_risk_report_hash_matches_reference_canonical_json():
    from api.core.risk_integration import risk_report_hash

    report = {
        "borrower_id": "AGT-01",
        "status": "VERIFIED",
        "dscr": 1.68,
        "entropy_metrics": {"h_st": 1.12, "circular_wash_ratio": 0.0},
        "note": "Rahim Store — ৳45,462.33",
    }
    assert risk_report_hash(report) == ref.risk_report_hash(report)
    assert risk_report_hash(report) != ref.risk_report_hash({**report, "dscr": 1.67})
