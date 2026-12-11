# -*- coding: utf-8 -*-
"""
Base Sepolia deployment and configuration for the bounded-autonomy protocol (Lead 1, Task C5).
==============================================================================================
Usage:
    python scripts/deploy_and_verify_contracts.py

Deploys MockBDTc, KendraEscrow and one AgentSessionAccount per agent (AGT-01 borrower,
AGT-02..04 guarantors), registers each account's session key on the account and in the escrow,
deposits guarantor collateral under the account addresses, gives the borrower account a capped
repayment allowance, prefunds each account's EntryPoint v0.7 deposit (no paymaster: C0 did not
prove sponsorship) and submits source verification to Blockscout.

It does NOT execute the protocol. Origination, repayment, default and monsoon grace go through the
AA worker (worker/src/server.js) and are recorded into contracts/deployment_receipt.json, which
scripts/verify_testnet_protocol.py then checks against the chain. See
docs/ONCHAIN_EXECUTION_EVIDENCE.md for the runbook.

Prerequisites (.env, never printed):
    RELAYER_PRIVATE_KEY with >= 0.02 Base Sepolia ETH, AGT_01..04_SESSION_PRIVATE_KEY.
"""

from __future__ import annotations

import json
import sys
from pathlib import Path
from typing import Any, Dict

import httpx
from eth_account import Account
from web3 import Web3

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from api.core.chain_executor import to_bdtc_wei  # noqa: E402
from scripts.compile_contracts import compile_contracts  # noqa: E402

OUT_DIR = ROOT / "contracts" / "out"
ENTRYPOINT_V07 = Web3.to_checksum_address("0x0000000071727De22E5E9d8BAf0edAc6f37da032")
BLOCKSCOUT_API_BASE = "https://base-sepolia.blockscout.com/api/v2/smart-contracts"


def load_env(env_path: Path) -> Dict[str, str]:
    env: Dict[str, str] = {}
    if not env_path.exists():
        return env
    for raw in env_path.read_text(encoding="utf-8").splitlines():
        s = raw.strip()
        if not s or s.startswith("#") or "=" not in s:
            continue
        k, v = s.split("=", 1)
        env[k.strip()] = v.strip().strip('"').strip("'")
    return env


def save_env_updates(env_path: Path, updates: Dict[str, str]) -> None:
    lines = env_path.read_text(encoding="utf-8").splitlines() if env_path.exists() else []
    seen = set()
    new_lines = []
    for line in lines:
        if "=" in line and not line.strip().startswith("#"):
            k = line.split("=", 1)[0].strip()
            seen.add(k)
            if k in updates:
                new_lines.append(f'{k}="{updates[k]}"')
                continue
        new_lines.append(line)
    for k, v in updates.items():
        if k not in seen:
            new_lines.append(f'{k}="{v}"')
    env_path.write_text("\n".join(new_lines) + "\n", encoding="utf-8")


def send_tx(w3: Web3, account: Account, tx_dict: Dict[str, Any]) -> Any:
    nonce = w3.eth.get_transaction_count(account.address, "pending")
    tx_dict["from"] = account.address
    tx_dict["nonce"] = nonce
    tx_dict["chainId"] = w3.eth.chain_id
    if "gasPrice" not in tx_dict and "maxFeePerGas" not in tx_dict:  # build_transaction sets EIP-1559 fees
        tx_dict["gasPrice"] = int(w3.eth.gas_price * 1.2)
    signed = w3.eth.account.sign_transaction(tx_dict, account.key)
    tx_hash = w3.eth.send_raw_transaction(signed.raw_transaction)
    receipt = w3.eth.wait_for_transaction_receipt(tx_hash, timeout=90)
    if receipt.status != 1:
        raise RuntimeError(f"Transaction reverted: 0x{tx_hash.hex()}")
    return receipt


def verify_on_blockscout(
    address: str,
    contract_name: str,
    standard_input: Dict[str, Any],
    constructor_args_hex: str = "",
) -> str:
    url = f"{BLOCKSCOUT_API_BASE}/{address}/verification/via/standard-input"
    files = {
        "compiler_version": (None, "v0.8.20+commit.a1b79de6"),
        "license_type": (None, "mit"),
        "contract_name": (None, contract_name),
        "autodetect_constructor_args": (None, "false" if constructor_args_hex else "true"),
        "constructor_args": (None, constructor_args_hex),
        "files[0]": ("standard_input.json", json.dumps(standard_input), "application/json"),
    }
    with httpx.Client(timeout=45.0) as client:
        resp = client.post(url, files=files)
        return f"{resp.status_code}: {resp.text[:180]}"


