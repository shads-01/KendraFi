"""ADR-0008 settlement: repayment split, fees earned, money at risk, default standing and exposure (rate-table v1.2)."""
import os

import pytest
from fastapi.testclient import TestClient

from api.core.rate_limit import clear_rate_limits
from api.core.risk_engine import load_rate_table, peer_default_settlement, peer_exposure, peer_repayment_plan
from api.index import app
from tests.test_peer_bidding_engine import _statement

ACCEPTED = [
    {"guarantor_id": "X", "accepted_share_bps": 6000, "fee_bdt": 210},
    {"guarantor_id": "Y", "accepted_share_bps": 2500, "fee_bdt": 150},
    {"guarantor_id": "Z", "accepted_share_bps": 1500, "fee_bdt": 120},
]
T, DAY = 1_800_000_000.0, 86400


def test_worked_example_split_before_any_payment():
    p = peer_repayment_plan(10000, ACCEPTED, 30, 0, start_ts=T, now_ts=T)
    assert p["gross_bdt"] == 10480.0 and p["interest_bdt"] == 480.0 and p["installment_count"] == 30
    assert p["installment"] == {"amount_bdt": 349.33, "principal_bdt": 333.33, "fees_bdt": [7.0, 5.0, 4.0]}
    assert [g["at_risk_bdt"] for g in p["guarantors"]] == [6000.0, 2500.0, 1500.0]
    assert p["standing"] == "CURRENT" and p["grace_days"] == load_rate_table()["settlement"]["grace_days"]


def test_half_paid_splits_interest_by_fee_and_principal_by_share():
    p = peer_repayment_plan(10000, ACCEPTED, 30, 5240, start_ts=T, now_ts=T)
    assert p["principal_repaid_bdt"] == 5000.0 and p["interest_paid_bdt"] == 240.0
    assert [g["fee_earned_bdt"] for g in p["guarantors"]] == [105.0, 75.0, 60.0]
    assert [g["at_risk_bdt"] for g in p["guarantors"]] == [3000.0, 1250.0, 750.0]


def test_parts_always_sum_to_the_whole():
    for paid in (0.01, 1, 333.33, 777.77, 10479.99):
        p = peer_repayment_plan(10000, ACCEPTED, 30, paid, start_ts=T, now_ts=T)
        assert round(sum(g["fee_earned_bdt"] for g in p["guarantors"]), 2) == p["interest_paid_bdt"]
        assert round(sum(g["at_risk_bdt"] for g in p["guarantors"]), 2) == p["principal_outstanding_bdt"]
    rows = p["default_preview"]
    assert rows[0]["at_risk_bdt"] == [6000.0, 2500.0, 1500.0] and rows[-1]["principal_outstanding_bdt"] == 0.0


def test_standing_moves_current_late_default_repaid():
    assert peer_repayment_plan(10000, ACCEPTED, 30, 4000, start_ts=T, now_ts=T + 5 * DAY)["standing"] == "CURRENT"
    assert peer_repayment_plan(10000, ACCEPTED, 30, 100, start_ts=T, now_ts=T + 5 * DAY)["standing"] == "LATE"
    assert peer_repayment_plan(10000, ACCEPTED, 30, 100, start_ts=T, now_ts=T + 33 * DAY)["standing"] == "LATE"
    assert peer_repayment_plan(10000, ACCEPTED, 30, 100, start_ts=T, now_ts=T + 33 * DAY + 1)["standing"] == "DEFAULT"
    assert peer_repayment_plan(10000, ACCEPTED, 30, 10480, start_ts=T, now_ts=T + 90 * DAY)["standing"] == "REPAID"


def test_a_payment_splits_into_principal_and_each_fee():
    p = peer_repayment_plan(10000, ACCEPTED, 30, 5000, start_ts=T, now_ts=T, payment_bdt=240)
    assert p["paid_bdt"] == 5240.0
    pay = p["payment"]
    assert round(pay["principal_bdt"] + sum(pay["fees_bdt"]), 2) == 240.0
    with pytest.raises(ValueError):
        peer_repayment_plan(10000, ACCEPTED, 30, 10000, payment_bdt=480.01)


def test_plan_rejects_bad_input():
    with pytest.raises(ValueError):
        peer_repayment_plan(10000, ACCEPTED[:2], 30, 0)
    with pytest.raises(ValueError):
        peer_repayment_plan(10000, ACCEPTED, 30, 10480.01)


