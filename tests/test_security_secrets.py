"""
tests/test_security_secrets.py
Static & runtime secret-handling audit:
1. Confirms server-only guards exist on BFF/DB libraries (`src/lib/zerotrust.ts`, `supabase-server.ts`).
2. Confirms no "use client" React file imports server-only modules or touches non-public env vars.
3. Confirms CLI scripts succeed cleanly under restrictive Windows cp1252 console encoding.
"""

from __future__ import annotations

import os
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

FORBIDDEN_CLIENT_TOKENS = (
    "SUPABASE_SERVICE_ROLE_KEY",
    "SUPABASE_SECRET_KEY",
    "ZEROTRUST_INTERNAL_HMAC_SECRET",
    "ZEROTRUST_HMAC_SECRET",
    "MFS_WEBHOOK_SECRET",
    "MFS_BKASH_WEBHOOK_SECRET",
    "RELAYER_PRIVATE_KEY",
    "AGT_01_SESSION_PRIVATE_KEY",
    "DATABASE_URL",
    "DIRECT_URL",
    "@/lib/zerotrust",
    "@/lib/supabase-server",
    "@/lib/prisma",
)


def test_server_modules_enforce_server_only_import():
    for rel in ("src/lib/zerotrust.ts", "src/lib/supabase-server.ts"):
        content = (ROOT / rel).read_text(encoding="utf-8")
        assert 'import "server-only"' in content or "import 'server-only'" in content, (
            f"{rel} must import 'server-only' to prevent accidental browser bundling"
        )


def test_no_client_component_references_server_secrets_or_libs():
    client_files = []
    for folder in (ROOT / "src" / "components", ROOT / "src" / "app"):
        for path in folder.rglob("*.ts*"):
            txt = path.read_text(encoding="utf-8", errors="replace")
            if '"use client"' in txt or "'use client'" in txt:
                client_files.append((path, txt))

    assert client_files, "Expected at least one 'use client' module under src/"
    for path, txt in client_files:
        for tok in FORBIDDEN_CLIENT_TOKENS:
            assert tok not in txt, f"Client file {path} must not reference '{tok}'"
        # Any process.env access inside client components must strictly use NEXT_PUBLIC_
        env_refs = re.findall(r"process\.env\.([A-Z0-9_]+)", txt)
        for var in env_refs:
            assert var.startswith("NEXT_PUBLIC_") or var == "NODE_ENV", (
                f"Client file {path} accesses non-public env var process.env.{var}"
            )


def test_mfs_lifecycle_script_succeeds_under_windows_cp1252():
    env = os.environ.copy()
    env["PYTHONIOENCODING"] = "cp1252"
    proc = subprocess.run(
        [sys.executable, str(ROOT / "scripts" / "simulate_mfs_lifecycle.py")],
        cwd=str(ROOT),
        env=env,
        capture_output=True,
        text=True,
        encoding="cp1252",
        errors="replace",
        timeout=60,
    )
    assert proc.returncode == 0, f"cp1252 failure:\n{proc.stdout}\n{proc.stderr}"
    assert "ALL 6 MFS LIFECYCLE TESTS PASSED" in proc.stdout
