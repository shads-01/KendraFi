# -*- coding: utf-8 -*-
"""
KendraFi Reproducible Full-Stack Verification Runner
=====================================================
Executes backend, MFS lifecycle (UTF-8 + Windows cp1252), Vitest security/AA/frontend, Prisma schema,
ESLint, TypeScript, Foundry and (with --with-e2e) the three Playwright projects, plus the external evidence
validators (absent evidence is recorded as PENDING, never PASS),
then writes real observed outputs into:
  - api/data/verification_summary.json
  - docs/VERIFICATION_PROOF.md
"""

from __future__ import annotations

import argparse
import json
import os
import shutil
import subprocess
import sys
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List

for _stream in (sys.stdout, sys.stderr):
    if hasattr(_stream, "reconfigure"):
        try:
            _stream.reconfigure(encoding="utf-8", errors="replace")
        except Exception:
            pass

ROOT = Path(__file__).resolve().parent.parent
PYTHON_EXE = (
    str(ROOT / ".venv" / "Scripts" / "python.exe")
    if (ROOT / ".venv" / "Scripts" / "python.exe").exists()
    else sys.executable
)

NODE_CANDIDATES = [
    r"C:\Users\Md. Fazle Rabbi\AppData\Local\ms-playwright-go\1.57.0\node.exe",
    "node",
]


def _resolve_node() -> str:
    for cand in NODE_CANDIDATES:
        if cand == "node" or Path(cand).exists():
            return cand
    return "node"


def _run_step(name: str, cmd: List[str], env_extra: Dict[str, str] | None = None, timeout: int = 300) -> Dict[str, Any]:
    env = os.environ.copy()
    if env_extra:
        env.update(env_extra)
    t0 = time.time()
    proc = subprocess.run(
        cmd,
        cwd=str(ROOT),
        env=env,
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        timeout=timeout,
    )
    elapsed = round(time.time() - t0, 2)
    combined = ((proc.stdout or "") + "\n" + (proc.stderr or "")).strip()
    tail = "\n".join(combined.splitlines()[-25:])
    return {
        "name": name,
        "command": " ".join(cmd),
        "exit_code": proc.returncode,
        "passed": proc.returncode == 0,
        "status": "PASS" if proc.returncode == 0 else "FAIL",
        "required": True,
        "duration_seconds": elapsed,
        "output_tail": tail,
    }


FORGE = shutil.which("forge") or str(Path.home() / ".foundry" / "bin" / "forge")
# Markers the external-evidence validators print when evidence has not been produced yet.
PENDING_MARKERS = ("NO_EVIDENCE", "EVIDENCE_PENDING", "PENDING (")


def _external_step(name: str, cmd: List[str]) -> Dict[str, Any]:
    """External evidence (live testnet, real sessions, partners, live Postgres): absent evidence is PENDING, never PASS."""
    step = _run_step(name, cmd, timeout=120)
    step["required"] = False
    if not step["passed"] and any(m in step["output_tail"] for m in PENDING_MARKERS):
        step["status"] = "PENDING"
    return step


