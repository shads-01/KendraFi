"""B1: every agent decides on its own policy with an injected UtilityFn (interface-v1.json#PolicyDecisionRule)."""
from dataclasses import replace

import pytest
from web3 import Web3

from tests.agents.support import ref


def _eval(policy, terms, risk, alpha, yield_bps, utility, now):
    return policy.evaluate(terms, risk, alpha, yield_bps, utility, now=now)


def test_stressed_agent_abstains_on_candidate_not_zero_stake_utility(policies, canonical_terms, canonical_risk_report, ref_utility, now):
    bid = _eval(policies["AGT-05"], canonical_terms, canonical_risk_report, 0.25, 100, ref_utility, now)
    assert bid.action == "ABSTAIN"
    assert bid.alpha == 0
    assert bid.expected_cash_utility_bdt < 0  # utility of the candidate, not of staying out
    assert ref_utility("AGT-05", 0, 45462.33, 30, 100, 0.015, 0, 5.0)["expected_cash_utility_bdt"] == 0


def test_canonical_agt03_bids_at_100bps_only_through_explicit_subsidy(policies, canonical_terms, canonical_risk_report, ref_utility, now):
    agt03 = policies["AGT-03"]
    bid = _eval(agt03, canonical_terms, canonical_risk_report, 0.25, 100, ref_utility, now)
    assert bid.action == "BID"
    assert bid.expected_cash_utility_bdt == -166.14  # v1.1 fixture, never hidden
    assert bid.authorized_subsidy_bdt == agt03.max_subsidy_bdt == 400.0
    assert bid.utility == ref.compute_utility_breakdown("AGT-03", 0.25, 45462.33, 30, 100, 0.015, 0, 5.0)
    no_mandate = replace(agt03, max_subsidy_bdt=0)
    rejected = _eval(no_mandate, canonical_terms, canonical_risk_report, 0.25, 100, ref_utility, now)
    assert rejected.action == "REJECT"
    assert rejected.reason == "SUBSIDY_MANDATE_EXCEEDED"
    assert rejected.authorized_subsidy_bdt == 0


def test_reservation_yield_is_enforced(policies, canonical_terms, canonical_risk_report, ref_utility, now):
    high = replace(policies["AGT-03"], min_yield_apr_bps=105, max_subsidy_bdt=1000)
    below = _eval(high, canonical_terms, canonical_risk_report, 0.25, 100, ref_utility, now)
    assert below.action == "REJECT"
    assert below.reason == "YIELD_BELOW_RESERVATION"
    assert below.min_yield_apr_bps == 105  # the reservation is disclosed so the round-2 re-price can use it
    assert below.alpha == 0.25  # capacity offered at the reservation yield
    assert _eval(high, canonical_terms, canonical_risk_report, 0.25, 105, ref_utility, now).action == "BID"


def test_cap_concentration_and_expiry_are_enforced(policies, canonical_terms, canonical_risk_report, ref_utility, now):
    agt03 = policies["AGT-03"]
    over_cap = _eval(agt03, canonical_terms, canonical_risk_report, 0.30, 100, ref_utility, now)
    assert (over_cap.action, over_cap.reason, over_cap.alpha) == ("REJECT", "ALPHA_ABOVE_MANDATE_CAP", 0)

    with pytest.raises(ValueError):
        replace(agt03, max_alpha_bps=4500)  # 40% concentration limit is part of the mandate schema
    roomy = replace(agt03, max_subsidy_bdt=1000)
    concentrated = _eval(replace(roomy, max_alpha_bps=4000), canonical_terms, canonical_risk_report, 0.45, 100, ref_utility, now)
    assert concentrated.reason == "CONCENTRATION_LIMIT"

    expired = _eval(agt03, canonical_terms, canonical_risk_report, 0.25, 100, ref_utility, agt03.expiry)
    assert (expired.action, expired.reason) == ("REJECT", "MANDATE_EXPIRED")


def test_cash_positive_bid_uses_no_subsidy(policies, canonical_terms, canonical_risk_report, ref_utility, now):
    riskless = replace(policies["AGT-03"], pd=0.0)
    bid = _eval(riskless, canonical_terms, canonical_risk_report, 0.25, 100, ref_utility, now)
    assert bid.action == "BID"
    assert bid.expected_cash_utility_bdt == 4.34  # 9.34 cash yield - 5.00 volatility cost
    assert bid.authorized_subsidy_bdt == 0


def test_unverified_risk_report_is_rejected(policies, canonical_terms, canonical_risk_report, ref_utility, now):
    held = canonical_risk_report.model_copy(update={"status": "SYBIL_WASH_COLLUSION_HOLD", "dscr": None})
    bid = _eval(policies["AGT-04"], canonical_terms, held, 0.40, 100, ref_utility, now)
    assert (bid.action, bid.reason) == ("REJECT", "RISK_REPORT_NOT_VERIFIED")


def test_utility_comes_only_from_the_injected_function(policies, canonical_terms, canonical_risk_report, now):
    calls = []

    def spy(agent_id, alpha, gross, tenor, yield_bps, pd, recovery, vol, enforceable_benefit_bdt=0):
        calls.append((agent_id, alpha, gross, tenor, yield_bps, pd, recovery, vol))
        return {"cash_yield_bdt": 1.0, "expected_loss_bdt": 0.0, "volatility_cost_bdt": 0.0,
                "enforceable_benefit_bdt": 0.0, "expected_cash_utility_bdt": 1.0}

    bid = _eval(policies["AGT-04"], canonical_terms, canonical_risk_report, 0.40, 100, spy, now)
    assert calls == [("AGT-04", 0.4, 45462.33, 30, 100, 0.015, 0.0, 5.0)]
    assert bid.expected_cash_utility_bdt == 1.0


def test_cfp_response_uses_own_cap_and_carries_no_signature(policies, canonical_terms, canonical_risk_report, ref_utility, now):
    bid = policies["AGT-04"].respond_to_cfp(canonical_terms, canonical_risk_report, 100, ref_utility, now=now)
    assert (bid.action, bid.alpha, bid.round_num) == ("BID", 0.40, 1)
    assert bid.expected_cash_utility_bdt == -262.82
    assert bid.terms_hash is None and bid.signature is None
    assert bid.expires_at == policies["AGT-04"].expiry


def test_policy_registry_is_independent_per_agent(policies):
    assert sorted(policies) == ["AGT-01", "AGT-02", "AGT-03", "AGT-04", "AGT-05"]
    sessions = {p.session_address for p in policies.values()}
    assert len(sessions) == 5
    for p in policies.values():
        assert p.session_address == Web3.to_checksum_address(p.session_address)
        assert p.account_address == Web3.to_checksum_address(p.account_address)
        assert 0 <= p.max_alpha_bps <= 4000
        assert (p.min_yield_apr_bps, p.pd, p.recovery_rate, p.volatility_cost_bdt, p.max_subsidy_bdt) == (100, 0.015, 0.0, 5.0, 400.0)
    assert round(policies["AGT-05"].observed_cv, 3) == 0.634  # read from AGT-05's own sandbox metrics
    assert all(policies[a].observed_cv <= 0.55 for a in ("AGT-02", "AGT-03", "AGT-04"))
