"""F5 evidence gate: five real consented fixture-backed UI sessions are required.

This test is deliberately RED until the sessions are conducted. It must never be
satisfied by placeholders or invented metrics.
"""
from __future__ import annotations

import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(REPO_ROOT / "scripts"))

from validate_usability_evidence import TASK_IDS, validate_usability_evidence  # noqa: E402


def test_requires_five_real_consented_sessions():
    result = validate_usability_evidence()

    assert result["problems"] == [], (
        "Usability evidence is pending: " + "; ".join(result["problems"])
    )
    assert result["status"] == "VALIDATED"
    assert len(result["sessions"]) == 5
    assert all(s["consent_recorded"] for s in result["sessions"])
    assert all(set(TASK_IDS).issubset(s["task_results"]) for s in result["sessions"])
    assert all(s["evidence_mode"] == "FIXTURE_BACKED_UI_REVIEW" for s in result["sessions"])
    assert result["invented_metrics"] is False