def test_exposure_totals_and_inflow_ratio():
    out = peer_exposure([
        {"loan_request_id": "a", "stage": "DISBURSED", "stake_bdt": 6000, "at_risk_bdt": 3000, "fee_bdt": 210, "fee_earned_bdt": 105},
        {"loan_request_id": "b", "stage": "BIDDING", "stake_bdt": 2500, "at_risk_bdt": 0, "fee_bdt": 150, "fee_earned_bdt": 0},
    ], _statement())
    assert out["totals"] == {"stake_bdt": 8500.0, "at_risk_bdt": 3000.0, "fee_bdt": 360.0, "fee_earned_bdt": 105.0}
    assert out["by_stage"]["DISBURSED"]["count"] == 1
    assert out["avg_30d_inflow_bdt"] > 0 and out["at_risk_to_30d_inflow"] is not None


@pytest.fixture
def client(monkeypatch):
    clear_rate_limits()
    monkeypatch.setitem(os.environ, "TEST_BYPASS_AUTH", "true")
    with TestClient(app) as c:
        yield c


def test_plan_endpoint(client):
    res = client.post("/api/kendra/peer-repayment-plan", json={"amount_bdt": 10000, "tenor_days": 30, "accepted": ACCEPTED,
                                                                "paid_bdt": 5240, "start_ts": T, "now_ts": T})
    assert res.status_code == 200 and res.json()["principal_repaid_bdt"] == 5000.0
    bad = client.post("/api/kendra/peer-repayment-plan", json={"amount_bdt": 10000, "tenor_days": 30, "accepted": ACCEPTED[:1]})
    assert bad.status_code == 400


def test_exposure_endpoint(client):
    res = client.post("/api/kendra/peer-exposure", json={"items": [
        {"loan_request_id": "a", "stage": "AGREED", "stake_bdt": 6000, "at_risk_bdt": 6000, "fee_bdt": 210}]})
    assert res.status_code == 200 and res.json()["totals"]["at_risk_bdt"] == 6000.0
    assert client.post("/api/kendra/peer-exposure", json={"items": [{"loan_request_id": "a", "stage": "x y"}]}).status_code == 400


def test_default_calls_each_guarantee_and_fines_the_borrower():
    d = peer_default_settlement(10000, ACCEPTED, 30, 0, {"X": 6000, "Y": 1000, "Z": 5000}, 100)
    assert d["fine_bps"] == load_rate_table()["default"]["fine_bps"]
    assert d["outstanding_bdt"] == 10480.0 and d["called_bdt"] == 10000.0
    g = {x["guarantor_id"]: x for x in d["guarantors"]}
    assert [g[k]["called_bdt"] for k in "XYZ"] == [6000.0, 2500.0, 1500.0]
    assert [g[k]["collected_bdt"] for k in "XYZ"] == [6000.0, 1000.0, 1500.0]
    assert g["Y"]["shortfall_bdt"] == 1500.0 and d["shortfall_bdt"] == 1500.0
    assert d["fine"] == {"fine_bdt": 209.6, "collected_bdt": 100.0, "unpaid_bdt": 109.6}
    assert [g[k]["fine_share_bdt"] for k in "XYZ"] == [60.0, 25.0, 15.0]
    assert [g[k]["fee_lost_bdt"] for k in "XYZ"] == [210.0, 150.0, 120.0]


def test_default_after_part_payment_and_parts_sum():
    d = peer_default_settlement(10000, ACCEPTED, 30, 5240, {"X": 1e6, "Y": 1e6, "Z": 1e6}, 1e6)
    assert d["outstanding_bdt"] == 5240.0 and d["called_bdt"] == 5000.0 and d["shortfall_bdt"] == 0.0
    assert d["fine"]["unpaid_bdt"] == 0.0
    assert round(sum(x["fine_share_bdt"] for x in d["guarantors"]), 2) == d["fine"]["collected_bdt"]
    with pytest.raises(ValueError):
        peer_default_settlement(10000, ACCEPTED, 30, 10480, {}, 0)


def test_default_endpoint(client):
    body = {"amount_bdt": 10000, "tenor_days": 30, "accepted": ACCEPTED, "paid_bdt": 0,
            "guarantor_balances_bdt": {"X": 6000}, "borrower_balance_bdt": 0}
    res = client.post("/api/kendra/peer-default", json=body)
    assert res.status_code == 200 and res.json()["shortfall_bdt"] == 4000.0
    assert client.post("/api/kendra/peer-default", json={**body, "paid_bdt": 10480}).status_code == 400
    assert client.post("/api/kendra/peer-default", json={**body, "guarantor_balances_bdt": {"X": -1}}).status_code == 400
