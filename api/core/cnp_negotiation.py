"""Three-round Contract Net Protocol over independent agent bids (ADR-0006, contract pack v1.1).

Round 1  CFP: every non-borrower agent answers from its own policy (BID / ABSTAIN / REJECT).
Round 2  If accepted coverage is short, re-price once to the lowest yield that the disclosed reservations
         can clear (the highest reservation needed), re-ask the agents, then allocate (40% cap, exactly three
         guarantors) and have each selected agent re-evaluate its allocated share.
Round 3  Selected agents accept the complete final terms; only then is the quorum locked.
Any shortfall stops with NO_DEAL. Nothing here signs, proves, or touches the chain, and no utility is
computed here: agents call the injected UtilityFn.
"""
from __future__ import annotations

import json
from dataclasses import dataclass, replace
from decimal import ROUND_HALF_UP, Decimal
from typing import Any, Dict, List, Mapping, Optional, Sequence

from web3 import Web3

from api.agents.policy import AgentPolicy, UtilityFn
from api.core.schemas import (
    AgentBid,
    CNPOutcome,
    CNPWallMessage,
    FacilityTerms,
    PeerAgentVote,
    RiskReport,
    UtilityBreakdown,
    bdt_to_minor,
    minor_to_bdt,
)

FULL_COVERAGE_BPS = 10000
GUARANTOR_COUNT = 3


@dataclass(frozen=True)
class GuaranteeRequest:
    """Borrower's CFP: draft terms (no guarantors yet), the verified risk report, and the clock."""

    terms: FacilityTerms
    risk: RiskReport
    borrower_agent_id: str
    now: int
    max_peer_yield_apr_bps: Optional[int] = None  # ceiling on re-pricing; None = agents' reservations only


def keccak_canonical_json(obj: Any) -> str:
    """keccak256(utf8(sorted-key compact JSON)): the v1.1 riskReportHash / zkProofHash rule."""
    text = json.dumps(obj, sort_keys=True, separators=(",", ":"), ensure_ascii=False)
    return "0x" + Web3.keccak(text=text).hex().removeprefix("0x")


def keccak_text(text: str) -> str:
    return "0x" + Web3.keccak(text=text).hex().removeprefix("0x")


def guarantor_stakes_minor(alphas: Sequence[float], gross_minor: int) -> List[int]:
    """v1.1 stake rule: ROUND_HALF_UP(alpha * gross, 2) BDT each; the last guarantor absorbs the remainder."""
    gross = Decimal(int(gross_minor)) / Decimal(10**18)
    stakes = [bdt_to_minor(Decimal(str(a)) * gross) for a in alphas[:-1]]
    return stakes + [int(gross_minor) - sum(stakes)]


def _bps(alpha: float) -> int:
    return int((Decimal(str(alpha)) * FULL_COVERAGE_BPS).quantize(Decimal(1), rounding=ROUND_HALF_UP))


def _top_capacity(bids: Sequence[AgentBid]) -> List[AgentBid]:
    return sorted(bids, key=lambda b: (-_bps(b.alpha), b.agent_id))[:GUARANTOR_COUNT]


def _allocate(bids: Sequence[AgentBid]) -> Dict[str, int]:
    """Fill 100% from the largest bids, at most three guarantors, never above any bid. Empty if short."""
    ranked = _top_capacity(bids)
    if len(ranked) < GUARANTOR_COUNT or sum(_bps(b.alpha) for b in ranked) < FULL_COVERAGE_BPS:
        return {}
    remaining, shares = FULL_COVERAGE_BPS, {}
    for b in ranked:
        shares[b.agent_id] = min(_bps(b.alpha), remaining)
        remaining -= shares[b.agent_id]
    return shares


