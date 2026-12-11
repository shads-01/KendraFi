#!/usr/bin/env python3
"""Validate the integrated-protocol usability evidence (docs/evidence/integrated-usability-sessions.json).

Integration I6: the five consented merchant sessions repeated against the integrated backend are recorded
separately as INTEGRATED_PROTOCOL_REVIEW. They never rewrite the earlier FIXTURE_BACKED_UI_REVIEW records,
and fixture sessions never count here. Exits 0 only on five valid sessions; otherwise prints EVIDENCE_PENDING
and exits 1 (the claim is then narrowed, never faked).
"""
from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from validate_usability_evidence import REPO_ROOT, validate_usability_evidence  # noqa: E402

EVIDENCE_PATH = REPO_ROOT / "docs" / "evidence" / "integrated-usability-sessions.json"
EVIDENCE_MODE = "INTEGRATED_PROTOCOL_REVIEW"


def main() -> int:
    result = validate_usability_evidence(EVIDENCE_PATH, EVIDENCE_MODE)
    if result["status"] == "VALIDATED":
        print(f"INTEGRATED_USABILITY_EVIDENCE_VALID ({len(result['sessions'])} sessions)")
        return 0
    print("EVIDENCE_PENDING")
    for problem in result["problems"]:
        print(f"- {problem}")
    print("Integrated usability is pending: the related claim stays narrowed (fixture-backed UI review only).")
    return 1


if __name__ == "__main__":
    sys.exit(main())
