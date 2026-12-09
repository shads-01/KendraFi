"""R5: the Monte Carlo artifact is a synthetic mechanism simulation with honest BDT accounting.

These tests read the committed artifacts as well as a fresh run, so a stale or re-worded
artifact cannot quietly re-acquire an empirical or causal claim.
"""
import importlib.util
import json
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
SCRIPT = ROOT / "api" / "scripts" / "monte_carlo_backtest.py"
_spec = importlib.util.spec_from_file_location("monte_carlo_backtest", SCRIPT)
mc = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(mc)

ARTIFACTS = (ROOT / "docs" / "backtest_results.json", ROOT / "api" / "data" / "monte_carlo_results.json")


@pytest.fixture(scope="module")
def results():
    return mc.run_mechanism_simulation(n_kendras=400, include_stress_sweep=False)


def test_simulation_discloses_synthetic_structure_and_capital_stack(results):
    assert results["benchmark_kind"] == "SYNTHETIC_MECHANISM_SIMULATION"
    assert results["dataset_parameters"]["structural_circularity_disclosed"] is True
    assert results["canonical_capital_stack_bdt"] == 90462.33


def test_loss_metrics_include_exposure_recovery_and_reserve(results):
    protocol = results["kendrafi_fate_protocol"]
    for field in (
        "exposure_bdt",
        "guarantee_recovery_bdt",
        "exposure_weighted_lgd_bdt",
        "reserve_depletion_bdt",
    ):
        assert field in protocol
        assert protocol[field] >= 0

    assert protocol["exposure_bdt"] == pytest.approx(protocol["approved_loans"] * 45000.0, abs=1.0)
    # Nothing is lost twice: recovered guarantee + lender LGD never exceeds default exposure.
    assert protocol["guarantee_recovery_bdt"] + protocol["exposure_weighted_lgd_bdt"] <= (
        protocol["exposure_bdt"] + 1.0
    )
    assert protocol["reserve_depletion_bdt"] <= protocol["exposure_weighted_lgd_bdt"] + 1.0


def test_label_is_not_empirical_and_names_the_mechanism(results):
    assert "Empirical" not in results["benchmark_label"]
    assert "synthetic mechanism simulation" in results["benchmark_label"].lower()
    assert results["empirical_uplifts"]["uplift_interpretation"] == (
        "within_simulation_difference_not_field_evidence"
    )


def test_legacy_entry_point_still_works():
    assert mc.run_empirical_backtest is mc.run_mechanism_simulation


@pytest.mark.parametrize("path", ARTIFACTS, ids=lambda p: p.name)
def test_committed_artifacts_carry_the_honest_fields(path):
    data = json.loads(path.read_text(encoding="utf-8"))
    assert data["benchmark_kind"] == "SYNTHETIC_MECHANISM_SIMULATION"
    assert data["dataset_parameters"]["structural_circularity_disclosed"] is True
    assert data["canonical_capital_stack_bdt"] == 90462.33
    protocol = data["kendrafi_fate_protocol"]
    assert "exposure_weighted_lgd_bdt" in protocol
    assert "reserve_depletion_bdt" in protocol


def test_committed_artifacts_are_not_stale():
    fresh = mc.run_mechanism_simulation(include_stress_sweep=False)
    data = json.loads(ARTIFACTS[0].read_text(encoding="utf-8"))
    assert data["kendrafi_fate_protocol"]["roc_auc"] == fresh["kendrafi_fate_protocol"]["roc_auc"]
    assert data["solo_mfs_baseline"]["roc_auc"] == fresh["solo_mfs_baseline"]["roc_auc"]


def test_impact_ethics_states_simulation_scope_and_real_peer_economics():
    text = (ROOT / "IMPACT_ETHICS.md").read_text(encoding="utf-8")
    assert "synthetic mechanism simulation" in text.lower()
    assert "structural circularity" in text.lower()
    # Retired fabrications must not come back.
    for retired in ("+169.85", "locked Nash utilities", "Empirical Karwan Bazar Monte Carlo Backtest"):
        assert retired not in text
    # Peer economics are stated as cash-negative without an explicit subsidy.
    assert "subsid" in text.lower()


def test_reality_anchors_does_not_present_simulation_as_field_evidence():
    text = (ROOT / "docs" / "REALITY_ANCHORS.md").read_text(encoding="utf-8")
    assert "synthetic mechanism simulation" in text.lower()
    assert "not field evidence" in text.lower()
    for retired in ("Empirical Monte Carlo backtest", "empirical uplift"):
        assert retired not in text
    # The disclaimer must forbid the causal reading rather than merely omit the word.
    assert "never present the auc or npl figures as causal" in text.lower()
