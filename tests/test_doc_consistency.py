"""
tests/test_doc_consistency.py
Prevents scorecard/trace/doc drift:
1. Committed scenario traces must honestly reflect offline PyEVM simulation (no stale fake tx_hash).
2. Key pitch & architecture docs must never re-introduce false 'Blockscout-verified contracts' claims.
3. Lead 5-owned specification files carry the approved bounded-autonomy protocol (ADR-0006) and no
   retired claims. Only Lead 5 files are checked until integration, so another lead's unconverted file
   cannot fail this suite.
"""

from __future__ import annotations

import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

ADR = "docs/decisions/ADR-0006-bounded-autonomy-protocol.md"
SPEC = "docs/superpowers/specs/2026-12-08-kendrafi-bounded-autonomy-protocol-design.md"
# Active Lead 5 specification files (historical logs are checked only for their notice).
ACTIVE_LEAD5_SPEC_FILES = ("CONTEXT.md", "CLAUDE.md", "docs/THREAT_MODEL.md")
RETIRED_TERMS = (
    "NASH_EQUILIBRIUM_CLEARED",
    "FLASH_BAILOUT_ACTIVE",
    "triggerBesleyCoateBailout",
    "expected_utility_bdt",
    "+169.85",
    "+64.12",
    "+51.40",
    "142.60",
    "Nash equilibrium quorum",
    "Federated Hetero-LR (IEEE",
)


def read(rel: str) -> str:
    return (ROOT / rel).read_text(encoding="utf-8")


def test_committed_fsm_traces_honestly_reflect_offline_simulation_until_live_deploy():
    for name in ("scenario_a_valid_trace.json", "scenario_b_redteam_trace.json", "scenario_c_bailout_trace.json"):
        trace_path = ROOT / "docs" / "traces" / name
        data = json.loads(trace_path.read_text(encoding="utf-8"))
        for key in ("tx_result", "bailout_result"):
            if key in data and isinstance(data[key], dict):
                tx_obj = data[key]
                assert tx_obj.get("tx_mode") in ("OFFLINE_SIMULATION", "ONCHAIN_ERROR"), (
                    f"{name}.{key} must not forge LIVE/REPLAY mode without deployed contracts"
                )
                assert tx_obj.get("tx_hash") is None, f"{name}.{key} must not contain stale fake tx_hash"
        repay_tx = data.get("repayment_sweep", {}).get("onchain_tx")
        if isinstance(repay_tx, dict):
            assert repay_tx.get("tx_mode") in ("OFFLINE_SIMULATION", "ONCHAIN_ERROR")
            assert repay_tx.get("tx_hash") is None


def test_key_competition_docs_have_no_false_live_settlement_claims():
    for rel in (
        "docs/INVESTOR_ONE_PAGER.md",
        "docs/SCALABILITY_NRB_DEPLOYMENT.md",
        "POSITIONING.md",
        "docs/system-design.md",
    ):
        txt = (ROOT / rel).read_text(encoding="utf-8")
        assert "Blockscout-verified contracts" not in txt, f"Stale false claim in {rel}"
        assert "Contracts Blockscout-verified" not in txt, f"Stale false claim in {rel}"
        assert "click the **Blockscout verification link, live**" not in txt, f"Stale false claim in {rel}"


def test_protocol_spec_uses_approved_truth_boundaries():
    context = read("CONTEXT.md")
    assert "valueless test BDTc" in context
    assert "QUORUM_LOCKED" in context
    assert "SYBIL_WASH_COLLUSION_HOLD" in context
    assert "NASH_EQUILIBRIUM_CLEARED" not in context
    assert "one always-on Linux worker" in context
    assert "fully collateralized" in context
    assert "90,462.33" in context
    assert "synthetic mechanism simulation" in context
    assert "contract pack v1.1" in context
    assert "extendMonsoonGrace" in context and "liquidateDefault" in context


def test_lead5_active_spec_files_have_no_retired_claims():
    for rel in ACTIVE_LEAD5_SPEC_FILES:
        txt = read(rel)
        for term in RETIRED_TERMS:
            assert term not in txt, f"Retired term {term!r} still active in {rel}"


def test_adr_0006_records_owner_decisions_and_parallel_amendment():
    adr = read(ADR)
    assert SPEC in adr
    assert "Accepted" in adr
    for decision in ("valueless test BDTc", "owner-subsidized", "one always-on Linux worker", "`viem`", "`permissionless`"):
        assert decision in adr, decision
    assert "Parallel execution amendment" in adr
    assert "contract pack v1.1" in adr


def test_claude_md_points_agents_at_the_new_rules():
    claude = read("CLAUDE.md")
    assert "2026-12-26" in claude
    assert "contract pack v1.1" in claude
    assert "api/core/risk_engine.py" in claude
    assert "one always-on Linux worker" in claude
    assert "`viem`" in claude and "`permissionless`" in claude
    assert "ADR-0006" in claude


def test_threat_model_covers_agent_chain_and_hosting_boundaries():
    tm = read("docs/THREAT_MODEL.md")
    for needle in ("relayer-only", "extendMonsoonGrace", "bailout is removed", "session key", "Linux worker", "EntryPoint v0.7", "31337"):
        assert needle in tm, needle


def test_historical_logs_carry_retired_terminology_notice_at_top():
    for rel in ("KendraFi_BUILD-PROMPTS.md", "AI_USE_LOG.md"):
        head = "\n".join(read(rel).splitlines()[:12])
        assert "Retired terminology" in head and "ADR-0006" in head, rel


def test_every_active_claim_surface_is_free_of_retired_or_unevidenced_claims():
    # Integration I6: the scan now covers the scorecard, pitch, one-pager, submission kit, matrix and UI source.
    from scripts.verify_release_claims import evaluate, scan_surfaces

    assert scan_surfaces(evaluate()) == []
