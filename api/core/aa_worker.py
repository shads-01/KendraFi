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

import httpx

from api.core.zerotrust_guard import compute_hmac_signature

ALLOWED_ACTIONS = ("ORIGINATE", "REPAY")
DEFAULT_TIMEOUT_SECONDS = 90.0  # worker waits up to 60s for a receipt before returning PENDING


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


def _request(method: str, url: str, secret: str, body: str, client: Optional[httpx.Client]) -> dict:
    timestamp = str(int(time.time()))
    headers = {
        "content-type": "application/json",
        "X-ZeroTrust-Timestamp": timestamp,
        "X-ZeroTrust-Signature": compute_hmac_signature(secret, timestamp, body),
    }
    owned = client is None
    http = client or httpx.Client(timeout=DEFAULT_TIMEOUT_SECONDS)
    try:
        response = http.request(method, url, content=body.encode("utf-8"), headers=headers)
    except httpx.HTTPError as exc:
        return _error(f"AA_WORKER_UNREACHABLE: {exc}")
    finally:
        if owned:
            http.close()
    if response.status_code >= 400:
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
    body = json.dumps({"agent_id": agent_id, "action": action, "args": _jsonable(args)}, separators=(",", ":"))
    return _request("POST", f"{url}/v1/userops", key, body, client)


def reconcile_userop(
    user_op_hash: str,
    *,
    worker_url: Optional[str] = None,
    secret: Optional[str] = None,
    client: Optional[httpx.Client] = None,
) -> dict:
    """Look up a previously submitted UserOperation by hash; never resubmits."""
    url, key = _config(worker_url, secret)
    return _request("GET", f"{url}/v1/userops/{user_op_hash}", key, "", client)
