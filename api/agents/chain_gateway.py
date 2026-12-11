"""ChainGateway boundary and receipt-driven reconciliation (B4).

All chain behavior goes through a `ChainGateway`: `AAWorkerGateway` (Lead 1's ERC-4337 worker for
ORIGINATE/REPAY UserOps, the single serialized relayer for monsoon grace) when the worker is configured,
otherwise `OfflineSimulationGateway` (explicitly labelled OFFLINE_SIMULATION). Durable state follows the evidence:

  operation       SETTLED / OFFLINE_SIMULATED   PENDING                    FAILED
  ESCROW          ACTIVE                        CHAIN_SETTLEMENT_PENDING   CHAIN_SETTLEMENT_FAILED
  REPAYMENT       REPAID                        CHAIN_SETTLEMENT_PENDING   prior status (error recorded)
  MONSOON_GRACE   GRACE_EXTENDED                CHAIN_SETTLEMENT_PENDING   prior status (error recorded)
  DEFAULT         DEFAULTED                     CHAIN_SETTLEMENT_PENDING   prior status (error recorded)

A failed follow-on operation never locks a live facility: it stays payable in its prior status. A pending
submission keeps its hash; a retry queries by that hash and never resubmits blindly. When the worker may have
acted but did not answer, no verdict is recorded: the facility keeps its status with `outcome_unknown` and the
submission's idempotency key, and `reconcile_pending` looks it up. The origination receipt is kept under
`tx_result.origination` through later operations.
"""
from __future__ import annotations

import os
import uuid
from typing import Any, Callable, Dict, Literal, Optional, Protocol, Sequence, Union

from api.core.persistence import (
    FacilityNotFoundError,
    FacilityValidationError,
    get_facility_ledger,
    update_facility_chain_state,
)
from api.core import aa_worker
from api.core.chain_executor import build_facility_terms, to_bytes32
from api.core.schemas import FacilityTerms, TransactionResult

Operation = Literal["ESCROW", "REPAYMENT", "MONSOON_GRACE", "DEFAULT"]

_OUTCOME: Dict[str, Dict[str, str]] = {
    "ESCROW": {"CHAIN_SETTLED": "ACTIVE", "OFFLINE_SIMULATED": "ACTIVE", "CHAIN_SETTLEMENT_FAILED": "CHAIN_SETTLEMENT_FAILED"},
    "REPAYMENT": {"CHAIN_SETTLED": "REPAID", "OFFLINE_SIMULATED": "REPAID", "CHAIN_SETTLEMENT_FAILED": "CHAIN_SETTLEMENT_FAILED"},
    "MONSOON_GRACE": {"CHAIN_SETTLED": "GRACE_EXTENDED", "OFFLINE_SIMULATED": "GRACE_EXTENDED", "CHAIN_SETTLEMENT_FAILED": "ACTIVE"},
    "DEFAULT": {"CHAIN_SETTLED": "DEFAULTED", "OFFLINE_SIMULATED": "DEFAULTED", "CHAIN_SETTLEMENT_FAILED": "CHAIN_SETTLEMENT_FAILED"},
}
_DEFAULT_OPERATION = {"READY_FOR_CHAIN": "ESCROW", "OFFCHAIN_PAID": "REPAYMENT"}


class ChainGateway(Protocol):
    def execute_escrow(self, terms: FacilityTerms, quorum_signatures: Sequence[str]) -> TransactionResult: ...

    def repay_facility(self, facility_id: str, amount_minor: int) -> TransactionResult: ...

    def extend_monsoon_grace(self, facility_id: str, weather_attestation_hash: str) -> TransactionResult: ...

    def liquidate_default(self, facility_id: str) -> TransactionResult: ...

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

    def liquidate_default(self, facility_id: str) -> TransactionResult:
        return self._sim("DEFAULT")

    def get_transaction(self, handle: str) -> TransactionResult:
        raise LookupError("OfflineSimulationGateway produces no chain hashes to look up")


def chain_terms(terms: FacilityTerms) -> Dict[str, Any]:
    """Lead 2 FacilityTerms -> Lead 1's camelCase struct (bytes32 as bytes): exactly what KendraEscrow hashes."""
    return build_facility_terms(
        invoice_id=terms.invoice_id, borrower=terms.borrower, supplier=terms.supplier, funder=terms.funder,
        principal=terms.principal, gross_repayment=terms.gross_repayment, tenor_days=terms.tenor_days,
        guarantors=list(terms.guarantors), guarantor_stakes=list(terms.guarantor_stakes), grace_days=terms.grace_days,
        peer_yield_apr_bps=terms.peer_yield_apr_bps, deadline=terms.deadline, risk_report_hash=terms.risk_report_hash,
        zk_proof_hash=terms.zk_proof_hash, model_version=terms.model_version,
    )


def _failed(error: str) -> TransactionResult:
    return TransactionResult(tx_mode="ONCHAIN_ERROR", status="CHAIN_SETTLEMENT_FAILED", error=error)


