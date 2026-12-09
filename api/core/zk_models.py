"""
api/core/zk_models.py
Lead 3 owned ZK context models. ``ZKCommitmentProof``/``BitRangeProof`` stay in
``api/core/schemas.py`` (Lead 2 owns it); this module adds the binding layer that makes a
proof valid only for one facility/data-root/model/unit-scale tuple.
"""

from pydantic import BaseModel, ConfigDict, Field

from api.core.risk_integration import risk_report_hash
from api.core.schemas import ZKCommitmentProof


class ZKContext(BaseModel):
    """Everything a solvency proof is bound to. Any change invalidates verification."""

    model_config = ConfigDict(frozen=True)

    facility_id: str = Field(..., description="Facility this proof was created for")
    borrower_id: str = Field(..., description="AGT-01..AGT-05")
    data_root_hex: str = Field(..., description="RiskReport data root the proof commits to")
    model_version: str = Field(..., description="Risk engine version that produced the projection")
    solvency_floor_t: int = Field(..., ge=0, description="1.25x coverage floor in scaled units")
    unit_scale: int = Field(default=1, ge=1, description="BDT per scaled unit used by the proof")
    evidence_timestamp: int = Field(..., description="Newest evidence instant, epoch seconds")

    def context_hash(self) -> str:
        """keccak256 of canonical JSON — the same hashing convention as riskReportHash."""
        return risk_report_hash(self.model_dump())


class ContextBoundZKProof(ZKCommitmentProof):
    """
    ZKCommitmentProof plus the context it is valid under. Backward-compatible with the
    v1 schema: every ZKCommitmentProof field is still present and named the same.
    """

    model_config = ConfigDict(frozen=True)

    context_hash_hex: str = Field(..., description="Hash of the ZKContext bound into the transcript")
    context: ZKContext = Field(..., description="Full bound context, so verifiers never guess")
