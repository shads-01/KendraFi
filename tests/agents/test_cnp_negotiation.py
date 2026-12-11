"""B2: three-round Contract Net Protocol over real agent bids with genuine no-deal outcomes."""
import json
import math
from dataclasses import replace

import pytest

from api.core.cnp_negotiation import GuaranteeRequest, guarantor_stakes_minor, keccak_canonical_json, run_cnp
from api.core.schemas import bdt_to_minor, minor_to_bdt
from tests.agents.support import CANONICAL, PACK, ref


@pytest.fixture
def canonical_request(canonical_terms, canonical_risk_report, now):
    return GuaranteeRequest(terms=canonical_terms, risk=canonical_risk_report, borrower_agent_id="AGT-01", now=now)


def _types(outcome):
    return [m.message_type for m in outcome.messages]


def test_canonical_clears_at_100bps_with_visible_subsidy(canonical_request, policies, ref_utility):
    outcome = run_cnp(canonical_request, policies, ref_utility)
    assert outcome.status == "CLEARED"
    assert outcome.round_num == 3
    assert outcome.clearing_yield_apr_bps == 100
    assert outcome.allocations == {"AGT-04": 0.40, "AGT-02": 0.35, "AGT-03": 0.25}
    assert list(outcome.allocations) == ["AGT-04", "AGT-02", "AGT-03"]
    assert math.isclose(sum(outcome.allocations.values()), 1.0)
    assert all("NASH" not in t for t in _types(outcome))
    assert _types(outcome)[0] == "CFP_BROADCAST" and _types(outcome)[-1] == "QUORUM_LOCKED"
    assert "REPRICE_OFFER" not in _types(outcome)

    votes = {v.agent_id: v for v in outcome.votes}
    for fixture_vote in CANONICAL["peer_votes"]:
        vote = votes[fixture_vote["agent_id"]]
        assert vote.alpha_star == fixture_vote["alpha_star"]
        assert vote.stake_bdt == fixture_vote["stake_bdt"]
        assert vote.utility.model_dump() == fixture_vote["utility"]
        assert vote.authorized_subsidy_bdt == fixture_vote["authorized_subsidy_bdt"]
    assert votes["AGT-05"].decision == "ABSTAINED_CV_EXCEEDED"
    assert votes["AGT-04"].decision == "ACCEPTED_UNSIGNED"  # nothing is signed by negotiation

    terms = outcome.final_terms
    assert terms.is_complete and terms.peer_yield_apr_bps == 100
    assert terms.guarantors == tuple(policies[a].account_address for a in ("AGT-04", "AGT-02", "AGT-03"))
    assert [minor_to_bdt(s) for s in terms.guarantor_stakes] == [18184.93, 15911.82, 11365.58]
    assert terms.risk_report_hash == ref.risk_report_hash(CANONICAL["risk_report"])
    assert all(b.action == "ACCEPT" and b.round_num == 3 and b.signature is None for b in outcome.bids)


def test_under_subscription_returns_no_deal_without_quorum_artifacts(canonical_request, policies, ref_utility):
    low = {aid: replace(p, max_alpha_bps=2000) for aid, p in policies.items()}
    outcome = run_cnp(canonical_request, low, ref_utility)
    assert outcome.status == "NO_DEAL"
    assert outcome.no_deal_reason == "INSUFFICIENT_ACCEPTED_COVERAGE"
    assert outcome.round_num == 1  # stops immediately: no yield can fix missing capacity
    assert outcome.votes == [] and outcome.allocations == {} and outcome.final_terms is None
    assert all(t != "QUORUM_LOCKED" for t in _types(outcome))
    assert _types(outcome)[-1] == "NO_DEAL"


