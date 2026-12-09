# -*- coding: utf-8 -*-
"""
MFS provider abstraction (B5).

A provider turns an inbound callback into a verified receipt. Only SimulatedMFSProvider exists: it
checks the KendraFi HMAC scheme in mfs_security and is explicitly simulated. A real bKash / Nagad
provider implements the same Protocol once merchant credentials exist (see integration/lead-2-handoff.md);
no fake bKash provider is built here.
"""
from __future__ import annotations

from typing import Optional, Protocol, Tuple, runtime_checkable

from api.core.mfs_security import verify_mfs_provider_signature


@runtime_checkable
class MFSProvider(Protocol):
    simulated: bool

    def verify_receipt(
        self,
        provider: str,
        provider_tx_id: str,
        facility_id: str,
        amount_bdt: float,
        signature: Optional[str],
        timestamp: Optional[str],
    ) -> Tuple[bool, str]:
        """Returns (valid, error_code). Must reject expired, unsigned, wrongly signed, or tampered receipts."""
        ...


class SimulatedMFSProvider:
    """Simulated provider: HMAC-SHA256 receipts with a 300 s replay window. Not a bKash integration."""

    simulated = True

    def verify_receipt(self, provider, provider_tx_id, facility_id, amount_bdt, signature, timestamp):
        return verify_mfs_provider_signature(
            provider=provider,
            provider_tx_id=provider_tx_id,
            facility_id=facility_id,
            amount_bdt=amount_bdt,
            signature=signature,
            timestamp=timestamp,
        )
