"""Python client for the Lead 1 AA worker (api/core/aa_worker.py)."""

import json

import httpx
import pytest

from api.core import aa_worker
from api.core.zerotrust_guard import compute_hmac_signature

SECRET = "kendrafi-test-secret"


def test_hmac_vector_matches_worker():
    # Same vector asserted in tests/aa/server.test.ts against the Node worker.
    assert (
        compute_hmac_signature(SECRET, "1767000000", '{"a":1}')
        == "f92111ddbdec5d414c2f7c92bb5d561a057fe97a6ab55d01ac29beda5670784b"
    )


def _client(handler):
    return httpx.Client(transport=httpx.MockTransport(handler))


def test_submit_userop_signs_body_and_returns_worker_result(monkeypatch):
    monkeypatch.setattr(aa_worker.time, "time", lambda: 1767000000)
    seen = {}

    def handler(request: httpx.Request):
        seen["url"] = str(request.url)
        seen["body"] = request.content.decode()
        seen["ts"] = request.headers["X-ZeroTrust-Timestamp"]
        seen["sig"] = request.headers["X-ZeroTrust-Signature"]
        return httpx.Response(
            202, json={"tx_mode": "LIVE_AA_USEROP", "status": "CHAIN_SETTLEMENT_PENDING", "userOpHash": "0x" + "aa" * 32}
        )

    terms = {"invoiceId": "0x" + "11" * 32, "principal": 45000 * 10**18}
    result = aa_worker.submit_userop(
        "AGT-01", "ORIGINATE", terms, None, ["0x01", "0x02", "0x03", "0x04"],
        worker_url="http://worker:8787", secret=SECRET, client=_client(handler),
    )

    assert result["status"] == "CHAIN_SETTLEMENT_PENDING"
    assert seen["url"] == "http://worker:8787/v1/userops"
    assert seen["ts"] == "1767000000"
    assert seen["sig"] == compute_hmac_signature(SECRET, "1767000000", seen["body"])
    body = json.loads(seen["body"])
    assert body["agent_id"] == "AGT-01" and body["action"] == "ORIGINATE"
    # uint256 values travel as decimal strings so JSON never loses precision.
    assert body["args"]["terms"]["principal"] == str(45000 * 10**18)
    assert body["args"]["signatures"] == ["0x01", "0x02", "0x03", "0x04"]


def test_repay_payload_shape():
    seen = {}

    def handler(request):
        seen["body"] = json.loads(request.content)
        return httpx.Response(202, json={"status": "CHAIN_SETTLEMENT_PENDING"})

    aa_worker.submit_userop(
        "AGT-01", "REPAY", {"invoiceId": "0x" + "11" * 32}, 5, None,
        worker_url="http://w", secret=SECRET, client=_client(handler),
    )
    assert seen["body"]["args"] == {"invoiceId": "0x" + "11" * 32, "amount": "5"}


def test_rejects_unallowlisted_action_before_any_request():
    def handler(request):  # pragma: no cover - must not be reached
        raise AssertionError("request sent")

    with pytest.raises(ValueError, match="ACTION_NOT_ALLOWED"):
        aa_worker.submit_userop("AGT-01", "WITHDRAW_COLLATERAL", {}, 1, None,
                                worker_url="http://w", secret=SECRET, client=_client(handler))


def test_missing_configuration_fails_closed(monkeypatch):
    monkeypatch.delenv("AA_WORKER_URL", raising=False)
    monkeypatch.delenv("WORKER_HMAC_SECRET", raising=False)
    with pytest.raises(RuntimeError, match="AA_WORKER_URL"):
        aa_worker.submit_userop("AGT-01", "REPAY", {"invoiceId": "0x01"}, 1, None)


def test_worker_error_is_onchain_error_not_success():
    def handler(request):
        return httpx.Response(401, json={"error": "BAD_SIGNATURE"})

    result = aa_worker.submit_userop("AGT-01", "REPAY", {"invoiceId": "0x01"}, 1, None,
                                     worker_url="http://w", secret=SECRET, client=_client(handler))
    assert result["tx_mode"] == "ONCHAIN_ERROR"
    assert result["status"] == "CHAIN_SETTLEMENT_FAILED"
    assert "401" in result["error"]


def test_reconcile_userop_signs_its_path():
    # Review I1: an empty-body signature was identical for every lookup in one second (worker replay cache -> 401).
    seen = {}

    def handler(request):
        seen["path"] = request.url.path
        seen["sig"] = request.headers["X-ZeroTrust-Signature"]
        seen["ts"] = request.headers["X-ZeroTrust-Timestamp"]
        return httpx.Response(200, json={"status": "CHAIN_SETTLED"})

    h = "0x" + "bb" * 32
    assert aa_worker.reconcile_userop(h, worker_url="http://w", secret=SECRET,
                                      client=_client(handler))["status"] == "CHAIN_SETTLED"
    assert seen["path"] == f"/v1/userops/{h}"
    assert seen["sig"] == compute_hmac_signature(SECRET, seen["ts"], f"/v1/userops/{h}")