STANDARD_INPUT_SETTINGS = {  # must match scripts/compile_contracts.py
    "evmVersion": "paris",
    "viaIR": True,
    "optimizer": {"enabled": True, "runs": 200},
    "outputSelection": {"*": {"*": ["abi", "evm.bytecode.object", "metadata"]}},
}
AGENT_IDS = ("AGT-01", "AGT-02", "AGT-03", "AGT-04")  # borrower, then guarantors
SESSION_MAX_ALPHA_BPS = 4000
SESSION_TTL_SECONDS = 30 * 86400
COLLATERAL_PER_GUARANTOR_BDT = 250_000  # valueless test BDTc, enough for the canonical stakes
CANONICAL_GROSS_BDT = 45462.33  # contract pack v1.1 capped borrower repayment allowance
ENTRYPOINT_ABI = [{"name": "depositTo", "type": "function", "stateMutability": "payable",
                   "inputs": [{"name": "account", "type": "address"}], "outputs": []}]


def standard_input() -> Dict[str, Any]:
    src = ROOT / "contracts" / "src"
    return {
        "language": "Solidity",
        "sources": {f"src/{f.name}": {"content": f.read_text(encoding="utf-8")} for f in sorted(src.glob("*.sol"))},
        "settings": STANDARD_INPUT_SETTINGS,
    }


