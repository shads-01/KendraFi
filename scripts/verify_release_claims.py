#!/usr/bin/env python3
"""Integration I6: map every release claim to current evidence, and scan every active claim surface.

REQUIRED claims block the release while their evidence is missing (exit 1). NARROWABLE claims narrow the named
claim instead of blocking. Evidence is read, never produced: nothing here writes a receipt or a session.
"""
from __future__ import annotations

import json
import re
import sys
import unicodedata
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "scripts"))

from scripts.validate_partner_evidence import check_claims, load_partner_claims  # noqa: E402
from scripts.verify_testnet_protocol import (  # noqa: E402
    EvidenceMissing, load_evidence, validate_integration, validate_structure,
)
from validate_usability_evidence import validate_usability_evidence  # noqa: E402

REQUIRED = [
    "fresh_ci_green", "contract_suite_green", "agent_suite_green",
    "browser_suite_green", "live_origination_userop",
    "borrower_repayment_userop", "one_day_default_liquidation",
    "monsoon_grace_extension", "database_security_proof",
    "independent_red_team", "five_fixture_backed_ui_sessions",
]
NARROWABLE = [  # missing evidence narrows the named claim instead of blocking release
    "five_integrated_usability_sessions", "paymaster_sponsorship", "partner_loi",
]

SUMMARY = ROOT / "api" / "data" / "verification_summary.json"
RED_TEAM = ROOT / "docs" / "RED_TEAM_PROTOCOL_RESULTS.md"
POSTGRES_PROOF = ROOT / "docs" / "POSTGRES_SECURITY_PROOF.md"
INTEGRATED_SESSIONS = ROOT / "docs" / "evidence" / "integrated-usability-sessions.json"

# Active claim surfaces (historical logs carrying the retired-terminology notice are exempt).
DOC_SURFACES = [
    "SCORECARD.md", "docs/FINAL_SUBMISSION_KIT.md", "docs/PITCH_SCRIPT_CLOUDDAMP.md",
    "docs/INVESTOR_ONE_PAGER.md", "docs/FINAL_EVIDENCE_MATRIX.md",
]
UI_SURFACES = ["src/components", "src/app", "src/data"]
# A line that disclaims the claim ("never", "not", "no", "retired", ...) is not an overclaim.
# Bangla lines negate with নয় / না (matched after NFC normalization).
NEGATED = re.compile(unicodedata.normalize("NFC", r"\b(never|not|no|none|without|retired|isn't|pending|awaiting|instead of)\b|নয়|না\b"), re.I)
OVERCLAIMS = {
    "retired Nash claim": re.compile(r"\bnash\b|besley", re.I),
    "retired constant": re.compile(r"NASH_EQUILIBRIUM_CLEARED|FLASH_BAILOUT_ACTIVE|expected_utility_bdt|\+169\.85|\+64\.12|\+51\.40|142(\.60)?\s*(BDT|taka)", re.I),
    "federated/FATE stand-in": re.compile(r"hetero-lr|\bfederated\b|\bFATE\b"),
    "empirical wording": re.compile(r"\bempiric", re.I),
    "reserve payout (retired)": re.compile(r"\bbail-?out\b|flood relief|monsoon relief|buffer relief|relief cushion", re.I),
    "real-money claim": re.compile(r"real[- ]money|fiat[- ]backed|redeemable", re.I),
}
# Allowed only once the named evidence exists. Docs only: the UI renders live labels from tx evidence alone
# (e.g. the explorer link needs a tx hash), which the unmocked Playwright projects check.
UNEVIDENCED = {
    "partner_loi": re.compile(r"partnered with|partnership with|signed (an? )?(LOI|letter of intent)", re.I),
    "paymaster_sponsorship": re.compile(r"paymaster|gasless|sponsored gas", re.I),
    "live_origination_userop": re.compile(r"blockscout|live on base sepolia|broadcast live", re.I),
}
UI_CODE_LINE = re.compile(r"^\s*(import |export type|//|\*|/\*)|\"/api/|status(Filter)? ===|\"(SOLVENT|FLASH_BAILOUT|INTERCEPTED)\"|empirical_uplifts")


def _steps() -> dict[str, dict]:
    if not SUMMARY.exists():
        return {}
    return {s["name"]: s for s in json.loads(SUMMARY.read_text(encoding="utf-8")).get("steps", [])}


def _step(prefix: str) -> tuple[str, str]:
    for name, step in _steps().items():
        if name.startswith(prefix):
            status = step.get("status") or ("PASS" if step.get("passed") else "FAIL")
            return status, f"{name}: {status} (verification_summary.json)"
    return "PENDING", f"no '{prefix}' step in verification_summary.json"


def _testnet(section: str) -> tuple[str, str]:
    try:
        evidence = load_evidence()
    except EvidenceMissing as exc:
        return "PENDING", str(exc)
    errors = validate_structure(evidence) + validate_integration(evidence)
    if errors:
        return "FAIL", "; ".join(errors[:3])
    if not evidence.get(section):
        return "PENDING", f"deployment_receipt.json has no '{section}' section"
    if evidence.get("replay") and evidence["replay"].get("termsHash") != evidence["origination"].get("termsHash"):
        return "FAIL", "replay termsHash differs from the verified origination"
    return "PASS", f"contracts/deployment_receipt.json '{section}' validated"


