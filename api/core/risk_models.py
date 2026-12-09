"""
api/core/risk_models.py
Lead 3 owned result models. Kept out of ``api/core/schemas.py`` (Lead 2 owns that file);
integration re-exports these through the API schemas as needed.
"""

from typing import Dict, Literal, Optional

from pydantic import BaseModel, ConfigDict, Field


class InsufficientEvidenceError(Exception):
    """Raised when a risk/ZK step is asked to act on evidence it cannot trust (fail closed)."""


class UtilityBreakdown(BaseModel):
    """Cash economics of one guarantee stake. Mirrors interface-v1.json#UtilityBreakdown."""

    model_config = ConfigDict(frozen=True)

    cash_yield_bdt: float = Field(..., description="Peer yield on the gross-repayment stake")
    expected_loss_bdt: float = Field(..., description="PD x LGD x stake")
    volatility_cost_bdt: float = Field(..., description="Declared CV/collateral risk charge")
    enforceable_benefit_bdt: float = Field(default=0.0, description="Only explicitly enforceable benefits")
    expected_cash_utility_bdt: float = Field(..., description="cash - loss - vol + benefit")


class RiskReport(BaseModel):
    """
    Underwriting result bound to the exact evidence that produced it.
    Mirrors interface-v1.json#RiskReport. ``dscr`` is null whenever the report is not VERIFIED.
    """

    model_config = ConfigDict(frozen=True)

    borrower_id: str = Field(..., description="AGT-01..AGT-05")
    status: Literal["VERIFIED", "INSUFFICIENT_EVIDENCE", "SYBIL_WASH_COLLUSION_HOLD"] = Field(
        ..., description="Evidence/quality status of this report"
    )
    dscr: Optional[float] = Field(None, description="ACT/365 DSCR, null when evidence is insufficient")
    gross_repayment_bdt: Optional[float] = Field(None, description="ACT/365 obligation for the requested tenor")
    projected_net_cashflow_bdt: Optional[float] = Field(None, description="Downside-adjusted projection")
    entropy_metrics: Dict[str, float] = Field(default_factory=dict, description="Collusion anomaly metrics")
    data_root_hex: str = Field(..., description="0x + keccak256 of the evidence actually used")
    model_version: str = Field(..., description="risk engine version bound into ZK proofs")
    evidence_timestamp: int = Field(..., description="Newest evidence instant used, epoch seconds")

