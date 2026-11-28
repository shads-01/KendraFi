"""
tests/test_doc_consistency.py
Prevents scorecard/trace/doc drift:
1. Committed scenario traces must honestly reflect offline PyEVM simulation (no stale fake tx_hash).
2. Key pitch & architecture docs must never re-introduce false 'Blockscout-verified contracts' claims.
"""

from __future__ import annotations

import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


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
