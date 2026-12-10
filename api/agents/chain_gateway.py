"""ChainGateway boundary and receipt-driven reconciliation (B4).

All chain behavior goes through a `ChainGateway`. Lead 1's AA worker implementation is wired at
integration; this branch ships only `OfflineSimulationGateway` (explicitly labelled OFFLINE_SIMULATION)
and test doubles. Durable state follows the evidence:

  operation       SETTLED / OFFLINE_SIMULATED   PENDING                    FAILED
  ESCROW          ACTIVE                        CHAIN_SETTLEMENT_PENDING   CHAIN_SETTLEMENT_FAILED
  REPAYMENT       REPAID                        CHAIN_SETTLEMENT_PENDING   CHAIN_SETTLEMENT_FAILED
  MONSOON_GRACE   GRACE_EXTENDED                CHAIN_SETTLEMENT_PENDING   ACTIVE (error recorded)

A pending submission keeps its hash; a retry queries by that hash and never resubmits blindly.
"""
from __future__ import annotations

import uuid
from typing import Any, Callable, Dict, Literal, Optional, Protocol, Sequence, Union

from api.core.persistence import (
    FacilityNotFoundError,
    FacilityValidationError,
    get_facility_ledger,
    update_facility_chain_state,
)
from api.core.schemas import FacilityTerms, TransactionResult

Operation = Literal["ESCROW", "REPAYMENT", "MONSOON_GRACE"]

_OUTCOME: Dict[str, Dict[str, str]] = {
    "ESCROW": {"CHAIN_SETTLED": "ACTIVE", "OFFLINE_SIMULATED": "ACTIVE", "CHAIN_SETTLEMENT_FAILED": "CHAIN_SETTLEMENT_FAILED"},
    "REPAYMENT": {"CHAIN_SETTLED": "REPAID", "OFFLINE_SIMULATED": "REPAID", "CHAIN_SETTLEMENT_FAILED": "CHAIN_SETTLEMENT_FAILED"},
    "MONSOON_GRACE": {"CHAIN_SETTLED": "GRACE_EXTENDED", "OFFLINE_SIMULATED": "GRACE_EXTENDED", "CHAIN_SETTLEMENT_FAILED": "ACTIVE"},
}
_DEFAULT_OPERATION = {"READY_FOR_CHAIN": "ESCROW", "OFFCHAIN_PAID": "REPAYMENT"}


class ChainGateway(Protocol):
    def execute_escrow(self, terms: FacilityTerms, quorum_signatures: Sequence[str]) -> TransactionResult: ...

    def repay_facility(self, facility_id: str, amount_minor: int) -> TransactionResult: ...

    def extend_monsoon_grace(self, facility_id: str, weather_attestation_hash: str) -> TransactionResult: ...

    def get_transaction(self, handle: str) -> TransactionResult: ...


class OfflineSimulationGateway:
    """No chain access: every operation is an explicitly labelled offline simulation, never evidence."""

    def _sim(self, op: str) -> TransactionResult:
        return TransactionResult(tx_mode="OFFLINE_SIMULATION", status="OFFLINE_SIMULATED",
                                 simulation_id=f"SIM-{op}-{uuid.uuid4().hex[:12].upper()}")

    def execute_escrow(self, terms: FacilityTerms, quorum_signatures: Sequence[str]) -> TransactionResult:
        return self._sim("ESCROW")

    def repay_facility(self, facility_id: str, amount_minor: int) -> TransactionResult:
        return self._sim("REPAY")

    def extend_monsoon_grace(self, facility_id: str, weather_attestation_hash: str) -> TransactionResult:
        return self._sim("GRACE")

    def get_transaction(self, handle: str) -> TransactionResult:
        raise LookupError("OfflineSimulationGateway produces no chain hashes to look up")


def _as_result(tx: Union[TransactionResult, Dict[str, Any]]) -> TransactionResult:
    return tx if isinstance(tx, TransactionResult) else TransactionResult(**tx)


def reconcile_chain_result(
    facility_id: str,
    tx_result: Union[TransactionResult, Dict[str, Any]],
    operation: Optional[Operation] = None,
) -> Dict[str, Any]:
    """Maps one TransactionResult onto the facility's durable state (see module table)."""
    ledger = get_facility_ledger(facility_id)
    if ledger is None:
        raise FacilityNotFoundError(f"FACILITY_NOT_FOUND: Facility '{facility_id}' does not exist.")
    operation = operation or ledger.get("chain_operation") or _DEFAULT_OPERATION.get(ledger["status"])
    if operation not in _OUTCOME:
        raise FacilityValidationError(f"UNKNOWN_CHAIN_OPERATION for '{facility_id}'", code="UNKNOWN_CHAIN_OPERATION")
    tx = _as_result(tx_result)
    status = "CHAIN_SETTLEMENT_PENDING" if tx.status == "CHAIN_SETTLEMENT_PENDING" else _OUTCOME[operation][tx.status]
    return update_facility_chain_state(facility_id, status, operation, tx.model_dump())


def submit_or_reconcile(
    facility_id: str,
    operation: Operation,
    gateway: ChainGateway,
    submit: Callable[[], TransactionResult],
) -> Dict[str, Any]:
    """Submits once; if this operation is already pending, queries the stored hash instead."""
    ledger = get_facility_ledger(facility_id)
    if ledger is None:
        raise FacilityNotFoundError(f"FACILITY_NOT_FOUND: Facility '{facility_id}' does not exist.")
    prior = ledger.get("tx_result")
    if ledger.get("chain_operation") == operation and ledger["status"] == "CHAIN_SETTLEMENT_PENDING" and prior:
        result = gateway.get_transaction(prior.get("userOpHash") or prior["tx_hash"])
    else:
        result = submit()
    return reconcile_chain_result(facility_id, result, operation)
