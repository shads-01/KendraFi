"""Orchestrator-side transport of agent signatures (B3).

The orchestrator holds no keys. It asks each agent's own signer (in-process for the co-located demo,
or a separate `python -m api.agents.signer` process / service) and verifies every returned signature
against that agent's registered session address. It cannot manufacture or substitute a signature.
`SignatureAdapterPayload` is the exact shape Lead 1 / integration consumes.
"""
from __future__ import annotations

from dataclasses import asdict, dataclass
from typing import Callable, Dict, List, Mapping, Optional, Tuple

from api.agents.signer import (
    AgentKeyUnavailable,
    AgentSignature,
    MandateViolation,
    hash_facility_terms,
    sign_final_terms,
    verify_agent_signature,
)
from api.core.schemas import FacilityTerms

SignerFn = Callable[..., AgentSignature]  # (agent_id, terms, allocation, now=None) -> AgentSignature


class MissingAgentSignatures(RuntimeError):
    def __init__(self, missing: List[str], signed: List[str]):
        super().__init__(f"MISSING_AGENT_CONSENT: {', '.join(missing)}")
        self.missing = missing
        self.signed = signed


@dataclass(frozen=True)
class SignatureAdapterPayload:
    terms: FacilityTerms
    terms_hash: str
    quorum_signatures: Tuple[str, str, str, str]  # borrower, guarantor[0], guarantor[1], guarantor[2]
    signer_proofs: Tuple[Dict[str, str], ...]

    def to_dict(self) -> dict:
        return {"terms": asdict(self.terms), "terms_hash": self.terms_hash,
                "quorum_signatures": list(self.quorum_signatures), "signer_proofs": [dict(p) for p in self.signer_proofs]}


def collect_quorum_signatures(
    terms: FacilityTerms,
    borrower_agent_id: str,
    allocations: Mapping[str, float],
    signers: Optional[Mapping[str, SignerFn]] = None,
    now: Optional[int] = None,
) -> SignatureAdapterPayload:
    """`allocations` must be ordered like `terms.guarantors` (as CNPOutcome.allocations is)."""
    order = [(borrower_agent_id, None)] + list(allocations.items())
    signatures: List[AgentSignature] = []
    missing: List[str] = []
    for agent_id, allocation in order:
        signer = (signers or {}).get(agent_id, sign_final_terms)
        try:
            sig = signer(agent_id, terms, allocation, now=now)
        except (AgentKeyUnavailable, MandateViolation):
            missing.append(agent_id)
            continue
        if verify_agent_signature(agent_id, terms, allocation, sig):
            signatures.append(sig)
        else:
            missing.append(agent_id)
    if missing:
        raise MissingAgentSignatures(missing, [s.agent_id for s in signatures])
    proofs = tuple({"agent_id": s.agent_id, "name": s.agent_id, "role": s.role, "address": s.signer_address,
                    "signature": s.signature} for s in signatures)
    return SignatureAdapterPayload(terms=terms, terms_hash=hash_facility_terms(terms),
                                   quorum_signatures=tuple(s.signature for s in signatures), signer_proofs=proofs)
