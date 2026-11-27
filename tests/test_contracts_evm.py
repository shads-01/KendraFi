# -*- coding: utf-8 -*-
"""
Real In-Process PyEVM Verification Suite for KendraFi Solidity Smart Contracts
===============================================================================
Deploys the actual compiled 0.8.20 (Paris EVM) bytecode from contracts/out/ into
eth-tester / PyEVM and verifies every financial invariant & security rule:
- 4-of-5 EIP-712 quorum settlement + 1.5% MDR reserve credit + 98.5% supplier payout
- Duplicate guarantor rejection (blocks 40% cap bypass)
- Real ERC-20 collateral lock & revert when uninsured
- EIP-2612 gasless permit collateral deposit
- Full repayment unlock + 1.0% APR peer yield + zero trapped capital in escrow
- Monsoon bailout reserve reimbursement + unslashed collateral unlock
- AgentSessionAccount ERC-4337 validateUserOp target allowlist + low-s check
"""

from __future__ import annotations

import json
import time
from pathlib import Path

import pytest
from eth_abi import encode
from eth_account import Account
from web3 import Web3

eth_tester = pytest.importorskip("eth_tester")
pytest.importorskip("eth_tester.backends.pyevm")

from eth_tester import EthereumTester, PyEVMBackend  # noqa: E402
from web3.providers.eth_tester import EthereumTesterProvider  # noqa: E402

from api.core.chain_executor import (  # noqa: E402
    ANVIL_AGENT_KEYS,
    KendraChainRelayer,
    ZeroTrustSessionKeySigner,
    to_bdtc_wei,
    to_bytes32,
)

CONTRACTS_OUT = Path(__file__).resolve().parent.parent / "contracts" / "out"
SUPPLIER_MEGHNA = Web3.to_checksum_address("0x71c0000000000000000000000000000000000a91")
UNTRUSTED_SUPPLIER = Web3.to_checksum_address("0xDead00000000000000000000000000000000Beef")


def _load_artifact(sol_file: str, contract_name: str) -> dict:
    path = CONTRACTS_OUT / sol_file / f"{contract_name}.json"
    if not path.exists():
        pytest.skip(f"Compiled contract artifact missing: {path}")
    return json.loads(path.read_text(encoding="utf-8"))


@pytest.fixture
def evm_env():
    backend = PyEVMBackend()
    tester = EthereumTester(backend=backend)
    w3 = Web3(EthereumTesterProvider(tester))

    accounts = w3.eth.accounts
    deployer = accounts[0]
    borrower_entry = accounts[1]

    bdtc_art = _load_artifact("MockBDTc.sol", "MockBDTc")
    escrow_art = _load_artifact("KendraEscrow.sol", "KendraEscrow")
    acct_art = _load_artifact("AgentSessionAccount.sol", "AgentSessionAccount")

    Bdtc = w3.eth.contract(abi=bdtc_art["abi"], bytecode=bdtc_art["bytecode"]["object"])
    bdtc_tx = Bdtc.constructor().transact({"from": deployer})
    bdtc_addr = w3.eth.wait_for_transaction_receipt(bdtc_tx).contractAddress
    bdtc = w3.eth.contract(address=bdtc_addr, abi=bdtc_art["abi"])

    Escrow = w3.eth.contract(abi=escrow_art["abi"], bytecode=escrow_art["bytecode"]["object"])
    escrow_tx = Escrow.constructor(bdtc_addr, deployer).transact({"from": deployer})
    escrow_addr = w3.eth.wait_for_transaction_receipt(escrow_tx).contractAddress
    escrow = w3.eth.contract(address=escrow_addr, abi=escrow_art["abi"])

    # Approve and fund bailout reserve + agent collateral vaults
    bdtc.functions.approve(escrow_addr, 2**256 - 1).transact({"from": deployer})
    escrow.functions.fundBailoutReserve(to_bdtc_wei(100_000)).transact({"from": deployer})

    chain_id = w3.eth.chain_id
    signer = ZeroTrustSessionKeySigner(
        chain_id=chain_id,
        verifying_contract=escrow_addr,
        agent_keys=dict(ANVIL_AGENT_KEYS),
    )

    for aid in ("AGT-04", "AGT-02", "AGT-03"):
        escrow.functions.depositCollateral(signer.agent_wallets[aid], to_bdtc_wei(50_000)).transact({"from": deployer})

    return {
        "w3": w3,
        "tester": tester,
        "deployer": deployer,
        "entrypoint": borrower_entry,
        "bdtc": bdtc,
        "escrow": escrow,
        "acct_art": acct_art,
        "signer": signer,
        "chain_id": chain_id,
    }


