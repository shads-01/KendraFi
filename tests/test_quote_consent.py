"""Quote + owner consent (useImplement.md §5.3.3-5.3.4, audit G7)."""
import json
import os

import pytest
from fastapi.testclient import TestClient

from api.core import quote as quote_mod
from api.core.persistence import clear_state_for_tests
from api.core.rate_limit import clear_rate_limits
from api.core.syndicate_fsm import SyndicateFSMRunner
from api.index import app
from tests.agents.support import install_dev_agent_keys, ref_utility

SAFE = "মেঘনা রাইস থেকে ২৫,০০০ টাকার চাল ১৫ দিনের জন্য নিব"
OVER_LIMIT = "ইসলামপুর থেকে ২,৫০,০০০ টাকার কাপড় ৩০ দিনের জন্য চাই"


@pytest.fixture
def client(tmp_path, monkeypatch):
    import api.index

    monkeypatch.setenv("KENDRA_STATE_DB_PATH", str(tmp_path / "quote.db"))
    install_dev_agent_keys(monkeypatch)
    clear_state_for_tests()
    clear_rate_limits()
    monkeypatch.setattr(api.index, "runner", SyndicateFSMRunner(utility_fn=ref_utility))
    os.environ["TEST_BYPASS_AUTH"] = "true"
    with TestClient(app) as c:
        yield c
    clear_state_for_tests()


def _quote(client, text=SAFE):
    res = client.post("/api/kendra/quote", json={"custom_text": text, "borrower_agent_id": "AGT-01"})
    assert res.status_code == 200, res.text
    return res.json()


def test_quote_shows_only_this_requests_terms_and_creates_nothing(client):
    q = _quote(client)
    assert q["status"] == "QUOTED"
    terms = q["quote"]["terms"]
    assert (terms["principal_bdt"], terms["tenor_days"], terms["supplier_id"]) == (25000.0, 15, "MEGHNA-01")
    assert terms["gross_repayment_bdt"] != 45462.33  # never the canonical fixture
    assert q["quote"]["expires_at"] - q["quote"]["issued_at"] == quote_mod.QUOTE_TTL_SEC
    assert client.get("/api/kendra/ledger").json()["facilities"] == []


def test_consented_quote_executes_exactly_once_with_quoted_terms(client):
    q = _quote(client)
    body = {"scenario": "CUSTOM_LIVE", "quote": q["quote"], "quote_hash": q["quote_hash"]}
    res = client.post("/api/kendra/execute", json=body)
    assert res.status_code == 200, res.text
    data = res.json()
    assert data["facility_id"] == quote_mod.facility_id_for(q["quote_hash"])
    assert data["consent"]["quote_hash"] == q["quote_hash"]
    assert data["principal_bdt"] == 25000.0 and data["gross_repayment_bdt"] == q["quote"]["terms"]["gross_repayment_bdt"]
    assert data["ledger"]["schedule"]["next_due_bdt"] > 0  # the pay button reads this, never a client division
    again = client.post("/api/kendra/execute", json=body)
    assert again.status_code == 409 and "QUOTE_ALREADY_USED" in again.text


def test_edited_quote_is_refused_before_anything_runs(client):
    q = _quote(client)
    edited = {**q["quote"], "terms": {**q["quote"]["terms"], "principal_bdt": 250000.0}}
    res = client.post("/api/kendra/execute", json={"scenario": "CUSTOM_LIVE", "quote": edited, "quote_hash": q["quote_hash"]})
    assert res.status_code == 400 and "QUOTE_SIGNATURE_INVALID" in res.text
    assert client.get("/api/kendra/ledger").json()["facilities"] == []


def test_expired_quote_is_refused(client, monkeypatch):
    q = _quote(client)
    real_time = quote_mod.time.time
    monkeypatch.setattr(quote_mod.time, "time", lambda: real_time() + quote_mod.QUOTE_TTL_SEC + 1)
    res = client.post("/api/kendra/execute", json={"scenario": "CUSTOM_LIVE", **{k: q[k] for k in ("quote", "quote_hash")}})
    assert res.status_code == 409 and "QUOTE_EXPIRED" in res.text


def test_held_request_gets_its_reason_and_no_quote(client):
    q = _quote(client, OVER_LIMIT)
    assert q["status"] == "BLOCKED_ADVERSARIAL" and q["block_reason"].startswith("TIER2_INSUFFICIENT_DSCR")
    assert "quote_hash" not in q


def test_signature_survives_a_javascript_json_round_trip(client):
    """The browser re-serialises 25000.0 as 25000; that must not invalidate the owner's quote."""
    q = _quote(client)
    as_js = json.loads(json.dumps(q["quote"]).replace(".0,", ",").replace(".0}", "}"))
    assert as_js["terms"]["principal_bdt"] == 25000 and isinstance(as_js["terms"]["principal_bdt"], int)
    res = client.post("/api/kendra/execute", json={"scenario": "CUSTOM_LIVE", "quote": as_js, "quote_hash": q["quote_hash"]})
    assert res.status_code == 200, res.text
