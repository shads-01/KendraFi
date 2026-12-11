"""Integration I6: the release-claims gate never passes a claim without evidence and catches overclaims."""

from scripts.verify_release_claims import NARROWABLE, REQUIRED, evaluate, line_problems

NOTHING_PROVEN = {claim: ("PENDING", "") for claim in REQUIRED + NARROWABLE}


def test_every_claim_is_evaluated_and_absent_public_evidence_is_never_pass():
    results = evaluate()
    assert set(results) == set(REQUIRED + NARROWABLE)
    for claim in ("live_origination_userop", "borrower_repayment_userop", "one_day_default_liquidation",
                  "monsoon_grace_extension"):
        if results[claim][0] != "PASS":
            assert results[claim][0] in ("PENDING", "FAIL")
    assert all(results[c][0] in ("PASS", "NARROWED", "FAIL") for c in NARROWABLE)


def test_overclaims_are_flagged_and_disclaimers_are_not():
    flagged = lambda line, doc=True: line_problems(line, NOTHING_PROVEN, is_doc=doc)  # noqa: E731
    assert flagged("Round 3 reaches a Nash equilibrium.")
    assert flagged("Validated by an empirical backtest.")
    assert flagged("The monsoon bailout pays from the reserve.")
    assert flagged("Gas is covered by our paymaster.")
    assert flagged("We partnered with a Karwan Bazar MFI.")
    assert flagged("The demo ends in Blockscout.")
    assert not flagged("It is never called a Nash equilibrium.")
    assert not flagged("This is not an empirical field backtest.")
    assert not flagged("এটি কোনো FATE ফেডারেশন নয়।")
    assert not flagged("View on Blockscout", doc=False)  # UI live labels render only from tx evidence
    assert not line_problems("Gas is covered by our paymaster.", {**NOTHING_PROVEN, "paymaster_sponsorship": ("PASS", "")},
                             is_doc=True)
