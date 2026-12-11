"""
api/core/risk_integration.py
Lead 3 adapter layer: maps risk/ZK results onto the frozen v1 contract-pack shapes
(``docs/superpowers/contracts/interface-v1.json``) so Lead 2 / integration can bind them
without re-deriving any math.

This module never produces chain, loan, or negotiation instructions. It describes risk
and cash economics only.
"""

from __future__ import annotations

import json
from typing import Any, Dict, List

from api.core.risk_engine import compute_utility_breakdown, money
from api.core.risk_models import RiskReport, UtilityBreakdown

TOKEN_DECIMALS = 18  # BDTc minor units (contract pack v1.1)


def bdt_to_minor(bdt: Any) -> int:
    """BDTc has 18 decimals; identical to the frozen utility reference."""
    return int(money(bdt) * 10**TOKEN_DECIMALS)


def canonical_json(obj: Any) -> str:
    """Sorted-key compact JSON — the exact byte string that is hashed on-chain."""
    return json.dumps(obj, sort_keys=True, separators=(",", ":"), ensure_ascii=False)


def risk_report_hash(report: Dict[str, Any]) -> str:
    """riskReportHash / zkProofHash convention: keccak256 of canonical_json(report)."""
    from web3 import Web3  # already a runtime dependency (api/requirements.txt)

    return "0x" + Web3.keccak(text=canonical_json(report)).hex().removeprefix("0x")


def utility_row(breakdown: UtilityBreakdown) -> Dict[str, float]:
    """UtilityBreakdown -> the five fixture keys (same names, no renaming)."""
    return breakdown.model_dump()


def peer_utility_row(
    agent_id: str,
    alpha_star: float,
    gross_repayment: float,
    tenor_days: int,
    peer_yield_apr_bps: int,
    pd: float,
    recovery_rate: float,
    volatility_cost_bdt: float,
    authorized_subsidy_bdt: float = 0.0,
) -> Dict[str, Any]:
    """
    One row of a peer-vote table: stake in BDT comes from ``guarantor_stakes`` ordering in
    Lead 2's CNP, so it is passed in as ``alpha_star * gross_repayment`` rounded to the paisa.
    ``authorized_subsidy_bdt`` is shown next to the utility, never inside it.
    """
    breakdown = compute_utility_breakdown(
        agent_id=agent_id,
        alpha=alpha_star,
        gross_repayment=gross_repayment,
        tenor_days=tenor_days,
        peer_yield_apr_bps=peer_yield_apr_bps,
        pd=pd,
        recovery_rate=recovery_rate,
        volatility_cost_bdt=volatility_cost_bdt,
        enforceable_benefit_bdt=0.0,
    )
    return {
        "agent_id": agent_id,
        "alpha_star": alpha_star,
        "stake_bdt": float(money(alpha_star * gross_repayment)),
        "utility": utility_row(breakdown),
        "authorized_subsidy_bdt": authorized_subsidy_bdt,
    }


def peer_utility_rows(rows: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """Convenience for a whole vote table; each row must carry the peer_utility_row kwargs."""
    return [peer_utility_row(**row) for row in rows]


def risk_report_row(report: RiskReport) -> Dict[str, Any]:
    """RiskReport -> interface-v1.json#RiskReport dict for the API envelope."""
    return report.model_dump()


def blocked_result(report: RiskReport, facility_id: str, principal_bdt: float = 45000.0) -> Dict[str, Any]:
    """
    Hold envelope for INSUFFICIENT_EVIDENCE / SYBIL_WASH_COLLUSION_HOLD.

    Deliberately empty: no CNP messages, no peer votes, no ZK proof, no transaction, no
    repayment obligation, no collateral release. A hold never creates downstream evidence.
    """
    return {
        "facility_id": facility_id,
        "status": report.status,
        "fsm_trace": ["IDLE_MONITORING", "INTENT_PERCEPTION", "DETERMINISTIC_AUDIT", report.status],
        "cnp_negotiation_log": [],
        "peer_votes": [],
        "zk_proof": None,
        "risk_report": risk_report_row(report),
        "principal_bdt": float(principal_bdt),
        "gross_repayment_bdt": 0.0,
        "net_supplier_payout_bdt": 0.0,
        "capital_stack_bdt": 0.0,
        "tx_result": None,
        "ledger": {"facility_id": facility_id, "status": report.status, "collateral_unlocked": False},
        "intercept_logs": [
            {
                "incident_id": f"risk-hold-{report.borrower_id}",
                "threat_tier": "TIER-2",
                "reason": report.status,
                "payload_digest": report.data_root_hex,
                "action_taken": "BLOCKED_AND_RECORDED",
            }
        ],
    }
