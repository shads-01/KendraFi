# -*- coding: utf-8 -*-
"""
Base Sepolia Production Deployment, Funding & Blockscout Source Verification Script
==================================================================================
Usage:
    .venv\\Scripts\\python scripts/deploy_and_verify_contracts.py

Prerequisites:
    - Fresh wallets already populated in .env via deployment setup (RELAYER_PRIVATE_KEY, AGT_01..04)
    - Small Base Sepolia ETH gas balance (~0.02 ETH) on RELAYER_ADDRESS
"""

from __future__ import annotations

import json
import os
import sys
import time
from pathlib import Path
from typing import Any, Dict

import httpx
from eth_account import Account
from web3 import Web3

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from api.core.chain_executor import KNOWN_KYB_SUPPLIERS, KendraChainRelayer, to_bdtc_wei  # noqa: E402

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
    if "gasPrice" not in tx_dict:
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


def main() -> None:
    env_path = ROOT / ".env"
    env = load_env(env_path)

    rpc_url = env.get("BASE_SEPOLIA_RPC_URL") or "https://sepolia.base.org"
    relayer_pk = env.get("RELAYER_PRIVATE_KEY", "")
    if not relayer_pk.startswith("0x") or len(relayer_pk) != 66:
        raise SystemExit("ERROR: RELAYER_PRIVATE_KEY missing in .env")

    relayer_acct = Account.from_key(relayer_pk)
    w3 = Web3(Web3.HTTPProvider(rpc_url, request_kwargs={"timeout": 30}))
    if not w3.is_connected():
        raise SystemExit(f"ERROR: Could not connect to RPC {rpc_url}")

    bal_wei = w3.eth.get_balance(relayer_acct.address)
    bal_eth = float(w3.from_wei(bal_wei, "ether"))
    print(f"Relayer Address : {relayer_acct.address}")
    print(f"Base Sepolia ETH: {bal_eth:.6f} ETH")
    if bal_eth < 0.005:
        print("\n[NEED TESTNET GAS] Insufficient Base Sepolia ETH to deploy contracts.")
        print(f"Send >= 0.01 Base Sepolia ETH to {relayer_acct.address} from a free faucet and re-run.")
        raise SystemExit(2)

    # Ensure fresh compilation artifacts exist
    import solcx

    solcx.set_solc_version("0.8.20")
    src_dir = ROOT / "contracts" / "src"
    sources = {f"src/{f.name}": {"content": f.read_text(encoding="utf-8")} for f in sorted(src_dir.glob("*.sol"))}
    std_in = {
        "language": "Solidity",
        "sources": sources,
        "settings": {
            "evmVersion": "paris",
            "viaIR": True,
            "optimizer": {"enabled": True, "runs": 200},
            "outputSelection": {"*": {"*": ["abi", "evm.bytecode.object", "metadata"]}},
        },
    }
    compiled = solcx.compile_standard(std_in, allow_paths=str((ROOT / "contracts").resolve()))
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    for src_name, cdict in compiled["contracts"].items():
        sol_base = Path(src_name).name
        for cname, art in cdict.items():
            (OUT_DIR / sol_base).mkdir(parents=True, exist_ok=True)
            (OUT_DIR / sol_base / f"{cname}.json").write_text(
                json.dumps({"abi": art["abi"], "bytecode": {"object": "0x" + art["evm"]["bytecode"]["object"]}}, indent=2),
                encoding="utf-8",
            )

    bdtc_art = json.loads((OUT_DIR / "MockBDTc.sol" / "MockBDTc.json").read_text(encoding="utf-8"))
    escrow_art = json.loads((OUT_DIR / "KendraEscrow.sol" / "KendraEscrow.json").read_text(encoding="utf-8"))
    acct_art = json.loads((OUT_DIR / "AgentSessionAccount.sol" / "AgentSessionAccount.json").read_text(encoding="utf-8"))

    # 1. Deploy MockBDTc
    print("\n[1/5] Deploying MockBDTc...")
    Bdtc = w3.eth.contract(abi=bdtc_art["abi"], bytecode=bdtc_art["bytecode"]["object"])
    bdtc_tx = Bdtc.constructor().build_transaction({"from": relayer_acct.address, "gas": 1_800_000})
    bdtc_rcpt = send_tx(w3, relayer_acct, bdtc_tx)
    bdtc_addr = Web3.to_checksum_address(bdtc_rcpt.contractAddress)
    bdtc = w3.eth.contract(address=bdtc_addr, abi=bdtc_art["abi"])
    print(f"  -> MockBDTc deployed: {bdtc_addr} (tx=0x{bdtc_rcpt.transactionHash.hex()})")

    # 2. Deploy KendraEscrow
    print("[2/5] Deploying KendraEscrow...")
    Escrow = w3.eth.contract(abi=escrow_art["abi"], bytecode=escrow_art["bytecode"]["object"])
    escrow_tx = Escrow.constructor(bdtc_addr, relayer_acct.address).build_transaction(
        {"from": relayer_acct.address, "gas": 3_500_000}
    )
    escrow_rcpt = send_tx(w3, relayer_acct, escrow_tx)
    escrow_addr = Web3.to_checksum_address(escrow_rcpt.contractAddress)
    escrow = w3.eth.contract(address=escrow_addr, abi=escrow_art["abi"])
    print(f"  -> KendraEscrow deployed: {escrow_addr} (tx=0x{escrow_rcpt.transactionHash.hex()})")

    # 3. Deploy AgentSessionAccount smart wallets for AGT-01..AGT-04
    print("[3/5] Deploying ERC-4337 AgentSessionAccounts & configuring policies...")
    AgentAcct = w3.eth.contract(abi=acct_art["abi"], bytecode=acct_art["bytecode"]["object"])
    session_expiry = int(time.time()) + 365 * 86400
    agent_signers = {
        aid: Account.from_key(env[f"AGT_0{i}_SESSION_PRIVATE_KEY"]).address
        for i, aid in enumerate(["AGT-01", "AGT-02", "AGT-03", "AGT-04"], start=1)
    }
    agent_accounts: Dict[str, str] = {}
    for aid, signer_addr in agent_signers.items():
        sa_tx = AgentAcct.constructor(relayer_acct.address, ENTRYPOINT_V07).build_transaction(
            {"from": relayer_acct.address, "gas": 1_500_000}
        )
        sa_rcpt = send_tx(w3, relayer_acct, sa_tx)
        sa_addr = Web3.to_checksum_address(sa_rcpt.contractAddress)
        agent_accounts[aid] = sa_addr
        sa = w3.eth.contract(address=sa_addr, abi=acct_art["abi"])
        send_tx(w3, relayer_acct, sa.functions.setAllowedTarget(escrow_addr).build_transaction({"gas": 150_000}))
        send_tx(
            w3,
            relayer_acct,
            sa.functions.registerSessionKey(signer_addr, 4000, session_expiry).build_transaction({"gas": 150_000}),
        )
        print(f"  -> {aid} Smart Account: {sa_addr} (sessionSigner={signer_addr})")

    # 4. Fund Bailout Reserve & Deposit Guarantor Collateral Vaults
    print("[4/5] Funding reserve pool & guarantor collateral vaults...")
    send_tx(
        w3, relayer_acct, bdtc.functions.mint(relayer_acct.address, to_bdtc_wei(1_500_000)).build_transaction({"gas": 150_000})
    )
    send_tx(
        w3, relayer_acct, bdtc.functions.approve(escrow_addr, 2**256 - 1).build_transaction({"gas": 120_000})
    )
    send_tx(
        w3, relayer_acct, escrow.functions.fundBailoutReserve(to_bdtc_wei(200_000)).build_transaction({"gas": 180_000})
    )
    for aid in ("AGT-04", "AGT-02", "AGT-03"):
        send_tx(
            w3,
            relayer_acct,
            escrow.functions.depositCollateral(agent_signers[aid], to_bdtc_wei(250_000)).build_transaction({"gas": 180_000}),
        )

    # Save addresses to .env and process env
    env_updates = {
        "NEXT_PUBLIC_MOCK_BDTC_ADDRESS": bdtc_addr,
        "NEXT_PUBLIC_KENDRA_ESCROW_ADDRESS": escrow_addr,
        "NEXT_PUBLIC_AGENT_ACCOUNT_01": agent_accounts["AGT-01"],
        "NEXT_PUBLIC_AGENT_ACCOUNT_02": agent_accounts["AGT-02"],
        "NEXT_PUBLIC_AGENT_ACCOUNT_03": agent_accounts["AGT-03"],
        "NEXT_PUBLIC_AGENT_ACCOUNT_04": agent_accounts["AGT-04"],
    }
    save_env_updates(env_path, env_updates)
    for k, v in env_updates.items():
        os.environ[k] = v

    # 5. Verify source on Blockscout
    print("[5/5] Verifying contracts on Base Sepolia Blockscout...")
    from eth_abi import encode

    print("  MockBDTc:", verify_on_blockscout(bdtc_addr, "src/MockBDTc.sol:MockBDTc", std_in))
    escrow_args = encode(["address", "address"], [bdtc_addr, relayer_acct.address]).hex()
    print("  KendraEscrow:", verify_on_blockscout(escrow_addr, "src/KendraEscrow.sol:KendraEscrow", std_in, escrow_args))
    sa01_args = encode(["address", "address"], [relayer_acct.address, ENTRYPOINT_V07]).hex()
    print(
        "  AgentSessionAccount:",
        verify_on_blockscout(agent_accounts["AGT-01"], "src/AgentSessionAccount.sol:AgentSessionAccount", std_in, sa01_args),
    )

    # 6. Execute live smoke verification transactions on Base Sepolia
    print("\n[LIVE VERIFICATION] Executing live on-chain smoke cycle...")
    relayer = KendraChainRelayer(
        rpc_url=rpc_url,
        relayer_private_key=relayer_pk,
        escrow_address=escrow_addr,
        bdtc_address=bdtc_addr,
        chain_id=84532,
        allow_anvil_defaults=False,
    )
    fac_live = f"INV-2026-DHAKA-LIVE-{int(time.time())}"
    r_escrow = relayer.execute_onchain_escrow(
        invoice_id=fac_live,
        borrower=agent_signers["AGT-01"],
        supplier=KNOWN_KYB_SUPPLIERS["MEGHNA-01"],
        principal_bdt=45000.0,
        gross_repayment_bdt=45462.33,
        tenor_days=30,
        guarantors=[agent_signers["AGT-04"], agent_signers["AGT-02"], agent_signers["AGT-03"]],
        guarantor_stakes_bdt=[18184.93, 15911.82, 11365.58],
    )
    r_repay = relayer.execute_onchain_repayment_sweep(invoice_id=fac_live, amount_bdt=45462.33)
    r_bailout = relayer.execute_onchain_monsoon_bailout(invoice_id=f"INV-MONSOON-LIVE-{int(time.time())}")
    r_intercept = relayer.execute_onchain_adversarial_log(
        invoice_id=f"INV-REDTEAM-LIVE-{int(time.time())}",
        invalid_supplier="0xDead00000000000000000000000000000000Beef",
        reason="X402_UNVERIFIED_SUPPLIER_ADDRESS",
    )

    summary = {
        "contracts": env_updates,
        "live_transactions": {
            "escrow": r_escrow,
            "repay": r_repay,
            "bailout": r_bailout,
            "intercept": r_intercept,
        },
    }
    out_summary = ROOT / "contracts" / "deployment_receipt.json"
    out_summary.write_text(json.dumps(summary, indent=2), encoding="utf-8")
    print(json.dumps(summary, indent=2))


if __name__ == "__main__":
    main()
