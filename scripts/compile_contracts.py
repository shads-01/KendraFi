"""Compile contracts/src/*.sol with solc 0.8.20 (paris EVM) into contracts/out/ — no deployment.

Usage: python scripts/compile_contracts.py
Output layout matches Foundry's (out/<File>.sol/<Contract>.json with abi + bytecode.object),
which tests/test_contracts_evm.py and scripts/deploy_and_verify_contracts.py read.
"""

from __future__ import annotations

import json
from pathlib import Path

import solcx

ROOT = Path(__file__).resolve().parent.parent
SRC_DIR = ROOT / "contracts" / "src"
OUT_DIR = ROOT / "contracts" / "out"
SOLC_VERSION = "0.8.20"  # paris EVM only: newer opcodes break FISCO BCOS (CLAUDE.md)


def compile_contracts() -> list[Path]:
    solcx.install_solc(SOLC_VERSION)  # no-op when already cached
    sources = {f"src/{f.name}": {"content": f.read_text(encoding="utf-8")} for f in sorted(SRC_DIR.glob("*.sol"))}
    if not sources:
        raise SystemExit(f"No Solidity sources in {SRC_DIR}")
    compiled = solcx.compile_standard(
        {
            "language": "Solidity",
            "sources": sources,
            "settings": {
                "evmVersion": "paris",
                "viaIR": True,
                "optimizer": {"enabled": True, "runs": 200},
                "outputSelection": {"*": {"*": ["abi", "evm.bytecode.object", "metadata"]}},
            },
        },
        solc_version=SOLC_VERSION,
        allow_paths=str((ROOT / "contracts").resolve()),
    )
    written = []
    for src_name, contracts in compiled["contracts"].items():
        out = OUT_DIR / Path(src_name).name
        out.mkdir(parents=True, exist_ok=True)
        for name, art in contracts.items():
            path = out / f"{name}.json"
            path.write_text(
                json.dumps({"abi": art["abi"], "bytecode": {"object": "0x" + art["evm"]["bytecode"]["object"]}}, indent=2),
                encoding="utf-8",
            )
            written.append(path)
    return written


if __name__ == "__main__":
    for p in compile_contracts():
        print(p.relative_to(ROOT))