def main() -> None:
    env_path = ROOT / ".env"
    env = load_env(env_path)

    rpc_url = env.get("BASE_SEPOLIA_RPC_URL") or "https://sepolia.base.org"
    relayer_pk = env.get("RELAYER_PRIVATE_KEY", "")
    if not relayer_pk.startswith("0x") or len(relayer_pk) != 66:
        raise SystemExit("ERROR: RELAYER_PRIVATE_KEY missing in .env")
    missing = [f"AGT_0{i}_SESSION_PRIVATE_KEY" for i in range(1, 5) if not env.get(f"AGT_0{i}_SESSION_PRIVATE_KEY")]
    if missing:
        raise SystemExit(f"ERROR: missing session keys in .env: {', '.join(missing)}")
    prefund_wei = int(env.get("AA_PREFUND_WEI") or 2 * 10**15)  # 0.002 ETH per account

    relayer_acct = Account.from_key(relayer_pk)
    w3 = Web3(Web3.HTTPProvider(rpc_url, request_kwargs={"timeout": 30}))
    if not w3.is_connected():
        raise SystemExit(f"ERROR: Could not connect to RPC {rpc_url}")
    if w3.eth.chain_id != 84532:
        raise SystemExit(f"ERROR: RPC chain id {w3.eth.chain_id} is not Base Sepolia (84532)")

    bal_eth = float(w3.from_wei(w3.eth.get_balance(relayer_acct.address), "ether"))
    print(f"Relayer Address : {relayer_acct.address}")
    print(f"Base Sepolia ETH: {bal_eth:.6f} ETH")
    if bal_eth < 0.02:
        print(f"\n[NEED TESTNET GAS] Send >= 0.02 Base Sepolia ETH to {relayer_acct.address} and re-run.")
        raise SystemExit(2)

    compile_contracts()
    art = lambda f, c: json.loads((OUT_DIR / f / f"{c}.json").read_text(encoding="utf-8"))  # noqa: E731
    bdtc_art, escrow_art = art("MockBDTc.sol", "MockBDTc"), art("KendraEscrow.sol", "KendraEscrow")
    acct_art = art("AgentSessionAccount.sol", "AgentSessionAccount")
    deployment_txs: Dict[str, str] = {}

    def deploy(label: str, artifact: Dict[str, Any], args: list, gas: int):
        factory = w3.eth.contract(abi=artifact["abi"], bytecode=artifact["bytecode"]["object"])
        rcpt = send_tx(w3, relayer_acct, factory.constructor(*args).build_transaction({"from": relayer_acct.address, "gas": gas}))
        addr = Web3.to_checksum_address(rcpt.contractAddress)
        deployment_txs[label] = "0x" + rcpt.transactionHash.hex().removeprefix("0x")
        print(f"  -> {label}: {addr} (tx={deployment_txs[label]})")
        return w3.eth.contract(address=addr, abi=artifact["abi"])

    def call(fn, gas: int = 200_000, value: int = 0) -> None:
        send_tx(w3, relayer_acct, fn.build_transaction({"from": relayer_acct.address, "gas": gas, "value": value}))

    print("\n[1/5] Deploying MockBDTc and KendraEscrow...")
    bdtc = deploy("MockBDTc", bdtc_art, [], 1_800_000)
    escrow = deploy("KendraEscrow", escrow_art, [bdtc.address, relayer_acct.address], 5_000_000)

    print("[2/5] Deploying AgentSessionAccounts and binding session keys...")
    session_signers = {
        aid: Account.from_key(env[f"AGT_0{i}_SESSION_PRIVATE_KEY"]).address for i, aid in enumerate(AGENT_IDS, start=1)
    }
    expiry = w3.eth.get_block("latest")["timestamp"] + SESSION_TTL_SECONDS
    accounts: Dict[str, str] = {}
    for aid in AGENT_IDS:
        sa = deploy(f"AgentSessionAccount:{aid}", acct_art, [relayer_acct.address, ENTRYPOINT_V07], 2_000_000)
        accounts[aid] = sa.address
        call(sa.functions.setAllowedTarget(escrow.address))
        call(sa.functions.registerSessionKey(session_signers[aid], SESSION_MAX_ALPHA_BPS, expiry))
        call(escrow.functions.registerAgentSessionSigner(sa.address, session_signers[aid]))

    print("[3/5] Funding capital pool, guarantor collateral and capped borrower allowance...")
    call(bdtc.functions.mint(relayer_acct.address, to_bdtc_wei(1_000_000)))
    call(bdtc.functions.approve(escrow.address, 2**256 - 1))  # relayer is the facility funder
    for aid in AGENT_IDS[1:]:
        call(escrow.functions.depositCollateral(accounts[aid], to_bdtc_wei(COLLATERAL_PER_GUARANTOR_BDT)))
    borrower = w3.eth.contract(address=accounts["AGT-01"], abi=acct_art["abi"])
    call(bdtc.functions.mint(accounts["AGT-01"], to_bdtc_wei(100_000)))
    approve_data = bdtc.encode_abi("approve", args=[escrow.address, to_bdtc_wei(CANONICAL_GROSS_BDT)])
    call(borrower.functions.execute(bdtc.address, 0, approve_data))

    print("[4/5] Prefunding EntryPoint v0.7 deposits (no paymaster)...")
    entry_point = w3.eth.contract(address=ENTRYPOINT_V07, abi=ENTRYPOINT_ABI)
    for aid in AGENT_IDS:
        call(entry_point.functions.depositTo(accounts[aid]), gas=100_000, value=prefund_wei)

    env_updates = {
        "NEXT_PUBLIC_MOCK_BDTC_ADDRESS": bdtc.address,
        "NEXT_PUBLIC_KENDRA_ESCROW_ADDRESS": escrow.address,
        "KENDRA_ESCROW_ADDRESS": escrow.address,
        **{f"AGT_0{i}_ACCOUNT_ADDRESS": accounts[aid] for i, aid in enumerate(AGENT_IDS, start=1)},
    }
    save_env_updates(env_path, env_updates)

    print("[5/5] Submitting source verification to Blockscout...")
    from eth_abi import encode

    std_in = standard_input()
    verification = {
        "MockBDTc": verify_on_blockscout(bdtc.address, "src/MockBDTc.sol:MockBDTc", std_in),
        "KendraEscrow": verify_on_blockscout(
            escrow.address, "src/KendraEscrow.sol:KendraEscrow", std_in,
            encode(["address", "address"], [bdtc.address, relayer_acct.address]).hex(),
        ),
        "AgentSessionAccount": verify_on_blockscout(
            accounts["AGT-01"], "src/AgentSessionAccount.sol:AgentSessionAccount", std_in,
            encode(["address", "address"], [relayer_acct.address, ENTRYPOINT_V07]).hex(),
        ),
    }
    for name, result in verification.items():
        print(f"  {name}: {result}")

    # Deployment facts only. Protocol sections (origination, repayment, default, monsoon, replay) are
    # appended from real worker results; until then verify_testnet_protocol.py fails, as it should.
    receipt = {
        "chain_id": 84532,
        "contracts": {"escrow": escrow.address, "bdtc": bdtc.address, "entryPoint": ENTRYPOINT_V07},
        "accounts": accounts,
        "deployment_txs": deployment_txs,
        "blockscout_verification": verification,
    }
    out = ROOT / "contracts" / "deployment_receipt.json"
    out.write_text(json.dumps(receipt, indent=2) + "\n", encoding="utf-8")
    print(f"\nWrote {out.relative_to(ROOT)}. Next: run the protocol through the AA worker (see docs/ONCHAIN_EXECUTION_EVIDENCE.md).")


if __name__ == "__main__":
    main()
