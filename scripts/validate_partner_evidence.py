"""Validate partner claims and research findings (Lead 5 D4).

Usage: python scripts/validate_partner_evidence.py   (exit 0 = every statement sourced, no unsupported LOI)

Reads:
- docs/outreach-log.md, table under "## Partner claims": every claim needs an allowed status and a
  source URL or contact record; an LOI needs a signed artifact that exists in the repository.
- docs/research/*.md, tables under "## Findings": every finding needs an https:// source.
- the outreach templates must not carry retired empirical-performance claims (ADR-0006).
"""

from __future__ import annotations

import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUTREACH_LOG = ROOT / "docs" / "outreach-log.md"
RESEARCH = [ROOT / "docs" / "research" / "regulated-pilot-feasibility.md", ROOT / "docs" / "research" / "mfs-integration-boundary.md"]
TEMPLATES = ROOT / "docs" / "plans" / "2026-10-26-demand-evidence-validation-plan.md"
STATUSES = {"RESEARCHED", "CONTACTED", "MEETING", "LOI", "SANDBOX"}
RETIRED_OUTREACH_PHRASES = ("5,000-merchant backtest", "AUC from 0.72", "AUC 0.72", "AUC 0.88", "losses down 61%")
EMPTY = {"", "-", "—", "n/a", "none"}


def _table(path: Path, heading: str) -> list[dict[str, str]]:
    """Rows of the first markdown table after `heading`, keyed by lower_snake header names."""
    lines = path.read_text(encoding="utf-8").splitlines()
    start = lines.index(heading) + 1
    header: list[str] = []
    rows = []
    for line in lines[start:]:
        if line.startswith("## "):
            break
        if not line.startswith("|"):
            if header:
                break
            continue
        cells = [c.strip() for c in line.strip().strip("|").split("|")]
        if not header:
            header = [c.lower().replace(" ", "_") for c in cells]
        elif not set("".join(cells)) <= set("-: "):
            row = dict(zip(header, cells))
            rows.append({k: ("" if v.lower() in EMPTY else v.strip("`")) for k, v in row.items()})
    return rows


def load_partner_claims() -> list[dict[str, str]]:
    return _table(OUTREACH_LOG, "## Partner claims")


def load_findings(path: Path) -> list[dict[str, str]]:
    return _table(path, "## Findings")


def check_claims(claims: list[dict[str, str]]) -> list[str]:
    errors = []
    for c in claims:
        cid = c.get("id", "?")
        if c.get("status") not in STATUSES:
            errors.append(f"{cid}: status {c.get('status')!r} not in {sorted(STATUSES)}")
        if not (c.get("source_url") or c.get("contact_record")):
            errors.append(f"{cid}: needs a source URL or a contact record")
        if c.get("status") == "LOI":
            artifact = c.get("signed_artifact", "")
            if not artifact or not (ROOT / artifact).is_file():
                errors.append(f"{cid}: LOI without a signed artifact in the repository")
    return errors


def main() -> int:
    errors = check_claims(load_partner_claims())
    for path in RESEARCH:
        rows = load_findings(path)
        if not rows:
            errors.append(f"{path.name}: no findings table")
        errors += [f"{path.name} {r.get('id', '?')}: source must be an https URL" for r in rows if not r.get("source", "").startswith("https://")]
    templates = TEMPLATES.read_text(encoding="utf-8")
    errors += [f"{TEMPLATES.name}: retired claim {p!r}" for p in RETIRED_OUTREACH_PHRASES if p in templates]

    pending = [r for r in _table(OUTREACH_LOG, "## Outreach slots") if r.get("status", "").upper() == "PENDING"]
    for e in errors:
        print(f"FAIL {e}")
    print(f"{len(load_partner_claims())} claims checked; {len(pending)} outreach slots still PENDING (no partnership claimed)")
    return 1 if errors else 0


if __name__ == "__main__":
    sys.exit(main())