def _min_feasible_yield(bids: Sequence[AgentBid], floor_bps: int) -> Optional[int]:
    """Lowest offer at which the agents' disclosed reservations could cover 100%."""
    priced = [b for b in bids if b.action == "BID" or b.reason == "YIELD_BELOW_RESERVATION"]
    for offer in sorted({max(floor_bps, b.min_yield_apr_bps) for b in priced}):
        if _allocate([b for b in priced if b.min_yield_apr_bps <= offer]):
            return offer
    return None


def _msg(round_num: int, sender: str, kind: str, alpha: float, yield_bps: int, utility: float, detail: str) -> CNPWallMessage:
    return CNPWallMessage(round_num=round_num, sender_agent=sender, message_type=kind, proposed_alpha=alpha,
                          proposed_yield_apr_bps=yield_bps, expected_cash_utility_bdt=utility, detail=detail)


def _bid_msg(bid: AgentBid, offered_bps: int) -> CNPWallMessage:
    detail = f"{bid.action} at {offered_bps} bps offered (reservation {bid.min_yield_apr_bps} bps)"
    if bid.reason:
        detail += f": {bid.reason}"
    return _msg(bid.round_num, bid.agent_id, "PROVISIONAL_BID", bid.alpha, bid.min_yield_apr_bps,
                bid.expected_cash_utility_bdt, detail)


