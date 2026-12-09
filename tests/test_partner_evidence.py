"""Lead 5 D4: every partner/regulatory statement has a real source and an honest status."""

import importlib.util
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
_spec = importlib.util.spec_from_file_location("validate_partner_evidence", ROOT / "scripts/validate_partner_evidence.py")
vpe = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(vpe)
load_partner_claims = vpe.load_partner_claims


def test_partner_claims_have_verifiable_source_and_status():
    claims = load_partner_claims()
    assert claims, "outreach log has no partner-claims table"
    for claim in claims:
        assert claim["status"] in {"RESEARCHED", "CONTACTED", "MEETING", "LOI", "SANDBOX"}
        assert claim["source_url"] or claim["contact_record"]
        assert not (claim["status"] == "LOI" and not claim["signed_artifact"])


def test_validator_rejects_unsupported_claims():
    bad = [
        {"id": "X1", "status": "LOI", "source_url": "https://example.org", "contact_record": "", "signed_artifact": ""},
        {"id": "X2", "status": "PARTNER", "source_url": "https://example.org", "contact_record": "", "signed_artifact": ""},
        {"id": "X3", "status": "CONTACTED", "source_url": "", "contact_record": "", "signed_artifact": ""},
        {"id": "X4", "status": "LOI", "source_url": "", "contact_record": "call 2026-12-01",
         "signed_artifact": "docs/lois/does-not-exist.pdf"},
    ]
    errors = vpe.check_claims(bad)
    assert {e.split(":")[0] for e in errors} == {"X1", "X2", "X3", "X4"}


def test_every_research_finding_cites_a_primary_url():
    for name in ("regulated-pilot-feasibility.md", "mfs-integration-boundary.md"):
        rows = vpe.load_findings(ROOT / "docs/research" / name)
        assert rows, name
        for row in rows:
            assert row["source"].startswith("https://"), f"{name}: {row['id']}"


def test_outreach_templates_drop_retired_empirical_claims():
    plan = (ROOT / "docs/plans/2026-10-26-demand-evidence-validation-plan.md").read_text(encoding="utf-8")
    for phrase in vpe.RETIRED_OUTREACH_PHRASES:
        assert phrase not in plan, phrase


def test_validator_passes_on_repository():
    assert vpe.main() == 0
