"""ADR-0008 FastAPI endpoints: rate-quote and clear-bids are validated pure functions behind the HMAC gateway."""
import os

import pytest
from fastapi.testclient import TestClient

from api.core.rate_limit import clear_rate_limits
from api.index import app
from tests.test_peer_bidding_engine import _statement


@pytest.fixture
def client(monkeypatch):
    clear_rate_limits()
    monkeypatch.setitem(os.environ, "TEST_BYPASS_AUTH", "true")
    with TestClient(app) as c:
        yield c


def test_rate_quote_returns_an_explained_rate(client):
    res = client.post("/api/kendra/rate-quote", json={
        "borrower_statement": _statement(), "amount_bdt": 10000, "tenor_days": 30, "supplier_id": "SUP-MEGHNA"})
    assert res.status_code == 200
    body = res.json()
    assert body["eligible"] is True and body["total_rate_bps"] == 400 and body["version"] == "rate-table/1.2"


def test_rate_quote_validates_amount_and_supplier(client):
    base = {"borrower_statement": _statement(), "amount_bdt": 10000, "tenor_days": 30, "supplier_id": "SUP-MEGHNA"}
    assert client.post("/api/kendra/rate-quote", json={**base, "amount_bdt": 10}).status_code == 400
    assert client.post("/api/kendra/rate-quote", json={**base, "supplier_id": "bad id"}).status_code == 400


def test_clear_bids_locks_the_worked_example(client):
    bids = [{"bid_id": g, "guarantor_id": g, "share_bps": s, "rate_bps": r, "placed_at": i}
            for i, (g, s, r) in enumerate([("X", 6000, 350), ("Y", 2500, 600), ("Z", 1500, 800)])]
    res = client.post("/api/kendra/clear-bids", json={"amount_bdt": 10000, "total_rate_bps": 500, "round": 1, "bids": bids})
    assert res.status_code == 200
    assert res.json()["status"] == "LOCKED" and res.json()["weighted_rate_bps"] == 480


def test_clear_bids_refuses_a_share_over_the_cap(client):
    bids = [{"bid_id": "X", "guarantor_id": "X", "share_bps": 7000, "rate_bps": 300, "placed_at": 0}]
    res = client.post("/api/kendra/clear-bids", json={"amount_bdt": 10000, "total_rate_bps": 500, "round": 1, "bids": bids})
    assert res.status_code == 400 and res.json()["error"]["reason"] == "BID_INVALID"


def test_endpoints_need_the_hmac_gateway(monkeypatch):
    clear_rate_limits()
    monkeypatch.setitem(os.environ, "TEST_BYPASS_AUTH", "false")
    with TestClient(app) as c:
        res = c.post("/api/kendra/clear-bids", json={"amount_bdt": 10000, "total_rate_bps": 500, "round": 1, "bids": []})
    assert res.status_code == 401