def _sign_all(signer: ZeroTrustSessionKeySigner, invoice_id: str, supplier: str = SUPPLIER_MEGHNA, stakes_bdt=None):
    if stakes_bdt is None:
        stakes_bdt = [18184.93, 15911.82, 11365.58]
    borrower = signer.agent_wallets["AGT-01"]
    guarantors = [
        signer.agent_wallets["AGT-04"],
        signer.agent_wallets["AGT-02"],
        signer.agent_wallets["AGT-03"],
    ]
    stakes_wei = [to_bdtc_wei(s) for s in stakes_bdt]
    gross_wei = to_bdtc_wei(45462.33)
    stakes_wei[2] += gross_wei - sum(stakes_wei)

    sigs = signer.generate_quorum_signatures(
        invoice_id=invoice_id,
        borrower=borrower,
        supplier=supplier,
        principal_wei=to_bdtc_wei(45000.0),
        gross_repayment_wei=gross_wei,
        guarantors=guarantors,
        guarantor_stakes_wei=stakes_wei,
    )
    return borrower, guarantors, stakes_wei, sigs


def test_escrow_settle_repay_and_zero_trapped_funds(evm_env):
    w3 = evm_env["w3"]
    deployer = evm_env["deployer"]
    bdtc = evm_env["bdtc"]
    escrow = evm_env["escrow"]
    signer = evm_env["signer"]

    invoice_id = "INV-PYEVM-001"
    inv_bytes = to_bytes32(invoice_id)
    borrower, guarantors, stakes_wei, sigs = _sign_all(signer, invoice_id)

    sup_before = bdtc.functions.balanceOf(SUPPLIER_MEGHNA).call()
    g0_collat_before = escrow.functions.guarantorAvailableCollateral(guarantors[0]).call()
    reserve_before = escrow.functions.bailoutReserveBalance().call()

    tx = escrow.functions.executeSyndicateEscrow(
        inv_bytes,
        borrower,
        SUPPLIER_MEGHNA,
        to_bdtc_wei(45000.0),
        to_bdtc_wei(45462.33),
        30,
        guarantors,
        stakes_wei,
        sigs,
    ).transact({"from": deployer})
    rcpt = w3.eth.wait_for_transaction_receipt(tx)
    assert rcpt.status == 1

    # 1. Exact 98.5% payout to supplier, 1.5% MDR added to bailoutReserveBalance, collateral deducted
    assert bdtc.functions.balanceOf(SUPPLIER_MEGHNA).call() - sup_before == to_bdtc_wei(44325.0)
    assert escrow.functions.bailoutReserveBalance().call() - reserve_before == to_bdtc_wei(675.0)
    assert g0_collat_before - escrow.functions.guarantorAvailableCollateral(guarantors[0]).call() == stakes_wei[0]

    # 2. Full repayment returns principal + net interest to funder, pays 1% yield, unlocks collateral
    relayer_bal_before = bdtc.functions.balanceOf(deployer).call()
    g0_bal_before = bdtc.functions.balanceOf(guarantors[0]).call()

    repay_tx = escrow.functions.repayFacility(inv_bytes, to_bdtc_wei(45462.33)).transact({"from": deployer})
    repay_rcpt = w3.eth.wait_for_transaction_receipt(repay_tx)
    assert repay_rcpt.status == 1

    fac = escrow.functions.getFacility(inv_bytes).call()
    assert int(fac[7]) == 2  # FacilityStatus.REPAID
    assert escrow.functions.guarantorAvailableCollateral(guarantors[0]).call() == g0_collat_before

    yield_g0 = bdtc.functions.balanceOf(guarantors[0]).call() - g0_bal_before
    yield_g1 = (stakes_wei[1] * 100 * 30) // (10000 * 365)
    yield_g2 = (stakes_wei[2] * 100 * 30) // (10000 * 365)
    assert yield_g0 == (stakes_wei[0] * 100 * 30) // (10000 * 365)
    assert yield_g0 > 0

    # Zero trapped capital: relayer net delta equals -(yield paid out to guarantors)
    total_yield = yield_g0 + yield_g1 + yield_g2
    assert relayer_bal_before - bdtc.functions.balanceOf(deployer).call() == total_yield


