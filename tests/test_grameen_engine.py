"""ADR-0009 Grameen features: savings split, progressive loan ceiling, group-fund cover (rate table v1.2 grameen)."""
import os

import pytest
from fastapi.testclient import TestClient

from api.core.rate_limit import clear_rate_limits
from api.core.risk_engine import group_fund_cover, load_rate_table, loan_ceiling, savings_deposit_split
from api.index import app

RULES = load_rate_table()["grameen"]


def test_rules_are_in_the_rate_table():
    assert RULES["groups"]["max_members"] == 5 and RULES["reschedule"]["approve_rule"] == "ALL_GUARANTORS"


def test_savings_split_sends_the_share_to_the_group_fund():
    s = savings_deposit_split(50)
    assert s == {"version": "rate-table/1.2", "amount_bdt": 50.0, "group_fund_bdt": 10.0, "personal_bdt": 40.0,
                 "group_fund_share_bps": 2000}
    odd = savings_deposit_split(77.77)
    assert round(odd["group_fund_bdt"] + odd["personal_bdt"], 2) == 77.77 and odd["group_fund_bdt"] == 15.55


def test_savings_limits():
    with pytest.raises(ValueError):
        savings_deposit_split(RULES["savings"]["weekly_min_bdt"] - 0.01)
    with pytest.raises(ValueError):
        savings_deposit_split(RULES["savings"]["max_deposit_bdt"] + 1)


def test_ceiling_grows_on_time_holds_late_resets_on_default():
    assert loan_ceiling([])["ceiling_bdt"] == 50000.0 and loan_ceiling([])["cycle"] == 1
    c = loan_ceiling(["ON_TIME", "ON_TIME"])
    assert c["ceiling_bdt"] == 112500.0 and c["next_if_on_time_bdt"] == 168750.0 and c["cycle"] == 3
    assert loan_ceiling(["ON_TIME", "LATE"])["ceiling_bdt"] == 75000.0
    d = loan_ceiling(["ON_TIME", "DEFAULTED"])
    assert d["ceiling_bdt"] == 50000.0 and d["blocked"] is True
    assert loan_ceiling(["ON_TIME"] * 20)["ceiling_bdt"] == 500000.0
    with pytest.raises(ValueError):
        loan_ceiling(["MAYBE"])


def test_group_fund_cover():
    assert group_fund_cover(300, 1000) == {"cover_bdt": 300.0, "uncovered_bdt": 0.0, "fund_after_bdt": 700.0}
    assert group_fund_cover(300, 120.5) == {"cover_bdt": 120.5, "uncovered_bdt": 179.5, "fund_after_bdt": 0.0}
    with pytest.raises(ValueError):
        group_fund_cover(0, 10)


@pytest.fixture
def client(monkeypatch):
    clear_rate_limits()
    monkeypatch.setitem(os.environ, "TEST_BYPASS_AUTH", "true")
    return TestClient(app)


def test_endpoints(client):
    assert client.post("/api/kendra/savings-split", json={"amount_bdt": 50}).json()["group_fund_bdt"] == 10.0
    assert client.post("/api/kendra/savings-split", json={"amount_bdt": 1}).status_code == 400
    assert client.post("/api/kendra/loan-ceiling", json={"outcomes": ["ON_TIME"]}).json()["ceiling_bdt"] == 75000.0
    assert client.post("/api/kendra/loan-ceiling", json={"outcomes": ["X"]}).status_code == 400
    assert client.post("/api/kendra/group-fund-cover", json={"arrears_bdt": 10, "fund_balance_bdt": 4}).json()["cover_bdt"] == 4.0
