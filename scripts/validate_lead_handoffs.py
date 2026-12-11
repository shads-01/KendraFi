"""Validate the five lead handoffs and the integration merge manifest (integration plan, Task I1).

Usage:
    python scripts/validate_lead_handoffs.py                 validate (exit 1 on any problem)
    python scripts/validate_lead_handoffs.py --write-manifest CONFIG.json   record commits/files per lead from git

The manifest (integration/merge-manifest.json) stores each lead's commits and changed files, so the
check needs no git history at test time (CI clones shallowly).
"""

from __future__ import annotations

import fnmatch
import json
import re
import subprocess
import sys
from dataclasses import dataclass
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
MANIFEST_PATH = ROOT / "integration" / "merge-manifest.json"
EXPECTED_LEADS = {"lead-1", "lead-2", "lead-3", "lead-4", "lead-5"}
MERGE_ORDER = ["lead-5", "lead-3", "lead-1", "lead-2", "lead-4"]

# Mirror of docs/superpowers/plans/2026-12-08-kendrafi-master-roadmap.md "Exclusive File Ownership".
OWNERSHIP: dict[str, list[str]] = {
    "lead-1": [
        "contracts/**", "worker/**", "api/core/chain_executor.py", "api/core/aa_worker.py",
        "scripts/deploy_and_verify_contracts.py", "scripts/spike_aa_provider.mjs", "scripts/verify_testnet_protocol.py",
        "tests/aa/**", "tests/test_aa_worker.py", "tests/test_contracts_evm.py", "tests/test_prompt07_chain_executor.py",
        "tests/test_onchain_evidence.py", "docs/research/aa-provider.md", "docs/research/contract-accounting.md",
        "docs/ONCHAIN_EXECUTION_EVIDENCE.md", "integration/lead-1-handoff.md", "integration/lead-1-provider-env.md",
    ],
    "lead-2": [
        "api/agents/**", "api/core/cnp_negotiation.py", "api/core/syndicate_fsm.py", "api/core/persistence.py",
        "api/core/mfs_security.py", "api/core/mfs_provider.py", "api/core/schemas.py", "api/index.py",
        "api/data/agent_policies.json", "scripts/simulate_mfs_lifecycle.py", "tests/agents/**",
        "tests/test_prompt08_syndicate_fsm.py", "tests/test_redteam_storage_and_facilities.py",
        "tests/test_value_upgrades.py", "tests/test_api_hardening.py", "integration/lead-2-handoff.md",
    ],
    "lead-3": [
        "api/core/risk_engine.py", "api/core/risk_models.py", "api/core/zk_fate_privacy.py", "api/core/zk_models.py",
        "api/core/attestations.py", "api/core/risk_integration.py", "api/scripts/monte_carlo_backtest.py",
        "api/data/attestations/**", "api/data/monte_carlo_results.json", "tests/risk/**",
        "tests/test_prompt04_risk_engine.py", "tests/test_prompt05_zk_fate.py", "tests/test_economics_reconciliation.py",
        "docs/backtest_results.json", "docs/REALITY_ANCHORS.md", "docs/ECONOMICS_WORKED_EXAMPLE.md",
        "IMPACT_ETHICS.md", "integration/lead-3-handoff.md",
    ],
    "lead-4": [
        "src/**", "types/**", "tests/frontend/**", "tests/e2e/**", "docs/USABILITY_PILOT_PROTOCOL.md",
        "docs/evidence/usability-sessions.json", "docs/research/ui-usability-findings.md",
        "scripts/validate_usability_evidence.py", "tests/test_usability_evidence.py", "integration/lead-4-handoff.md",
    ],
    "lead-5": [
        "CONTEXT.md", "CLAUDE.md", "AGENTS.md", "docs/decisions/ADR-0006-bounded-autonomy-protocol.md",
        "docs/THREAT_MODEL.md", "tests/test_doc_consistency.py", ".github/workflows/ci.yml", "package.json",
        "package-lock.json", "requirements-dev.txt", "scripts/compile_contracts.py", "scripts/run-python.js",
        "scripts/run_full_verification.py", "src/app/fonts.ts", "public/fonts/**", "playwright.config.ts",
        "deploy/**", ".env.example", "docs/runbooks/**", "docs/POSTGRES_SECURITY_PROOF.md", "tests/deployment/**",
        "docs/research/regulated-pilot-feasibility.md", "docs/research/mfs-integration-boundary.md",
        "docs/plans/2026-10-26-demand-evidence-validation-plan.md", "docs/outreach-log.md",
        "scripts/validate_partner_evidence.py", "KendraFi_BUILD-PROMPTS.md", "AI_USE_LOG.md",
        "integration/lead-5-handoff.md",
    ],
}
# Exceptions inside an owned glob that belong to someone else.
NOT_OWNED = {"lead-4": ["src/app/fonts.ts", "tests/e2e/protocol-lifecycle.spec.ts"]}

