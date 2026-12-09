"""Independent agent policy evaluation (interface-v1.json#PolicyDecisionRule).

Each agent decides on its own mandate. Utility comes only from an injected UtilityFn with the
interface-v1.json#UtilityFunction signature: tests inject the frozen contract-pack reference and
integration injects Lead 3's risk_engine.compute_utility_breakdown. No risk math lives here.
"""
from __future__ import annotations

import json
import os
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Callable, Dict, Mapping, Optional

from api.core.schemas import AgentBid, FacilityTerms, RiskReport, _checksum, minor_to_bdt

# compute_utility_breakdown(agent_id, alpha, gross_repayment, tenor_days, peer_yield_apr_bps,
#                           pd, recovery_rate, volatility_cost_bdt, enforceable_benefit_bdt=0) -> UtilityBreakdown
UtilityFn = Callable[..., Mapping[str, float]]

PROTOCOL_MAX_ALPHA_BPS = 4000  # 40% single-guarantor concentration limit
DATA_DIR = Path(__file__).resolve().parents[1] / "data"
DEFAULT_POLICIES_PATH = DATA_DIR / "agent_policies.json"
DEFAULT_SANDBOX_PATH = DATA_DIR / "dhaka_kendra_90d.json"


@dataclass(frozen=True)
class AgentPolicy:
    """interface-v1.json#AgentPolicy plus `observed_cv`, the agent's own latest inflow CV."""

    agent_id: str
    account_address: str
    session_address: str
    max_alpha_bps: int
    min_yield_apr_bps: int
    max_cv: float
    max_subsidy_bdt: float
    expiry: int
    volatility_cost_bdt: float
    pd: float
    recovery_rate: float
    observed_cv: float = 0.0

    def __post_init__(self) -> None:
        if not 0 <= self.max_alpha_bps <= PROTOCOL_MAX_ALPHA_BPS:
            raise ValueError(f"{self.agent_id}: max_alpha_bps must be within 0..{PROTOCOL_MAX_ALPHA_BPS}")
        if self.min_yield_apr_bps < 0 or self.max_cv < 0 or self.max_subsidy_bdt < 0 or self.volatility_cost_bdt < 0:
            raise ValueError(f"{self.agent_id}: mandate bounds must be non-negative")
        if not (0 <= self.pd <= 1 and 0 <= self.recovery_rate <= 1):
            raise ValueError(f"{self.agent_id}: pd and recovery_rate must be within 0..1")
        object.__setattr__(self, "account_address", _checksum(self.account_address))
        object.__setattr__(self, "session_address", _checksum(self.session_address))

    @property
    def cap_alpha(self) -> float:
        return self.max_alpha_bps / 10000

    def evaluate(
        self,
        terms: FacilityTerms,
        risk: RiskReport,
        candidate_alpha: float,
        offered_yield_bps: int,
        utility_fn: UtilityFn,
        *,
        round_num: int = 1,
        now: Optional[int] = None,
    ) -> AgentBid:
        """Decide BID/ACCEPT, ABSTAIN or REJECT for one candidate allocation. Never signs."""
        now = int(time.time()) if now is None else int(now)
        utility = dict(utility_fn(
            self.agent_id, candidate_alpha, minor_to_bdt(terms.gross_repayment), terms.tenor_days,
            offered_yield_bps, self.pd, self.recovery_rate, self.volatility_cost_bdt,
        ))
        u = float(utility["expected_cash_utility_bdt"])

        def bid(action: str, alpha: float = 0.0, subsidy: float = 0.0, reason: Optional[str] = None) -> AgentBid:
            return AgentBid(
                facility_id=terms.invoice_id, agent_id=self.agent_id, round_num=round_num, action=action,
                alpha=alpha, min_yield_apr_bps=self.min_yield_apr_bps, expected_cash_utility_bdt=u,
                authorized_subsidy_bdt=subsidy, expires_at=self.expiry, reason=reason, utility=utility,
            )

        if self.observed_cv > self.max_cv:
            return bid("ABSTAIN", reason=f"CV={self.observed_cv:.3f} > {self.max_cv}")
        if now >= self.expiry:
            return bid("REJECT", reason="MANDATE_EXPIRED")
        if candidate_alpha > PROTOCOL_MAX_ALPHA_BPS / 10000:
            return bid("REJECT", reason="CONCENTRATION_LIMIT")
        if candidate_alpha > self.cap_alpha:
            return bid("REJECT", reason="ALPHA_ABOVE_MANDATE_CAP")
        if risk.status != "VERIFIED":
            return bid("REJECT", reason="RISK_REPORT_NOT_VERIFIED")
        if offered_yield_bps < self.min_yield_apr_bps:
            # Disclose capacity at the reservation so the clearing round can re-price to it.
            return bid("REJECT", alpha=candidate_alpha, reason="YIELD_BELOW_RESERVATION")
        action = "ACCEPT" if round_num == 3 else "BID"
        if u >= 0:
            return bid(action, alpha=candidate_alpha)
        if -u <= self.max_subsidy_bdt:
            return bid(action, alpha=candidate_alpha, subsidy=self.max_subsidy_bdt, reason="OWNER_SUBSIDY_AUTHORIZED")
        return bid("REJECT", reason="SUBSIDY_MANDATE_EXCEEDED")

    def respond_to_cfp(
        self, terms: FacilityTerms, risk: RiskReport, offered_yield_bps: int, utility_fn: UtilityFn,
        *, round_num: int = 1, now: Optional[int] = None,
    ) -> AgentBid:
        """The agent's own CFP response: it offers its own mandate cap, not an orchestrator-chosen share."""
        return self.evaluate(terms, risk, self.cap_alpha, offered_yield_bps, utility_fn, round_num=round_num, now=now)


def load_agent_policies(path: Optional[Path] = None, sandbox_path: Optional[Path] = None) -> Dict[str, AgentPolicy]:
    """Loads the public mandate registry; each agent's CV is read from its own sandbox metrics."""
    path = Path(path or os.getenv("KENDRA_AGENT_POLICIES_PATH") or DEFAULT_POLICIES_PATH)
    registry = json.loads(path.read_text(encoding="utf-8"))
    sandbox = json.loads(Path(sandbox_path or DEFAULT_SANDBOX_PATH).read_text(encoding="utf-8"))["agents"]
    policies = {}
    for entry in registry["agents"]:
        observed_cv = float(sandbox[entry["agent_id"]]["metrics"]["cv_inflow"])
        policies[entry["agent_id"]] = AgentPolicy(**entry, observed_cv=observed_cv)
    return policies
