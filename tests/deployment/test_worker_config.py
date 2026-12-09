"""Lead 5 D3: static policy checks for the Linux worker host. Worker health itself is PENDING_INTEGRATION."""

import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]


def read(rel: str) -> str:
    return (ROOT / rel).read_text(encoding="utf-8")


def unit(rel: str) -> dict[str, list[str]]:
    """Parse a systemd unit into {key: [values]} (keys may repeat)."""
    out: dict[str, list[str]] = {}
    for line in read(rel).splitlines():
        line = line.strip()
        if "=" in line and not line.startswith(("#", ";", "[")):
            k, v = line.split("=", 1)
            out.setdefault(k.strip(), []).append(v.strip())
    return out


HARDENING = {
    "NoNewPrivileges": "true",
    "PrivateTmp": "true",
    "ProtectSystem": "strict",
    "ProtectHome": "true",
    "PrivateDevices": "true",
    "ProtectKernelTunables": "true",
    "ProtectControlGroups": "true",
    "RestrictSUIDSGID": "true",
    "LockPersonality": "true",
    "UMask": "0077",
}


def test_worker_configuration_preserves_security_boundaries():
    units = read("deploy/kendrafi-worker.service")
    assert "Restart=always" in units
    assert "NoNewPrivileges=true" in units
    assert "PrivateTmp=true" in units
    assert "TEST_BYPASS_AUTH=true" not in read(".env.example")
    assert "MFS_WEBHOOK_SECRET" in read(".env.example")
    assert "BUNDLER_RPC_URL" in read(".env.example")


def test_units_run_unprivileged_with_full_hardening():
    for rel in ("deploy/kendrafi-worker.service", "deploy/kendrafi-next.service"):
        u = unit(rel)
        assert u["User"] == ["kendrafi"] and u["Group"] == ["kendrafi"], rel
        for key, val in HARDENING.items():
            assert u.get(key) == [val], f"{rel}: {key}"
        assert u["CapabilityBoundingSet"] == [""], rel  # no capabilities at all
        assert "StartLimitBurst" in u and "StartLimitIntervalSec" in u, rel  # restart limits
        for env_file in u["EnvironmentFile"]:
            assert env_file.startswith("/etc/kendrafi/") and env_file.endswith(".env"), rel
        assert "Environment" not in u, f"{rel}: secrets belong in EnvironmentFile, not the unit"


def test_exactly_one_serialized_relayer():
    worker = unit("deploy/kendrafi-worker.service")
    assert worker["ExecStart"] == ["/usr/bin/node /opt/kendrafi/worker/dist/server.js"]
    assert worker["EnvironmentFile"] == ["/etc/kendrafi/worker.env"]
    assert not list((ROOT / "deploy").glob("*@.service"))  # no template units: one relayer instance only
    nxt = unit("deploy/kendrafi-next.service")
    assert nxt["EnvironmentFile"] == ["/etc/kendrafi/next.env"]  # relayer/agent keys never reach Next


def test_env_example_has_no_live_values_or_public_simulation_override():
    env = read(".env.example")
    assert re.search(r'^ALLOW_DEMO_SIMULATION="false"$', env, re.M)
    assert re.search(r'^TEST_BYPASS_AUTH="false"$', env, re.M)
    assert not re.search(r"0x[0-9a-fA-F]{64}", env)  # no real private keys
    for name in ("PAYMASTER_RPC_URL", "KENDRA_PSI_SECRET", "KENDRA_ALLOWED_ORIGINS"):
        assert f"{name}=" in env


def test_postgres_verifier_requires_explicit_disposable_dsn():
    src = read("scripts/verify_postgres_security_live.py")
    assert "required=True" in src
    assert "DIRECT_URL" not in src  # never falls back to the live project's .env


def test_deploy_readme_documents_operations():
    doc = read("deploy/README.md")
    for topic in ("firewall", "health", "backup", "rollback", "rotation", "PENDING_INTEGRATION", "synthetic"):
        assert topic.lower() in doc.lower(), topic