SECTIONS = {
    "test results": re.compile(r"^#+ .*(test|command)", re.I | re.M),
    "exports": re.compile(r"^#+ .*export", re.I | re.M),
    "integration wiring": re.compile(r"^#+ .*(wiring|integration|wire)", re.I | re.M),
    "deviations": re.compile(r"^#+ .*deviation", re.I | re.M),
}
RESULT_LINE = re.compile(r"\b\d+\s+(passed|tests?\b)|\bpass(ed|es)?\b|✔", re.I)


@dataclass
class Handoff:
    lead: str
    text: str


def handoff_path(lead: str) -> Path:
    return ROOT / "integration" / f"{lead}-handoff.md"


def read_handoff(lead: str, text: str | None = None) -> Handoff:
    if text is None:
        path = handoff_path(lead)
        text = path.read_text(encoding="utf-8") if path.exists() else ""
    return Handoff(lead, text)


def load_manifest(path: Path = MANIFEST_PATH) -> dict:
    return json.loads(path.read_text(encoding="utf-8"))


def is_owned(lead: str, path: str) -> bool:
    if path in NOT_OWNED.get(lead, []):
        return False
    return any(fnmatch.fnmatchcase(path, g) or (g.endswith("/**") and path.startswith(g[:-2])) for g in OWNERSHIP[lead])


def unowned_files(lead: str, changed: list[str], handoff: Handoff) -> list[str]:
    """Changed files outside the lead's ownership that the handoff does not name."""
    return [p for p in changed if not is_owned(lead, p) and p not in handoff.text]


def validate_lead(lead: str, manifest: dict, text: str | None = None) -> list[str]:
    entry = manifest.get("leads", {}).get(lead)
    if not entry:
        return [f"{lead}: missing from merge manifest"]
    handoff = read_handoff(lead, text)
    if not handoff.text:
        return [f"{lead}: handoff {handoff_path(lead).relative_to(ROOT)} missing"]

    errors = []
    if not entry.get("pr"):
        errors.append(f"{lead}: no pr recorded for {entry.get('branch')} (open one before merging)")
    if entry.get("branch") not in handoff.text:
        errors.append(f"{lead}: handoff does not name its branch {entry.get('branch')}")
    commits = entry.get("commits") or []
    if not any(sha[:7] in handoff.text for sha in commits):
        errors.append(f"{lead}: handoff lists no commit range (none of its {len(commits)} commit SHAs appear)")
    for name, pattern in SECTIONS.items():
        if not pattern.search(handoff.text):
            errors.append(f"{lead}: handoff has no {name} section")
    if not RESULT_LINE.search(handoff.text):
        errors.append(f"{lead}: handoff reports no test results")
    for path in unowned_files(lead, entry.get("changed_files") or [], handoff):
        errors.append(f"{lead}: changed unowned file {path} without declaring it in the handoff")
    return errors


# ---------------------------------------------------------------- manifest writer (needs git)


def _git(*args: str) -> str:
    return subprocess.run(["git", *args], cwd=ROOT, check=True, capture_output=True, text=True).stdout.strip()


def write_manifest(base: str, branches: dict[str, str], prs: dict[str, int | None], extra: dict,
                   lead_bases: dict[str, str] | None = None) -> dict:
    """lead_bases: per-lead base for branches merged before this integration (Lead 5's PR #22/#23)."""
    leads = {}
    for lead in MERGE_ORDER:
        ref = branches[lead]
        lead_base = (lead_bases or {}).get(lead, base)
        leads[lead] = {
            "branch": ref.removeprefix("origin/"),
            "head": _git("rev-parse", ref),
            "pr": prs.get(lead),
            "range": f"{_git('merge-base', lead_base, ref)[:7]}..{_git('rev-parse', '--short', ref)}",
            "commits": _git("rev-list", "--reverse", "--no-merges", f"{lead_base}..{ref}").split(),
            "changed_files": sorted(_git("diff", "--name-only", f"{lead_base}...{ref}").split()),
            **extra.get(lead, {}),
        }
    manifest = {"base": _git("rev-parse", base), "order": MERGE_ORDER, "leads": leads}
    MANIFEST_PATH.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    return manifest


def main(argv: list[str]) -> int:
    if argv[:1] == ["--write-manifest"]:
        cfg = json.loads(Path(argv[1]).read_text(encoding="utf-8"))
        write_manifest(cfg["base"], cfg["branches"], cfg["prs"], cfg.get("extra", {}), cfg.get("lead_bases"))
        print(f"wrote {MANIFEST_PATH.relative_to(ROOT)}")
        return 0
    try:
        manifest = load_manifest()
    except FileNotFoundError:
        print(f"FAIL: {MANIFEST_PATH.relative_to(ROOT)} missing")
        return 1
    errors = []
    if manifest.get("order") != MERGE_ORDER:
        errors.append(f"merge order must be {MERGE_ORDER}")
    for lead in MERGE_ORDER:
        errors += validate_lead(lead, manifest)
    for e in errors:
        print(f"FAIL {e}")
    print("PASS: all five handoffs complete" if not errors else f"{len(errors)} problem(s)")
    return 1 if errors else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
