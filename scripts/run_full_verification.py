# -*- coding: utf-8 -*-
"""
KendraFi Reproducible Full-Stack Verification Runner
=====================================================
Executes backend, smart-contract invariant, database security, MFS lifecycle
(UTF-8 + Windows cp1252), Vitest security, Prisma schema, full-repo ESLint,
TypeScript typecheck, and port-conflict-proof Playwright Chromium E2E checks,
then writes real observed outputs into:
  - api/data/verification_summary.json
  - docs/VERIFICATION_PROOF.md
"""

from __future__ import annotations

import argparse
import json
import os
import socket
import subprocess
import sys
import time
import urllib.request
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


def _find_free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


def _http_contains(url: str, needle: str, timeout: float = 2.0) -> bool:
    try:
        with urllib.request.urlopen(url, timeout=timeout) as resp:
            if resp.status >= 400:
                return False
            body = resp.read().decode("utf-8", errors="replace")
            return needle in body
    except Exception:
        return False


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
        "duration_seconds": elapsed,
        "output_tail": tail,
    }


def _run_playwright_port_safe(node_exe: str) -> Dict[str, Any]:
    """
    Eliminates port-conflict E2E failures across dev/CI/reviewer environments:
    1. If a custom E2E_BASE_URL is provided, use it directly.
    2. If healthy KendraFi FastAPI (:8000) + Next.js (:3000) are already running,
       bind directly to http://localhost:3000 so Playwright skips webServer startup.
    3. Otherwise launch isolated FastAPI + Next servers on guaranteed-free local
       ports, wait for health, run Playwright, and terminate cleanly in finally.
    """
    node_dir = str(Path(node_exe).parent) if node_exe != "node" else ""
    base_env = os.environ.copy()
    if node_dir:
        base_env["PATH"] = f"{node_dir}{os.pathsep}{base_env.get('PATH', '')}"

    custom_url = os.environ.get("E2E_BASE_URL", "").strip()
    if custom_url:
        return _run_step(
            "Playwright Chromium E2E Suite",
            [node_exe, "node_modules/@playwright/test/cli.js", "test", "--reporter=list"],
            env_extra={"PATH": base_env["PATH"], "E2E_BASE_URL": custom_url},
            timeout=240,
        )

    api_alive = _http_contains("http://127.0.0.1:8000/openapi.json", "KendraFi Core Protocol API")
    web_alive = _http_contains("http://localhost:3000", "KendraFi")
    if api_alive and web_alive:
        return _run_step(
            "Playwright Chromium E2E Suite",
            [node_exe, "node_modules/@playwright/test/cli.js", "test", "--reporter=list"],
            env_extra={"PATH": base_env["PATH"], "E2E_BASE_URL": "http://localhost:3000"},
            timeout=240,
        )

    api_port = _find_free_port()
    web_port = _find_free_port()
    api_proc: subprocess.Popen[str] | None = None
    web_proc: subprocess.Popen[str] | None = None
    t0 = time.time()

    try:
        api_env = base_env.copy()
        api_proc = subprocess.Popen(
            [PYTHON_EXE, "-m", "uvicorn", "api.index:app", "--host", "127.0.0.1", "--port", str(api_port)],
            cwd=str(ROOT),
            env=api_env,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            encoding="utf-8",
            errors="replace",
        )

        # Wait up to 45s for isolated FastAPI
        api_ready = False
        for _ in range(90):
            if _http_contains(f"http://127.0.0.1:{api_port}/openapi.json", "KendraFi Core Protocol API", timeout=1.0):
                api_ready = True
                break
            time.sleep(0.5)
        if not api_ready:
            raise RuntimeError(f"Isolated FastAPI server failed to start on 127.0.0.1:{api_port}")

        # Prefer `next start` over prebuilt `.next` (avoids `.next/dev/lock` conflicts completely); fallback to `next dev`
        has_build = (ROOT / ".next" / "BUILD_ID").exists()
        next_subcmd = "start" if has_build else "dev"
        web_env = base_env.copy()
        web_env["PYTHON_RISK_ENGINE_URL"] = f"http://127.0.0.1:{api_port}"
        web_proc = subprocess.Popen(
            [node_exe, "node_modules/next/dist/bin/next", next_subcmd, "-H", "127.0.0.1", "-p", str(web_port)],
            cwd=str(ROOT),
            env=web_env,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            encoding="utf-8",
            errors="replace",
        )

        web_ready = False
        for _ in range(120):
            if _http_contains(f"http://127.0.0.1:{web_port}", "KendraFi", timeout=1.5):
                web_ready = True
                break
            time.sleep(0.5)
        if not web_ready:
            raise RuntimeError(f"Isolated Next.js ({next_subcmd}) failed to start on 127.0.0.1:{web_port}")

        return _run_step(
            "Playwright Chromium E2E Suite",
            [node_exe, "node_modules/@playwright/test/cli.js", "test", "--reporter=list"],
            env_extra={
                "PATH": base_env["PATH"],
                "E2E_BASE_URL": f"http://127.0.0.1:{web_port}",
                "PYTHON_RISK_ENGINE_URL": f"http://127.0.0.1:{api_port}",
            },
            timeout=240,
        )
    except Exception as exc:
        return {
            "name": "Playwright Chromium E2E Suite",
            "command": f"playwright test --isolated-ports api={api_port} web={web_port}",
            "exit_code": 1,
            "passed": False,
            "duration_seconds": round(time.time() - t0, 2),
            "output_tail": str(exc),
        }
    finally:
        for p in (web_proc, api_proc):
            if p is not None and p.poll() is None:
                p.terminate()
                try:
                    p.wait(timeout=5)
                except Exception:
                    p.kill()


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

    if args.with_e2e:
        steps.append(_run_playwright_port_safe(node_exe))

    all_passed = all(s["passed"] for s in steps)
    summary = {
        "generated_at_utc": datetime.now(timezone.utc).isoformat(),
        "all_passed": all_passed,
        "steps": steps,
    }

    json_path = ROOT / "api" / "data" / "verification_summary.json"
    json_path.parent.mkdir(parents=True, exist_ok=True)
    json_path.write_text(json.dumps(summary, indent=2), encoding="utf-8")

    md_lines = [
        "# KendraFi — Captured Automated Verification Proof",
        "",
        f"**Generated (UTC):** `{summary['generated_at_utc']}`  ",
        f"**Overall Status:** `{'ALL CHECKS PASSED' if all_passed else 'FAILURES DETECTED'}`  ",
        "",
        "| Suite / Check | Status | Duration | Exit Code |",
        "| :--- | :---: | :---: | :---: |",
    ]
    for s in steps:
        badge = "PASS" if s["passed"] else "FAIL"
        md_lines.append(f"| **{s['name']}** | `{badge}` | `{s['duration_seconds']}s` | `{s['exit_code']}` |")

    md_lines.append("")
    md_lines.append("## Captured Output Tails")
    for s in steps:
        md_lines.append(f"\n### {s['name']}")
        md_lines.append("```text")
        md_lines.append(s["output_tail"])
        md_lines.append("```")

    md_path = ROOT / "docs" / "VERIFICATION_PROOF.md"
    md_path.write_text("\n".join(md_lines) + "\n", encoding="utf-8")

    print(f"Verification complete: all_passed={all_passed}. Saved to {md_path}")
    return 0 if all_passed else 1


if __name__ == "__main__":
    raise SystemExit(main())
