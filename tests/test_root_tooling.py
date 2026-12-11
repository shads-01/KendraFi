"""Lead 5 D2: a fresh checkout must build and test without hidden local state."""

import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def read(rel: str) -> str:
    return (ROOT / rel).read_text(encoding="utf-8")


def test_root_aliases_match_contract_pack():
    scripts = json.loads(read("package.json"))["scripts"]
    assert scripts["spike:aa"] == "node scripts/spike_aa_provider.mjs"
    assert scripts["test:aa"] == "vitest run --config tests/aa/vitest.config.ts"
    assert scripts["test:ui"] == "vitest run --config tests/frontend/vitest.config.ts"
    assert scripts["worker:build"] == "npm --prefix worker ci && tsc -p worker/tsconfig.json"
    assert scripts["worker:start"] == "node worker/dist/server.js"
    assert scripts["generate:sandbox"] == "node scripts/run-python.js api/data/generate_sandbox.py"


def test_test_only_python_dependencies_are_explicit():
    dev = read("requirements-dev.txt")
    for pkg in ("pytest", "eth-tester", "py-evm", "py-solc-x", "scikit-learn"):
        assert pkg in dev
    runtime_pkgs = [ln for ln in read("api/requirements.txt").splitlines() if ln and not ln.startswith("#")]
    assert not any(ln.startswith(("scikit-learn", "scipy")) for ln in runtime_pkgs)


def test_fonts_are_self_hosted():
    fonts = read("src/app/fonts.ts")
    assert "next/font/google" not in fonts
    assert "next/font/local" in fonts
    for src in fonts.split('path: "')[1:]:
        assert (ROOT / "src/app" / src.split('"')[0]).resolve().is_file()
    assert "OFL" in read("public/fonts/README.md")


def test_ci_sets_up_every_runtime_before_tests():
    ci = read(".github/workflows/ci.yml")
    assert "pip install -r api/requirements.txt -r requirements-dev.txt" in ci
    assert "python scripts/compile_contracts.py" in ci
    assert ci.index("python scripts/compile_contracts.py") < ci.index("python -m pytest -q")
    assert "npx playwright install --with-deps chromium" in ci
    # Integration I5 removed the hashFiles guards: a missing AA or UI vitest config must fail CI loudly.
    assert "hashFiles" not in ci
    assert "- run: npm run test:aa\n" in ci and "- run: npm run test:ui\n" in ci
    assert "node-version: 22" in ci.split("api:")[1]
