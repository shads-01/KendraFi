"""The frozen contract-pack reference must reproduce every fixture number."""
import importlib.util
import json
from pathlib import Path

import pytest

PACK = Path(__file__).resolve().parents[1] / "docs" / "superpowers" / "contracts"
spec = importlib.util.spec_from_file_location("utility_reference_v1", PACK / "utility_reference_v1.py")
ref = importlib.util.module_from_spec(spec)
spec.loader.exec_module(ref)

DURABLE = {s.split("(")[0].strip() for s in json.loads((PACK / "interface-v1.json").read_text())["DurableState"].split("|")}


@pytest.mark.parametrize("name,tenor", [("canonical-result-v1.json", 30), ("custom-result-v1.json", 15)])
def test_reference_reproduces_fixture_utilities_and_stakes(name, tenor):
    fx = json.loads((PACK / name).read_text())
    gross = fx["gross_repayment_bdt"]
    votes = [v for v in fx["peer_votes"] if v["alpha_star"] > 0]
    for v in votes:
        assert ref.compute_utility_breakdown(v["agent_id"], v["alpha_star"], gross, tenor, 100, 0.015, 0, 5.0) == v["utility"]
        assert -v["utility"]["expected_cash_utility_bdt"] <= v["authorized_subsidy_bdt"]
    assert ref.guarantor_stakes([v["alpha_star"] for v in votes], gross) == [v["stake_bdt"] for v in votes]
    assert fx["capital_stack_bdt"] == float(ref.money(fx["principal_bdt"]) + ref.money(gross))


def test_zero_stake_has_zero_utility_and_canonical_yield_total():
    assert ref.compute_utility_breakdown("AGT-05", 0, 45462.33, 30, 100, 0.015, 0, 5.0)["expected_cash_utility_bdt"] == 0
    assert ref.compute_utility_breakdown("ALL", 1, 45462.33, 30, 100, 0, 0, 0)["cash_yield_bdt"] == 37.37
    assert ref.bdt_to_minor(45462.33) == 45462330000000000000000


@pytest.mark.parametrize("name", ["canonical-result-v1.json", "custom-result-v1.json", "blocked-result-v1.json"])
def test_fixture_statuses_use_interface_enums(name):
    fx = json.loads((PACK / name).read_text())
    assert fx["status"] in DURABLE
    if fx["tx_result"]:
        assert fx["tx_result"]["status"] == "OFFLINE_SIMULATED"
    assert "expected_utility_bdt" not in (PACK / name).read_text()