def run_cnp(request: GuaranteeRequest, agents: Mapping[str, AgentPolicy], utility_fn: UtilityFn) -> CNPOutcome:
    borrower = request.borrower_agent_id
    draft, risk, now = request.terms, request.risk, request.now
    pool = {aid: p for aid, p in sorted(agents.items()) if aid != borrower}
    offered = draft.peer_yield_apr_bps
    messages: List[CNPWallMessage] = [_msg(
        1, borrower, "CFP_BROADCAST", 1.0, offered, 0.0,
        f"CFP {draft.invoice_id}: guarantee {minor_to_bdt(draft.gross_repayment):,.2f} BDT for "
        f"{draft.tenor_days} days at {offered} bps peer yield; at most 40% per guarantor.",
    )]

    def no_deal(round_num: int, reason: str, coverage_bps: int = 0) -> CNPOutcome:
        messages.append(_msg(round_num, borrower, "NO_DEAL", coverage_bps / FULL_COVERAGE_BPS, offered, 0.0,
                             f"{reason}: no facility, proof, signature or escrow is produced."))
        return CNPOutcome(status="NO_DEAL", round_num=round_num, clearing_yield_apr_bps=offered, allocations={},
                          messages=messages, votes=[], no_deal_reason=reason)

    if now >= draft.deadline:
        return no_deal(1, "REQUEST_DEADLINE_PASSED")

    # Round 1: independent responses to the CFP.
    latest: Dict[str, AgentBid] = {}
    for aid, policy in pool.items():
        latest[aid] = policy.respond_to_cfp(draft, risk, offered, utility_fn, round_num=1, now=now)
        messages.append(_bid_msg(latest[aid], offered))
    abstained = {aid for aid, b in latest.items() if b.action == "ABSTAIN"}

    shares = _allocate([b for b in latest.values() if b.action == "BID"])
    round_num = 1
    if not shares:
        repriced = _min_feasible_yield(list(latest.values()), offered)
        if repriced is None:
            covered = sum(_bps(b.alpha) for b in _top_capacity([b for b in latest.values() if b.action == "BID"]))
            return no_deal(1, "INSUFFICIENT_ACCEPTED_COVERAGE", covered)
        if request.max_peer_yield_apr_bps is not None and repriced > request.max_peer_yield_apr_bps:
            return no_deal(1, "CLEARING_YIELD_ABOVE_CEILING")
        # Round 2: re-price to the highest reservation needed and let every non-abstaining agent re-decide.
        round_num, offered = 2, repriced
        draft = replace(draft, peer_yield_apr_bps=offered)
        messages.append(_msg(2, borrower, "REPRICE_OFFER", 1.0, offered, 0.0,
                             f"Coverage short at the CFP yield; re-pricing to {offered} bps, the highest reservation "
                             "needed to cover 100%."))
        for aid, policy in pool.items():
            if aid in abstained:
                continue
            latest[aid] = policy.respond_to_cfp(draft, risk, offered, utility_fn, round_num=2, now=now)
            messages.append(_bid_msg(latest[aid], offered))
        shares = _allocate([b for b in latest.values() if b.action == "BID"])
        if not shares:
            return no_deal(2, "INSUFFICIENT_ACCEPTED_COVERAGE")

    # Round 2 (always): allocation; each selected agent re-evaluates its allocated share itself.
    for aid, share in shares.items():
        bid = pool[aid].evaluate(draft, risk, share / FULL_COVERAGE_BPS, offered, utility_fn, round_num=2, now=now)
        messages.append(_msg(2, aid, "DEFICIT_REALLOCATION", bid.alpha, offered, bid.expected_cash_utility_bdt,
                             f"Allocated {share / 100:.2f}% of coverage (bid {latest[aid].alpha * 100:.2f}%): "
                             f"{bid.action}" + (f" ({bid.reason})" if bid.reason else "")))
        if bid.action != "BID":
            return no_deal(2, f"ALLOCATION_REJECTED:{aid}")

    # Round 3: complete final terms, accepted (not signed) by each selected guarantor.
    order = list(shares)
    alphas = [shares[a] / FULL_COVERAGE_BPS for a in order]
    final_terms = replace(
        draft,
        guarantors=tuple(pool[a].account_address for a in order),
        guarantor_stakes=tuple(guarantor_stakes_minor(alphas, draft.gross_repayment)),
        risk_report_hash=keccak_canonical_json(risk.model_dump()),  # == risk_integration.risk_report_hash
        model_version=keccak_text(risk.model_version),
    )
    accepts = [pool[a].evaluate(final_terms, risk, alpha, offered, utility_fn, round_num=3, now=now)
               for a, alpha in zip(order, alphas)]
    for accept in accepts:
        if accept.action != "ACCEPT":
            return no_deal(3, f"FINAL_TERMS_REJECTED:{accept.agent_id}")

    split = ", ".join(f"{a} {s / 100:.2f}%" for a, s in shares.items())
    messages.append(_msg(3, borrower, "QUORUM_LOCKED", 1.0, offered, 0.0,
                         f"Complete final terms accepted by {split} at {offered} bps; owner subsidies stay visible. "
                         "Quorum lock, not a Nash-equilibrium claim."))

    votes: List[PeerAgentVote] = []
    for accept, stake in zip(accepts, final_terms.guarantor_stakes):
        votes.append(PeerAgentVote(
            agent_id=accept.agent_id, alpha_star=accept.alpha, stake_bdt=minor_to_bdt(stake), decision="ACCEPTED_UNSIGNED",
            utility=UtilityBreakdown(**accept.utility), authorized_subsidy_bdt=accept.authorized_subsidy_bdt,
        ))
    for aid in pool:
        if aid in shares:
            continue
        last = latest[aid]
        decision = "ABSTAINED_CV_EXCEEDED" if last.action == "ABSTAIN" else "REJECTED" if last.action == "REJECT" else "NOT_SELECTED"
        zero = utility_fn(aid, 0, minor_to_bdt(draft.gross_repayment), draft.tenor_days, offered,
                          pool[aid].pd, pool[aid].recovery_rate, pool[aid].volatility_cost_bdt)
        votes.append(PeerAgentVote(agent_id=aid, alpha_star=0.0, stake_bdt=0.0, decision=decision,
                                   abstention_reason=last.reason, utility=UtilityBreakdown(**zero)))

    return CNPOutcome(
        status="CLEARED", round_num=3, clearing_yield_apr_bps=offered,
        allocations={a: shares[a] / FULL_COVERAGE_BPS for a in order},
        messages=messages, votes=votes, final_terms=final_terms, bids=accepts,
    )