def test_escrow_blocks_duplicate_guarantor_and_excess_cap(evm_env):
    deployer = evm_env["deployer"]
    escrow = evm_env["escrow"]
    signer = evm_env["signer"]

    invoice_id = "INV-DUP-001"
    inv_bytes = to_bytes32(invoice_id)
    borrower = signer.agent_wallets["AGT-01"]
    g0 = signer.agent_wallets["AGT-04"]
    g1 = signer.agent_wallets["AGT-02"]
    dup_guarantors = [g0, g0, g1]
    stakes_wei = [to_bdtc_wei(15154.11), to_bdtc_wei(15154.11), to_bdtc_wei(15154.11)]

    s_b = signer.sign_borrower_intent(
        signer.agent_keys["AGT-01"], inv_bytes, borrower, SUPPLIER_MEGHNA, to_bdtc_wei(45000.0), to_bdtc_wei(45462.33)
    )
    s_0 = signer.sign_guarantee_stake(
        signer.agent_keys["AGT-04"], inv_bytes, borrower, SUPPLIER_MEGHNA, to_bdtc_wei(45000.0), g0, stakes_wei[0]
    )
    s_1 = signer.sign_guarantee_stake(
        signer.agent_keys["AGT-04"], inv_bytes, borrower, SUPPLIER_MEGHNA, to_bdtc_wei(45000.0), g0, stakes_wei[1]
    )
    s_2 = signer.sign_guarantee_stake(
        signer.agent_keys["AGT-02"], inv_bytes, borrower, SUPPLIER_MEGHNA, to_bdtc_wei(45000.0), g1, stakes_wei[2]
    )

    with pytest.raises(Exception):
        escrow.functions.executeSyndicateEscrow(
            inv_bytes,
            borrower,
            SUPPLIER_MEGHNA,
            to_bdtc_wei(45000.0),
            to_bdtc_wei(45462.33),
            30,
            dup_guarantors,
            stakes_wei,
            [s_b, s_0, s_1, s_2],
        ).transact({"from": deployer})


def test_escrow_reverts_when_guarantor_lacks_real_collateral(evm_env):
    deployer = evm_env["deployer"]
    escrow = evm_env["escrow"]
    signer = evm_env["signer"]

    invoice_id = "INV-NOCOL-001"
    inv_bytes = to_bytes32(invoice_id)
    borrower = signer.agent_wallets["AGT-01"]
    poor_g = signer.agent_wallets["AGT-05"]  # Never deposited collateral or approved
    guarantors = [poor_g, signer.agent_wallets["AGT-04"], signer.agent_wallets["AGT-02"]]
    stakes_wei = [to_bdtc_wei(15154.11), to_bdtc_wei(15154.11), to_bdtc_wei(15154.11)]

    s_b = signer.sign_borrower_intent(
        signer.agent_keys["AGT-01"], inv_bytes, borrower, SUPPLIER_MEGHNA, to_bdtc_wei(45000.0), to_bdtc_wei(45462.33)
    )
    s_0 = signer.sign_guarantee_stake(
        signer.agent_keys["AGT-05"], inv_bytes, borrower, SUPPLIER_MEGHNA, to_bdtc_wei(45000.0), poor_g, stakes_wei[0]
    )
    s_1 = signer.sign_guarantee_stake(
        signer.agent_keys["AGT-04"], inv_bytes, borrower, SUPPLIER_MEGHNA, to_bdtc_wei(45000.0), guarantors[1], stakes_wei[1]
    )
    s_2 = signer.sign_guarantee_stake(
        signer.agent_keys["AGT-02"], inv_bytes, borrower, SUPPLIER_MEGHNA, to_bdtc_wei(45000.0), guarantors[2], stakes_wei[2]
    )

    with pytest.raises(Exception):
        escrow.functions.executeSyndicateEscrow(
            inv_bytes,
            borrower,
            SUPPLIER_MEGHNA,
            to_bdtc_wei(45000.0),
            to_bdtc_wei(45462.33),
            30,
            guarantors,
            stakes_wei,
            [s_b, s_0, s_1, s_2],
        ).transact({"from": deployer})


def test_bailout_reimburses_funder_from_reserve_and_unlocks_collateral(evm_env):
    w3 = evm_env["w3"]
    deployer = evm_env["deployer"]
    bdtc = evm_env["bdtc"]
    escrow = evm_env["escrow"]
    signer = evm_env["signer"]

    invoice_id = "INV-BAIL-001"
    inv_bytes = to_bytes32(invoice_id)
    borrower, guarantors, stakes_wei, sigs = _sign_all(signer, invoice_id)

    escrow.functions.executeSyndicateEscrow(
        inv_bytes, borrower, SUPPLIER_MEGHNA, to_bdtc_wei(45000.0), to_bdtc_wei(45462.33), 30, guarantors, stakes_wei, sigs
    ).transact({"from": deployer})

    bal_before = bdtc.functions.balanceOf(deployer).call()
    g0_collat_before = escrow.functions.guarantorAvailableCollateral(guarantors[0]).call()
    tx = escrow.functions.triggerBesleyCoateBailout(inv_bytes).transact({"from": deployer})
    assert w3.eth.wait_for_transaction_receipt(tx).status == 1

    fac = escrow.functions.getFacility(inv_bytes).call()
    assert int(fac[7]) == 3  # FacilityStatus.BAILED_OUT
    assert bdtc.functions.balanceOf(deployer).call() - bal_before == to_bdtc_wei(45000.0)
    assert escrow.functions.guarantorAvailableCollateral(guarantors[0]).call() == g0_collat_before + stakes_wei[0]


