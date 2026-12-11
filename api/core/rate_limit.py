"""
api/core/rate_limit.py
Lightweight in-memory fixed-window rate limiter for KendraFi FastAPI endpoints.
Enforces per-IP, per-scope limits and emits HTTP 429 with Retry-After header.
"""

from __future__ import annotations

import os
import time
from typing import Callable, Dict, Tuple
from fastapi import HTTPException, Request, status

# In-memory fast-path cache for local runs & hermetic tests: key -> (window_start_epoch, count)
_RATE_LIMIT_STORE: Dict[str, Tuple[float, int]] = {}


def clear_rate_limits() -> None:
    """Resets all rate limit counters (memory + durable SQLite/backing table in tests)."""
    _RATE_LIMIT_STORE.clear()
    try:
        from api.core.persistence import clear_rate_limits_store
        clear_rate_limits_store()
    except Exception:
        pass


def get_client_ip(request: Request) -> str:
    """
    Extracts client IP address safely:
    - Trusts X-Real-IP / X-Vercel-Forwarded-For / X-Forwarded-For when arriving through a
      configured edge proxy or local test harness, normalizing multi-hop headers cleanly.
    """
    vercel_ip = request.headers.get("x-vercel-forwarded-for") or request.headers.get("x-real-ip")
    if vercel_ip:
        return vercel_ip.split(",")[0].strip() or "127.0.0.1"
    forwarded = request.headers.get("x-forwarded-for")
    if forwarded:
        # Take the leftmost hop presented by the edge/test proxy, stripping whitespace
        candidate = forwarded.split(",")[0].strip()
        if candidate:
            return candidate
    if request.client and request.client.host:
        return request.client.host
    return "127.0.0.1"


END_USER_HEADER = "x-kendra-end-user-ip"


async def _rate_limit_ip(request: Request) -> str:
    """The BFF names the visitor in X-Kendra-End-User-IP. Trust it only on a fresh, valid BFF HMAC; the header is
    not itself signed, but only the BFF secret holder can produce a valid signature inside the 30s window."""
    claimed = (request.headers.get(END_USER_HEADER) or "").strip()
    if claimed:
        from api.core.zerotrust_guard import get_hmac_secret, verify_hmac_signature, verify_timestamp_freshness

        ts = request.headers.get("X-ZeroTrust-Timestamp") or ""
        sig = request.headers.get("X-ZeroTrust-Signature") or ""
        try:
            if verify_timestamp_freshness(ts)[0] and verify_hmac_signature(get_hmac_secret(), ts, await request.body(), sig):
                return claimed[:64]
        except Exception:
            pass
    return get_client_ip(request)


def rate_limit(scope: str, limit: int, per_seconds: int = 60) -> Callable:
    """
    FastAPI dependency factory enforcing a fixed-window request count per client IP.
    Uses persistent/distributed storage when enabled (`KENDRA_DISTRIBUTED_RATE_LIMIT=1`
    or Supabase backend in production) so counters hold across serverless restarts.
    """
    async def dependency(request: Request) -> None:
        client_ip = await _rate_limit_ip(request)
        key = f"{scope}:{client_ip}"

        use_persistent = os.getenv("KENDRA_DISTRIBUTED_RATE_LIMIT", "").lower() in ("1", "true")
        if not use_persistent:
            try:
                from api.core.zerotrust_guard import is_production_runtime
                use_persistent = is_production_runtime()
            except Exception:
                use_persistent = False

        if use_persistent:
            from api.core.persistence import check_rate_limit_persistent
            allowed, retry_after = check_rate_limit_persistent(key, limit, per_seconds)
            if not allowed:
                raise HTTPException(
                    status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                    detail=f"Rate limit exceeded for scope '{scope}'. Max {limit} requests per {per_seconds}s. Retry after {retry_after}s.",
                    headers={"Retry-After": str(retry_after)},
                )
            return

        now = time.time()
        window_start, count = _RATE_LIMIT_STORE.get(key, (now, 0))

        if now - window_start >= per_seconds:
            _RATE_LIMIT_STORE[key] = (now, 1)
        else:
            if count >= limit:
                retry_after = max(1, int(per_seconds - (now - window_start)))
                raise HTTPException(
                    status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                    detail=f"Rate limit exceeded for scope '{scope}'. Max {limit} requests per {per_seconds}s. Retry after {retry_after}s.",
                    headers={"Retry-After": str(retry_after)},
                )
            _RATE_LIMIT_STORE[key] = (window_start, count + 1)

    return dependency