def evaluate() -> dict[str, tuple[str, str]]:
    summary = json.loads(SUMMARY.read_text(encoding="utf-8")) if SUMMARY.exists() else {}
    failed = [s["name"] for s in summary.get("steps", []) if s.get("required", True) and not s.get("passed")]
    red_team = RED_TEAM.read_text(encoding="utf-8") if RED_TEAM.exists() else ""
    fixture_ui = validate_usability_evidence()
    integrated_ui = validate_usability_evidence(INTEGRATED_SESSIONS, "INTEGRATED_PROTOCOL_REVIEW")
    partners = load_partner_claims()
    partner_loi = any(c.get("status") == "LOI" for c in partners) and not check_claims(partners)
    try:
        paymaster = bool(load_evidence().get("paymaster"))
    except EvidenceMissing:
        paymaster = False

    return {
        "fresh_ci_green": ("PASS", "every required step passed") if summary.get("all_passed")
        else ("FAIL", f"failing required steps: {failed}" if failed else "no verification summary"),
        "contract_suite_green": _step("Foundry Contract Suite"),
        "agent_suite_green": _step("Pytest Agent Suite"),
        "browser_suite_green": _step("Playwright Chromium E2E Suite"),
        "live_origination_userop": _testnet("origination"),
        "borrower_repayment_userop": _testnet("repayment"),
        "one_day_default_liquidation": _testnet("default"),
        "monsoon_grace_extension": _testnet("monsoon"),
        "database_security_proof": ("PASS", "docs/POSTGRES_SECURITY_PROOF.md")
        if POSTGRES_PROOF.exists() and "**Overall Result:** `PASS`" in POSTGRES_PROOF.read_text(encoding="utf-8")
        else ("PENDING", "no live disposable-Postgres run recorded"),
        "independent_red_team": ("PASS", "fault matrix + independent review, no unresolved Critical/Important")
        if "**Unresolved Critical/Important findings:** 0" in red_team
        else ("PENDING", "docs/RED_TEAM_PROTOCOL_RESULTS.md has no closed independent review"),
        "five_fixture_backed_ui_sessions": ("PASS", "5 sessions validated") if fixture_ui["status"] == "VALIDATED"
        else ("PENDING", "; ".join(fixture_ui["problems"])),
        "five_integrated_usability_sessions": ("PASS", "5 sessions validated") if integrated_ui["status"] == "VALIDATED"
        else ("NARROWED", "integrated usability pending; claim limited to fixture-backed UI review"),
        "paymaster_sponsorship": ("PASS", "sponsored UserOp recorded") if paymaster
        else ("NARROWED", "no sponsorship proven; EntryPoint prefunding, no paymaster claim"),
        "partner_loi": ("PASS", "LOI recorded in docs/outreach-log.md") if partner_loi
        else ("NARROWED", "no LOI; outreach only, no partnership claimed"),
    }


def _ui_lines(path: Path):
    for number, line in enumerate(path.read_text(encoding="utf-8").splitlines(), 1):
        if not UI_CODE_LINE.search(line):
            yield number, line


def scan_surfaces(results: dict[str, tuple[str, str]]) -> list[str]:
    problems: list[str] = []
    files: list[tuple[str, list[tuple[int, str]]]] = []
    for rel in DOC_SURFACES:
        path = ROOT / rel
        if not path.exists():
            problems.append(f"{rel}: claim surface missing")
            continue
        files.append((rel, list(enumerate(path.read_text(encoding="utf-8").splitlines(), 1))))
    for folder in UI_SURFACES:
        for path in sorted((ROOT / folder).rglob("*.ts*")):
            files.append((str(path.relative_to(ROOT)), list(_ui_lines(path))))
    for rel, lines in files:
        problems += [f"{rel}:{number}: {issue}" for number, line in lines
                     for issue in line_problems(line, results, is_doc=rel in DOC_SURFACES)]
    return problems


def line_problems(line: str, results: dict[str, tuple[str, str]], *, is_doc: bool) -> list[str]:
    line = unicodedata.normalize("NFC", line)
    if NEGATED.search(line):
        return []
    found = [f"{label}: {line.strip()[:120]}" for label, pattern in OVERCLAIMS.items() if pattern.search(line)]
    if is_doc:
        found += [f"{claim} claimed without evidence: {line.strip()[:120]}" for claim, pattern in UNEVIDENCED.items()
                  if results[claim][0] != "PASS" and pattern.search(line)]
    return found


def main() -> int:
    results = evaluate()
    for claim in REQUIRED + NARROWABLE:
        status, detail = results[claim]
        kind = "required" if claim in REQUIRED else "narrowable"
        print(f"{status:<9} {claim:<36} [{kind}] {detail}")
    surface_problems = scan_surfaces(results)
    print(f"\nClaim-surface scan: {len(surface_problems)} problem(s)")
    for problem in surface_problems:
        print(f"  - {problem}")
    blocking = [c for c in REQUIRED if results[c][0] != "PASS"]
    failed_narrowable = [c for c in NARROWABLE if results[c][0] == "FAIL"]
    if blocking or failed_narrowable or surface_problems:
        print(f"\nRELEASE NOT COMPLETE: {len(blocking)} required claim(s) lack evidence: {', '.join(blocking) or 'none'}")
        return 1
    print("\nRELEASE CLAIMS VERIFIED")
    return 0


if __name__ == "__main__":
    sys.exit(main())