class AAWorkerGateway:
    """Live chain path: agent UserOps through Lead 1's worker, monsoon grace through the serialized relayer.

    The worker holds the agent session keys; this side only sends HMAC-signed requests. There is no offline or
    replay fallback here: anything short of a live submission is reported as ONCHAIN_ERROR.
    """

    def __init__(self, policies=None, relayer=None, worker_url: Optional[str] = None, secret: Optional[str] = None,
                 client=None):
        from api.agents.policy import load_agent_policies

        self.policies = policies if policies is not None else load_agent_policies()
        self._relayer = relayer
        self._worker = {"worker_url": worker_url, "secret": secret, "client": client}

    def _agent_for(self, address: str) -> str:
        for agent_id, policy in self.policies.items():
            if policy.account_address.lower() == address.lower():
                return agent_id
        raise LookupError(f"UNKNOWN_AGENT_ACCOUNT: {address}")

    def execute_escrow(self, terms: FacilityTerms, quorum_signatures: Sequence[str]) -> TransactionResult:
        wire = {k: "0x" + v.hex() if isinstance(v, bytes) else v for k, v in chain_terms(terms).items()}
        return _as_result(aa_worker.submit_userop(  # KendraEscrow requires msg.sender == terms.borrower
            self._agent_for(terms.borrower), "ORIGINATE", wire, None, list(quorum_signatures),
            idempotency_key=uuid.uuid4().hex, **self._worker))

    def repay_facility(self, facility_id: str, amount_minor: int) -> TransactionResult:
        ledger = get_facility_ledger(facility_id)
        if ledger is None:
            raise FacilityNotFoundError(f"FACILITY_NOT_FOUND: Facility '{facility_id}' does not exist.")
        invoice = "0x" + to_bytes32(facility_id).hex()
        return _as_result(aa_worker.submit_userop(
            ledger["borrower_agent_id"], "REPAY", {"invoiceId": invoice}, int(amount_minor), None,
            idempotency_key=uuid.uuid4().hex, **self._worker))

    def _via_relayer(self, action: str, call: Callable[[Any], Dict[str, Any]]) -> TransactionResult:
        relayer = self._relayer
        if relayer is None:
            from api.core.chain_executor import KendraChainRelayer

            relayer = self._relayer = KendraChainRelayer(allow_offline_replay=False)
        if not relayer.can_broadcast_live():
            return _failed(f"RELAYER_NOT_LIVE: no deployed escrow, RPC, or relayer key; {action} was not submitted")
        res = call(relayer)
        if res.get("tx_mode") == "LIVE_RPC_BROADCAST" and res.get("status") == "SUCCESS":
            return TransactionResult(tx_mode="LIVE_RPC_BROADCAST", status="CHAIN_SETTLED", tx_hash=res["tx_hash"],
                                     explorer_url=res.get("explorer_url"))
        return _failed(str(res.get("error") or f"RELAYER_{action.upper()}_FAILED"))

    def extend_monsoon_grace(self, facility_id: str, weather_attestation_hash: str) -> TransactionResult:
        return self._via_relayer("grace", lambda r: r.execute_onchain_monsoon_grace(facility_id, weather_attestation_hash))

    def liquidate_default(self, facility_id: str) -> TransactionResult:
        # liquidateDefault is permissionless after dueAt + graceDays; the serialized relayer sends it.
        return self._via_relayer("liquidation", lambda r: r.execute_onchain_default_liquidation(facility_id))

    def get_transaction(self, handle: str) -> TransactionResult:
        return _as_result(aa_worker.reconcile_userop(handle, **self._worker))

    def lookup_submission(self, idempotency_key: str) -> Optional[TransactionResult]:
        found = aa_worker.lookup_submission(idempotency_key, **self._worker)
        return None if found is None else _as_result(found)


def select_chain_gateway(policies=None) -> "ChainGateway":
    """The worker-backed gateway when AA_WORKER_URL and WORKER_HMAC_SECRET are set; otherwise offline simulation."""
    if os.getenv("AA_WORKER_URL", "").strip() and os.getenv("WORKER_HMAC_SECRET", "").strip():
        return AAWorkerGateway(policies=policies)
    return OfflineSimulationGateway()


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
    record = _chain_record(ledger, operation, tx.model_dump())
    status = "CHAIN_SETTLEMENT_PENDING" if tx.status == "CHAIN_SETTLEMENT_PENDING" else _OUTCOME[operation][tx.status]
    if tx.status == "CHAIN_SETTLEMENT_FAILED" and operation != "ESCROW" and record.get("resume_status"):
        status = record["resume_status"]
    return update_facility_chain_state(facility_id, status, operation, record)


def _chain_record(ledger: Dict[str, Any], operation: str, tx: Dict[str, Any]) -> Dict[str, Any]:
    """The stored chain evidence: this transaction, the status it resumes on failure, and the origination receipt."""
    prior = ledger.get("tx_result") or {}
    resume = prior.get("resume_status") if ledger["status"] == "CHAIN_SETTLEMENT_PENDING" else ledger["status"]
    origination = prior.get("origination")
    if origination is None and operation != "ESCROW" and ledger.get("chain_operation") == "ESCROW" and not prior.get("outcome_unknown"):
        origination = {k: v for k, v in prior.items() if k not in ("origination", "resume_status")} or None
    return {**tx, "resume_status": resume, **({"origination": origination} if origination else {})}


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
    pending = ledger.get("chain_operation") == operation and ledger["status"] == "CHAIN_SETTLEMENT_PENDING" and prior
    try:
        result = gateway.get_transaction(prior.get("userOpHash") or prior["tx_hash"]) if pending else submit()
    except aa_worker.ChainOutcomeUnknown as exc:
        if pending:
            return ledger  # a failed lookup is not a chain verdict
        unknown = {"outcome_unknown": True, "idempotency_key": exc.idempotency_key, "error": str(exc)}
        return update_facility_chain_state(facility_id, ledger["status"], operation, _chain_record(ledger, operation, unknown))
    return reconcile_chain_result(facility_id, result, operation)
