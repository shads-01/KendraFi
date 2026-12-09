"""
api/core/risk_models.py
Lead 3 owned result models. Kept out of ``api/core/schemas.py`` (Lead 2 owns that file);
integration re-exports these through the API schemas as needed.
"""

from pydantic import BaseModel, ConfigDict, Field


class UtilityBreakdown(BaseModel):
    """Cash economics of one guarantee stake. Mirrors interface-v1.json#UtilityBreakdown."""

    model_config = ConfigDict(frozen=True)

    cash_yield_bdt: float = Field(..., description="Peer yield on the gross-repayment stake")
    expected_loss_bdt: float = Field(..., description="PD x LGD x stake")
    volatility_cost_bdt: float = Field(..., description="Declared CV/collateral risk charge")
    enforceable_benefit_bdt: float = Field(default=0.0, description="Only explicitly enforceable benefits")
    expected_cash_utility_bdt: float = Field(..., description="cash - loss - vol + benefit")
