# -*- coding: utf-8 -*-
"""
KendraFi External MFS Provider Webhook Cryptographic Verifier
==============================================================
Enforces per-provider HMAC-SHA256 webhook signatures and anti-replay timestamps for
bKash / Nagad / Rocket callbacks so external actors cannot spoof or replay credit sweeps.
"""

from __future__ import annotations

import hashlib
import hmac
import os
import time
from typing import Optional, Tuple
from api.core.zerotrust_guard import is_production_runtime

DEFAULT_DEV_MFS_SECRET = "kendra-dev-mfs-webhook-secret-2026"
MAX_MFS_WEBHOOK_SKEW_SECONDS = 300


def get_mfs_provider_secret(provider: str) -> Optional[str]:
    clean = (provider or "BKASH").strip().upper()
    specific = os.getenv(f"MFS_{clean}_WEBHOOK_SECRET", "").strip()
    if specific:
        return specific
    shared = os.getenv("MFS_WEBHOOK_SECRET", "").strip()
    if shared:
        return shared
    if is_production_runtime():
        return None
    return DEFAULT_DEV_MFS_SECRET


def build_mfs_canonical_message(
    provider: str,
    provider_tx_id: str,
    facility_id: str,
    amount_bdt: float,
    timestamp: str,
) -> str:
    return (
        f"{timestamp.strip()}.{provider.strip().upper()}."
        f"{provider_tx_id.strip().upper()}.{facility_id.strip()}.{float(amount_bdt):.2f}"
    )


def compute_mfs_provider_signature(
    provider: str,
    provider_tx_id: str,
    facility_id: str,
    amount_bdt: float,
    timestamp: str,
    secret: Optional[str] = None,
) -> str:
    resolved_secret = secret or get_mfs_provider_secret(provider)
    if not resolved_secret:
        raise RuntimeError(f"Missing MFS webhook secret for provider {provider}")
    msg = build_mfs_canonical_message(provider, provider_tx_id, facility_id, amount_bdt, timestamp)
    return hmac.new(resolved_secret.encode("utf-8"), msg.encode("utf-8"), hashlib.sha256).hexdigest()


def verify_mfs_provider_signature(
    provider: str,
    provider_tx_id: str,
    facility_id: str,
    amount_bdt: float,
    signature: Optional[str],
    timestamp: Optional[str],
    max_skew_seconds: int = MAX_MFS_WEBHOOK_SKEW_SECONDS,
) -> Tuple[bool, str]:
    secret = get_mfs_provider_secret(provider)
    if not secret:
        return False, "MFS_PROVIDER_SECRET_UNCONFIGURED"
    if not signature or not timestamp:
        return False, "MFS_PROVIDER_SIGNATURE_MISSING"

    try:
        ts_float = float(timestamp.strip())
    except ValueError:
        return False, "MFS_PROVIDER_TIMESTAMP_INVALID"

    now = time.time()
    if abs(now - ts_float) > max_skew_seconds:
        return False, "MFS_PROVIDER_TIMESTAMP_EXPIRED"

    expected = compute_mfs_provider_signature(
        provider=provider,
        provider_tx_id=provider_tx_id,
        facility_id=facility_id,
        amount_bdt=amount_bdt,
        timestamp=timestamp,
        secret=secret,
    )
    if not hmac.compare_digest(expected, signature.strip().lower()):
        return False, "MFS_PROVIDER_SIGNATURE_MISMATCH"

    return True, "OK"