def test_round_two_re_evaluates_at_highest_accepted_reservation(canonical_request, policies, ref_utility):
    high = dict(policies, **{"AGT-03": replace(policies["AGT-03"], min_yield_apr_bps=105, max_subsidy_bdt=1000)})
    outcome = run_cnp(canonical_request, high, ref_utility)
    assert outcome.status == "CLEARED"
    assert outcome.clearing_yield_apr_bps == 105
    assert any(m.message_type == "REPRICE_OFFER" and m.round_num == 2 and m.proposed_yield_apr_bps == 105 for m in outcome.messages)
    rebids = [m for m in outcome.messages if m.message_type == "PROVISIONAL_BID" and m.round_num == 2]
    assert {m.sender_agent for m in rebids} == {"AGT-02", "AGT-03", "AGT-04"}  # the abstainer is not re-asked
    assert outcome.final_terms.peer_yield_apr_bps == 105
    assert {v.agent_id: v.utility.expected_cash_utility_bdt for v in outcome.votes if v.alpha_star}["AGT-03"] == \
        ref.compute_utility_breakdown("AGT-03", 0.25, 45462.33, 30, 105, 0.015, 0, 5.0)["expected_cash_utility_bdt"]


def test_reprice_above_ceiling_is_no_deal(canonical_terms, canonical_risk_report, now, policies, ref_utility):
    high = dict(policies, **{"AGT-03": replace(policies["AGT-03"], min_yield_apr_bps=105)})
    request = GuaranteeRequest(canonical_terms, canonical_risk_report, "AGT-01", now, max_peer_yield_apr_bps=104)
    outcome = run_cnp(request, high, ref_utility)
    assert (outcome.status, outcome.no_deal_reason) == ("NO_DEAL", "CLEARING_YIELD_ABOVE_CEILING")
    assert "REPRICE_OFFER" not in _types(outcome)


def test_abstention_of_a_needed_guarantor_is_no_deal(canonical_request, policies, ref_utility):
    stressed = dict(policies, **{"AGT-04": replace(policies["AGT-04"], max_cv=0.10)})
    outcome = run_cnp(canonical_request, stressed, ref_utility)
    assert outcome.status == "NO_DEAL"
    assert outcome.no_deal_reason == "INSUFFICIENT_ACCEPTED_COVERAGE"


def test_expired_mandates_and_expired_request_are_no_deal(canonical_request, policies, ref_utility):
    expired = {aid: replace(p, expiry=canonical_request.now) for aid, p in policies.items()}
    assert run_cnp(canonical_request, expired, ref_utility).no_deal_reason == "INSUFFICIENT_ACCEPTED_COVERAGE"
    late = replace(canonical_request, now=canonical_request.terms.deadline)
    outcome = run_cnp(late, policies, ref_utility)
    assert (outcome.status, outcome.no_deal_reason) == ("NO_DEAL", "REQUEST_DEADLINE_PASSED")


def test_borrower_never_guarantees_itself(canonical_terms, canonical_risk_report, now, policies, ref_utility):
    terms = replace(canonical_terms, borrower=policies["AGT-04"].account_address)
    outcome = run_cnp(GuaranteeRequest(terms, canonical_risk_report, "AGT-04", now), policies, ref_utility)
    assert outcome.status == "CLEARED"
    assert "AGT-04" not in outcome.allocations
    assert outcome.allocations == {"AGT-01": 0.40, "AGT-02": 0.35, "AGT-03": 0.25}


def test_stake_rounding_and_hashes_match_the_frozen_reference():
    custom = json.loads((PACK / "custom-result-v1.json").read_text(encoding="utf-8"))
    for fx in (CANONICAL, custom):
        alphas = [v["alpha_star"] for v in fx["peer_votes"] if v["alpha_star"] > 0]
        gross = fx["gross_repayment_bdt"]
        stakes = guarantor_stakes_minor(alphas, bdt_to_minor(gross))
        assert [minor_to_bdt(s) for s in stakes] == ref.guarantor_stakes(alphas, gross)
        assert sum(stakes) == bdt_to_minor(gross)
    assert keccak_canonical_json(CANONICAL["risk_report"]) == ref.risk_report_hash(CANONICAL["risk_report"])
    assert bdt_to_minor(45462.33) == ref.bdt_to_minor(45462.33)
