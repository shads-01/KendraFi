"""Client for the Lead 1 ERC-4337 worker (worker/src/server.js).

The worker holds the agent session keys and the single serialized relayer; this module only sends
HMAC-signed requests (same format as api/core/zerotrust_guard.py) and never handles private keys.
Results follow TransactionResult v1.1 (tx_mode LIVE_AA_USEROP, status CHAIN_SETTLEMENT_*).
"""

from __future__ import annotations

import json
import os
import time
from typing import Any, Optional, Sequence
from urllib.parse import urlparse

import httpx

from api.core.zerotrust_guard import compute_hmac_signature

ALLOWED_ACTIONS = ("ORIGINATE", "REPAY")
DEFAULT_TIMEOUT_SECONDS = 50.0  # under Vercel's 60s maxDuration; the worker answers within its 40s receipt wait


class ChainOutcomeUnknown(RuntimeError):
    """The worker may have acted on the request: record no verdict; look the submission up by idempotency key."""

    def __init__(self, message: str, idempotency_key: Optional[str] = None):
        super().__init__(message)
        self.idempotency_key = idempotency_key


def _jsonable(value: Any) -> Any:
    """uint256 values travel as decimal strings so JSON never loses precision."""
    if isinstance(value, bool):
        return value
    if isinstance(value, int):
        return str(value)
    if isinstance(value, dict):
        return {k: _jsonable(v) for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [_jsonable(v) for v in value]
    return value


def _config(worker_url: Optional[str], secret: Optional[str]) -> tuple[str, str]:
    url = worker_url or os.getenv("AA_WORKER_URL")
    key = secret or os.getenv("WORKER_HMAC_SECRET")
    if not url:
        raise RuntimeError("AA_WORKER_URL is not configured")
    if not key:
        raise RuntimeError("WORKER_HMAC_SECRET is not configured")
    return url.rstrip("/"), key


def _error(message: str) -> dict:
    return {
        "tx_mode": "ONCHAIN_ERROR",
        "status": "CHAIN_SETTLEMENT_FAILED",
        "userOpHash": None,
        "tx_hash": None,
        "explorer_url": None,
        "simulation_id": None,
        "error": message,
    }


def _request(method: str, url: str, secret: str, body: str, client: Optional[httpx.Client],
             idempotency_key: Optional[str] = None) -> Optional[dict]:
    """POST: a worker refusal or a never-delivered request is a FAILED verdict; anything after delivery is unknown.
    GET (a lookup): never a verdict; errors raise ChainOutcomeUnknown and a 404 returns None."""
    timestamp = str(int(time.time()))
    signed = body if method == "POST" else urlparse(url).path  # lookups sign their path, so each is distinct
    headers = {
        "content-type": "application/json",
        "X-ZeroTrust-Timestamp": timestamp,
        "X-ZeroTrust-Signature": compute_hmac_signature(secret, timestamp, signed),
    }
    owned = client is None
    http = client or httpx.Client(timeout=DEFAULT_TIMEOUT_SECONDS)
    try:
        response = http.request(method, url, content=body.encode("utf-8"), headers=headers)
    except (httpx.ConnectError, httpx.ConnectTimeout) as exc:
        if method == "POST":
            return _error(f"AA_WORKER_UNREACHABLE: {exc}")  # never delivered, so nothing was submitted
        raise ChainOutcomeUnknown(f"AA_WORKER_UNREACHABLE: {exc}") from exc
    except httpx.HTTPError as exc:
        raise ChainOutcomeUnknown(f"AA_WORKER_OUTCOME_UNKNOWN: {exc}", idempotency_key) from exc
    finally:
        if owned:
            http.close()
    if method != "POST":
        if response.status_code == 404:
            return None
        if response.status_code >= 400 or response.status_code == 202:
            raise ChainOutcomeUnknown(f"AA_WORKER_LOOKUP_{response.status_code}: {response.text[:200]}")
    elif response.status_code >= 400:
        return _error(f"AA_WORKER_HTTP_{response.status_code}: {response.text[:200]}")
    return response.json()


def submit_userop(
    agent_id: str,
    action: str,
    terms: dict,
    amount: Optional[int],
    signature: Optional[Sequence[str]],
    *,
    worker_url: Optional[str] = None,
    secret: Optional[str] = None,
    client: Optional[httpx.Client] = None,
    idempotency_key: Optional[str] = None,
) -> dict:
    """Ask the worker to submit one allowlisted UserOperation from ``agent_id``'s smart account.

    ORIGINATE: ``terms`` is the FacilityTerms dict (chain_executor.build_facility_terms) and
    ``signature`` the four quorum signatures (borrower, then guarantors). REPAY: ``terms`` carries
    ``invoiceId`` and ``amount`` is the BDTc minor-unit amount.
    """
    if action not in ALLOWED_ACTIONS:
        raise ValueError("ACTION_NOT_ALLOWED")
    url, key = _config(worker_url, secret)
    if action == "ORIGINATE":
        if not signature or len(signature) != 4:
            raise ValueError("ORIGINATE_REQUIRES_4_SIGNATURES")
        args = {"terms": terms, "signatures": list(signature)}
    else:
        if amount is None or amount <= 0:
            raise ValueError("REPAY_REQUIRES_POSITIVE_AMOUNT")
        args = {"invoiceId": terms["invoiceId"], "amount": amount}
    request = {"agent_id": agent_id, "action": action, "args": _jsonable(args)}
    if idempotency_key:
        request["idempotency_key"] = idempotency_key
    body = json.dumps(request, separators=(",", ":"))
    return _request("POST", f"{url}/v1/userops", key, body, client, idempotency_key)


def reconcile_userop(
    user_op_hash: str,
    *,
    worker_url: Optional[str] = None,
    secret: Optional[str] = None,
    client: Optional[httpx.Client] = None,
) -> dict:
    """Look up a previously submitted UserOperation by hash; never resubmits."""
    url, key = _config(worker_url, secret)
    found = _request("GET", f"{url}/v1/userops/{user_op_hash}", key, "", client)
    if found is None:
        raise ChainOutcomeUnknown(f"AA_WORKER_UNKNOWN_USEROP: {user_op_hash}")
    return found


def lookup_submission(
    idempotency_key: str,
    *,
    worker_url: Optional[str] = None,
    secret: Optional[str] = None,
    client: Optional[httpx.Client] = None,
) -> Optional[dict]:
    """The worker's result for a submission whose outcome was unknown; None if it never received it."""
    url, key = _config(worker_url, secret)
    return _request("GET", f"{url}/v1/userops/by-key/{idempotency_key}", key, "", client)
