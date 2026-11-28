"""
tests/test_economics_reconciliation.py
Reconciles UNITECONOMICS.md and docs/ECONOMICS_WORKED_EXAMPLE.md calculations
directly against DeterministicRiskEngine constants to prevent numeric drift or APR errors.
"""

from __future__ import annotations

from pathlib import Path

from api.core.risk_engine import DeterministicRiskEngine, RECONCILED_BENCHMARK_CONSTANTS

ROOT = Path(__file__).resolve().parent.parent


def test_worked_example_matches_deterministic_engine_to_the_paisa():
    principal = RECONCILED_BENCHMARK_CONSTANTS["borrower_principal_bdt"]
    tenor = RECONCILED_BENCHMARK_CONSTANTS["tenor_days"]
    apr = RECONCILED_BENCHMARK_CONSTANTS["borrower_apr"]

    gross = DeterministicRiskEngine.compute_gross_repayment(principal, tenor, apr)
    assert gross == 45462.33

    mdr = round(principal * RECONCILED_BENCHMARK_CONSTANTS["wholesaler_mdr_rate"], 2)
    net_supplier = round(principal - mdr, 2)
    assert mdr == 675.00
    assert net_supplier == 44325.00

    daily_29 = round(gross / tenor, 2)
    day_30 = round(gross - daily_29 * 29, 2)
    assert daily_29 == 1515.41
    assert round(daily_29 * 29 + day_30, 2) == gross

    # Peer stakes & 1.00% APR guarantor yield split (40% / 35% / 25%)
    nasrin_stake = round(gross * 0.40, 2)
    fatema_stake = round(gross * 0.35, 2)
    kamal_stake = round(gross * 0.25, 2)
    assert round(nasrin_stake + fatema_stake + kamal_stake, 2) == gross

    y_nasrin = round(nasrin_stake * 0.01 * tenor / 365.0, 2)
    y_fatema = round(fatema_stake * 0.01 * tenor / 365.0, 2)
    y_kamal = round(kamal_stake * 0.01 * tenor / 365.0, 2)
    assert y_nasrin == 14.95
    assert y_fatema == 13.08
    assert y_kamal == 9.34
    assert round(y_nasrin + y_fatema + y_kamal, 2) == 37.37

    # Annualized platform fee revenue on 1,000 slots (1.20% APR, NOT 12x double-counted)
    platform_fee_per_cycle = principal * 0.012 * (tenor / 365.0)
    annualized_1000_slots = 1000 * platform_fee_per_cycle * 12
    assert round(platform_fee_per_cycle, 2) == 44.38
    assert 530_000 < annualized_1000_slots < 535_000


def test_uniteconomics_and_worked_example_free_of_double_counted_apr():
    unitecon = (ROOT / "UNITECONOMICS.md").read_text(encoding="utf-8")
    assert "6.48M" not in unitecon, "12x APR double-counting regression detected"
    assert "37.40" not in unitecon, "Stale yield rounding 37.40 detected; expected 37.37"
    assert "0.53M BDT/yr" in unitecon
    assert "37.37 BDT" in unitecon

    worked = (ROOT / "docs" / "ECONOMICS_WORKED_EXAMPLE.md").read_text(encoding="utf-8")
    assert "45,462.33 BDT" in worked
    assert "9,092.47" in worked and "7,955.91" in worked and "5,682.80" in worked