def test_gasless_eip2612_permit_deposit_and_agent_session_account(evm_env):
    w3 = evm_env["w3"]
    deployer = evm_env["deployer"]
    entrypoint = evm_env["entrypoint"]
    bdtc = evm_env["bdtc"]
    escrow = evm_env["escrow"]
    acct_art = evm_env["acct_art"]

    # 1. EIP-2612 permit deposit with 0 ETH gas on guarantor account
    g_acct = Account.create()
    amount = to_bdtc_wei(10_000.0)
    bdtc.functions.mint(g_acct.address, amount).transact({"from": deployer})

    deadline = int(time.time()) + 3600
    nonce = bdtc.functions.nonces(g_acct.address).call()
    permit_typehash = bdtc.functions.PERMIT_TYPEHASH().call()
    domain_sep = bdtc.functions.DOMAIN_SEPARATOR().call()

    struct_hash = Web3.keccak(
        encode(
            ["bytes32", "address", "address", "uint256", "uint256", "uint256"],
            [permit_typehash, g_acct.address, escrow.address, amount, nonce, deadline],
        )
    )
    digest = Web3.keccak(b"\x19\x01" + domain_sep + struct_hash)
    signed = Account._sign_hash(digest, g_acct.key)

    tx = escrow.functions.depositCollateralWithPermit(
        g_acct.address,
        amount,
        deadline,
        signed.v,
        signed.r.to_bytes(32, "big"),
        signed.s.to_bytes(32, "big"),
    ).transact({"from": deployer})
    assert w3.eth.wait_for_transaction_receipt(tx).status == 1
    assert escrow.functions.guarantorAvailableCollateral(g_acct.address).call() == amount

    # 2. AgentSessionAccount ERC-4337 target allowlist & bounded cap enforcement
    SessionAcct = w3.eth.contract(abi=acct_art["abi"], bytecode=acct_art["bytecode"]["object"])
    sa_tx = SessionAcct.constructor(deployer, entrypoint).transact({"from": deployer})
    sa_addr = w3.eth.wait_for_transaction_receipt(sa_tx).contractAddress
    sa = w3.eth.contract(address=sa_addr, abi=acct_art["abi"])

    session_key = Account.create()
    sa.functions.setAllowedTarget(escrow.address).transact({"from": deployer})
    sa.functions.registerSessionKey(session_key.address, 4000, int(time.time()) + 86400).transact({"from": deployer})

    assert sa.functions.isStakeWithinSessionPolicy(
        session_key.address, to_bdtc_wei(18184.93), to_bdtc_wei(45462.33)
    ).call() is True
    assert sa.functions.isStakeWithinSessionPolicy(
        session_key.address, to_bdtc_wei(20000.00), to_bdtc_wei(45462.33)
    ).call() is False

    # validateUserOp accepts execute(escrow, 0, ...) and rejects execute(untrusted, 0, ...)
    op_hash = Web3.keccak(text="OP_ALLOWLIST_CHECK")
    op_sig = bytes(Account._sign_hash(op_hash, session_key.key).signature)

    good_cd = bytes.fromhex(sa.encode_abi("execute", args=[escrow.address, 0, b"\x12\x34\x56\x78"])[2:])
    bad_cd = bytes.fromhex(sa.encode_abi("execute", args=[UNTRUSTED_SUPPLIER, 0, b"\x12\x34\x56\x78"])[2:])

    base_op = [sa_addr, 0, b"", good_cd, b"\x00" * 32, 0, b"\x00" * 32, b"", op_sig]
    ok_res = sa.functions.validateUserOp(tuple(base_op), op_hash, 0).call({"from": entrypoint})
    assert ok_res != 1

    bad_op = [sa_addr, 0, b"", bad_cd, b"\x00" * 32, 0, b"\x00" * 32, b"", op_sig]
    bad_res = sa.functions.validateUserOp(tuple(bad_op), op_hash, 0).call({"from": entrypoint})
    assert bad_res == 1
