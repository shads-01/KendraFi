#!/usr/bin/env python3
"""Validate the merchant usability evidence file (docs/evidence/usability-sessions.json).

Contract (F5, bounded autonomy ADR-0006):
- exactly five sessions with real consented participants;
- every session covers the full UX-01..UX-05 task set;
- every session is a FIXTURE_BACKED_UI_REVIEW, never a live lending decision;
- no invented metrics (SUS or otherwise) may be asserted before the sessions run.

Exit code 0 only when every check passes; otherwise prints EVIDENCE_PENDING and
exits 1. Never fabricates data to make the check pass.
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

TASK_IDS = ["UX-01", "UX-02", "UX-03", "UX-04", "UX-05"]
REQUIRED_SESSION_COUNT = 5
EVIDENCE_MODE = "FIXTURE_BACKED_UI_REVIEW"
PLACEHOLDER_MARKERS = {"pending", "placeholder", "todo", "tbd", ""}

REPO_ROOT = Path(__file__).resolve().parents[1]
EVIDENCE_PATH = REPO_ROOT / "docs" / "evidence" / "usability-sessions.json"


def _is_placeholder(value: object) -> bool:
    return isinstance(value, str) and value.strip().lower() in PLACEHOLDER_MARKERS


def validate_usability_evidence(path: Path = EVIDENCE_PATH, evidence_mode: str = EVIDENCE_MODE) -> dict:
    """Return a validation summary; problems are listed in `problems`."""
    problems: list[str] = []

    try:
        payload = json.loads(path.read_text(encoding="utf-8"))
    except FileNotFoundError:
        return {
            "status": "EVIDENCE_PENDING",
            "sessions": [],
            "invented_metrics": False,
            "problems": [f"evidence file missing: {path}"],
        }
    except json.JSONDecodeError as exc:
        return {
            "status": "EVIDENCE_PENDING",
            "sessions": [],
            "invented_metrics": False,
            "problems": [f"evidence file is not valid JSON: {exc}"],
        }

    sessions = payload.get("sessions")
    if not isinstance(sessions, list):
        return {
            "status": "EVIDENCE_PENDING",
            "sessions": [],
            "invented_metrics": bool(payload.get("invented_metrics")),
            "problems": ["`sessions` must be a list"],
        }

    if len(sessions) != REQUIRED_SESSION_COUNT:
        problems.append(
            f"expected exactly {REQUIRED_SESSION_COUNT} sessions, found {len(sessions)}"
        )

    for index, session in enumerate(sessions):
        label = f"sessions[{index}]"
        if not isinstance(session, dict):
            problems.append(f"{label}: must be an object")
            continue
        if session.get("evidence_mode") != evidence_mode:
            problems.append(
                f"{label}: evidence_mode must be {evidence_mode!r}, "
                f"got {session.get('evidence_mode')!r}"
            )
        if session.get("consent_recorded") is not True:
            problems.append(f"{label}: consent_recorded must be true")
        if _is_placeholder(session.get("participant_id")):
            problems.append(f"{label}: participant_id must identify a real participant")
        task_results = session.get("task_results")
        if not isinstance(task_results, dict):
            problems.append(f"{label}: task_results must be an object")
        else:
            missing = [t for t in TASK_IDS if t not in task_results]
            if missing:
                problems.append(f"{label}: missing task results for {missing}")
            for task_id, result in task_results.items():
                if not isinstance(result, dict) or "completed" not in result:
                    problems.append(
                        f"{label}.{task_id}: each task result needs a `completed` flag"
                    )
        optional_sus = session.get("sus_score")
        if optional_sus is not None and not isinstance(optional_sus, (int, float)):
            problems.append(f"{label}: sus_score must be a number when present")

    invented = bool(payload.get("invented_metrics"))
    if invented:
        problems.append("invented_metrics must be false; never fabricate session data")

    return {
        "status": "VALIDATED" if not problems else "EVIDENCE_PENDING",
        "sessions": sessions,
        "invented_metrics": invented,
        "problems": problems,
    }


def main() -> int:
    result = validate_usability_evidence()
    if result["status"] == "VALIDATED":
        print("USABILITY_EVIDENCE_VALID")
        print(json.dumps({k: v for k, v in result.items() if k != "sessions"}, indent=2))
        return 0
    print("EVIDENCE_PENDING")
    for problem in result["problems"]:
        print(f"- {problem}")
    print(
        "Run the five consented fixture-backed UI sessions per "
        "docs/USABILITY_PILOT_PROTOCOL.md before claiming evidence."
    )
    return 1


if __name__ == "__main__":
    sys.exit(main())