def main() -> int:
    parser = argparse.ArgumentParser(description="Run full KendraFi verification suite and save evidence.")
    parser.add_argument("--with-e2e", action="store_true", help="Also run Playwright Chromium E2E suite")
    args = parser.parse_args()

    node_exe = _resolve_node()
    steps: List[Dict[str, Any]] = []

    steps.append(
        _run_step(
            "Pytest Full Suite (Backend, Contracts, Red-Team, DB Security, Encoding)",
            [PYTHON_EXE, "-m", "pytest", "tests/", "--ignore=tests/e2e", "-q", "--tb=short"],
            timeout=300,
        )
    )
    steps.append(
        _run_step(
            "Pytest Agent Suite (tests/agents, incl. I5 fault matrix)",
            [PYTHON_EXE, "-m", "pytest", "tests/agents", "-q", "--tb=short"],
            timeout=300,
        )
    )
    steps.append(
        _run_step(
            "MFS 30-Day Lifecycle & Replay Protection Simulator (UTF-8)",
            [PYTHON_EXE, "scripts/simulate_mfs_lifecycle.py"],
            timeout=60,
        )
    )
    steps.append(
        _run_step(
            "MFS 30-Day Lifecycle Simulator (Windows cp1252 Console Guard)",
            [PYTHON_EXE, "scripts/simulate_mfs_lifecycle.py"],
            env_extra={"PYTHONIOENCODING": "cp1252"},
            timeout=60,
        )
    )
    steps.append(
        _run_step(
            "Vitest BFF & RBAC Unit Security Suite",
            [node_exe, "node_modules/vitest/vitest.mjs", "run", "--config", "tests/part4/vitest.unit.config.ts"],
            timeout=120,
        )
    )
    steps.append(
        _run_step(
            "Prisma Schema Validation",
            [node_exe, "node_modules/prisma/build/index.js", "validate"],
            env_extra={"DATABASE_URL": "postgresql://postgres:postgres@localhost:5432/postgres"},
            timeout=60,
        )
    )
    steps.append(
        _run_step(
            "TypeScript Typecheck (tsc --noEmit)",
            [node_exe, "node_modules/typescript/bin/tsc", "--noEmit"],
            timeout=90,
        )
    )
    steps.append(
        _run_step(
            "ESLint Full-Repo Security & UI Checks",
            [node_exe, "node_modules/eslint/bin/eslint.js", "src", "tests/part4", "playwright.config.ts"],
            timeout=90,
        )
    )

    steps.append(
        _run_step(
            "Vitest AA Worker Suite (test:aa)",
            [node_exe, "node_modules/vitest/vitest.mjs", "run", "--config", "tests/aa/vitest.config.ts"],
            timeout=180,
        )
    )
    steps.append(
        _run_step(
            "Vitest Frontend Suite (test:ui)",
            [node_exe, "node_modules/vitest/vitest.mjs", "run", "--config", "tests/frontend/vitest.config.ts"],
            timeout=180,
        )
    )
    steps.append(_run_step("Foundry Contract Suite (forge test)", [FORGE, "test", "--root", "contracts"], timeout=300))

    if args.with_e2e:
        # playwright.config.ts starts its own isolated stacks (fixture-contract, unmocked integration, chain-failure).
        steps.append(
            _run_step(
                "Playwright Chromium E2E Suite (fixture-contract + unmocked integration + chain-failure)",
                [node_exe, "node_modules/@playwright/test/cli.js", "test", "--reporter=list"],
                timeout=900,
            )
        )

    steps.append(_external_step("Base Sepolia Protocol Evidence (verify_testnet_protocol.py)", [PYTHON_EXE, "scripts/verify_testnet_protocol.py"]))
    steps.append(_external_step("Usability Session Evidence (validate_usability_evidence.py)", [PYTHON_EXE, "scripts/validate_usability_evidence.py"]))
    steps.append(_external_step("Partner Claim Evidence (validate_partner_evidence.py)", [PYTHON_EXE, "scripts/validate_partner_evidence.py"]))
    dsn = os.environ.get("DISPOSABLE_POSTGRES_DSN", "").strip()
    if dsn:
        steps.append(_external_step("Live Postgres Security Proof", [PYTHON_EXE, "scripts/verify_postgres_security_live.py", "--dsn", dsn]))
    else:
        steps.append({
            "name": "Live Postgres Security Proof", "command": "scripts/verify_postgres_security_live.py --dsn <DISPOSABLE_DSN>",
            "exit_code": None, "passed": False, "status": "PENDING", "required": False, "duration_seconds": 0,
            "output_tail": "PENDING (no DISPOSABLE_POSTGRES_DSN supplied; nothing was run)",
        })

    all_passed = all(s["passed"] for s in steps if s["required"])
    pending = [s["name"] for s in steps if s["status"] == "PENDING"]
    summary = {
        "generated_at_utc": datetime.now(timezone.utc).isoformat(),
        "all_passed": all_passed,
        "pending": pending,
        "steps": steps,
    }

    json_path = ROOT / "api" / "data" / "verification_summary.json"
    json_path.parent.mkdir(parents=True, exist_ok=True)
    json_path.write_text(json.dumps(summary, indent=2), encoding="utf-8")

    md_lines = [
        "# KendraFi — Captured Automated Verification Proof",
        "",
        f"**Generated (UTC):** `{summary['generated_at_utc']}`  ",
        f"**Overall Status:** `{'ALL REQUIRED CHECKS PASSED' if all_passed else 'FAILURES DETECTED'}`  ",
        f"**Pending external evidence:** `{len(pending)}` ({', '.join(pending) or 'none'})  ",
        "",
        "| Suite / Check | Status | Duration | Exit Code |",
        "| :--- | :---: | :---: | :---: |",
    ]
    for s in steps:
        md_lines.append(f"| **{s['name']}** | `{s['status']}` | `{s['duration_seconds']}s` | `{s['exit_code']}` |")

    md_lines.append("")
    md_lines.append("## Captured Output Tails")
    for s in steps:
        md_lines.append(f"\n### {s['name']}")
        md_lines.append("```text")
        md_lines.append(s["output_tail"])
        md_lines.append("```")

    md_path = ROOT / "docs" / "VERIFICATION_PROOF.md"
    md_path.write_text("\n".join(md_lines) + "\n", encoding="utf-8")

    print(f"Verification complete: all_passed={all_passed}, pending={len(pending)}. Saved to {md_path}")
    return 0 if all_passed else 1


if __name__ == "__main__":
    raise SystemExit(main())
