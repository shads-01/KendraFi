"""I1 gate: every lead's handoff and merge record is complete, and no lead silently changed
files it does not own (master roadmap, "Exclusive File Ownership")."""

import pytest

from scripts.validate_lead_handoffs import (
    EXPECTED_LEADS,
    load_manifest,
    read_handoff,
    unowned_files,
    validate_lead,
)


@pytest.mark.parametrize("lead", sorted(EXPECTED_LEADS))
def test_lead_handoff_and_merge_record_are_complete(lead):
    manifest = load_manifest()
    assert validate_lead(lead, manifest) == []


def test_manifest_lists_every_lead_in_merge_order():
    manifest = load_manifest()
    assert manifest["order"] == ["lead-5", "lead-3", "lead-1", "lead-2", "lead-4"]
    assert set(manifest["leads"]) == EXPECTED_LEADS


# ---------------------------------------------------------------- validator self-tests


def test_undeclared_unowned_change_is_a_violation():
    handoff = read_handoff("lead-1", text="# H\n## Branch\nfeat/x 1234567\n")
    assert unowned_files("lead-1", ["contracts/src/X.sol", "api/core/syndicate_fsm.py"], handoff) == [
        "api/core/syndicate_fsm.py"
    ]


def test_declared_unowned_change_is_documented_not_a_violation():
    handoff = read_handoff("lead-1", text="Deviation: edited `tests/test_contract_invariants.py` (unowned).")
    assert unowned_files("lead-1", ["tests/test_contract_invariants.py"], handoff) == []


def test_missing_sections_and_pr_are_reported():
    manifest = {
        "order": ["lead-4"],
        "leads": {"lead-4": {"branch": "feat/product-ui", "pr": None, "commits": ["abcdef1234"], "changed_files": []}},
    }
    errors = validate_lead("lead-4", manifest, text="# Lead 4\nnothing useful here\n")
    joined = " ".join(errors)
    for expected in ("pr", "branch", "commit range", "test results", "exports", "integration wiring", "deviations"):
        assert expected in joined, (expected, errors)
