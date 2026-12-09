# -*- coding: utf-8 -*-
"""
In-process PyEVM verification of the KendraFi Solidity contracts (contract pack v1.1).

Deploys the compiled 0.8.20 (Paris) bytecode from contracts/out/ into eth-tester and checks:
- Full-terms EIP-712 consent (BorrowerIntent/GuaranteeStake over hashFacilityTerms) and
  Python/Solidity terms-hash parity against a fixed cross-runtime fixture
- Capital-pool funding: only the relayer may fund, only borrower or relayer may submit
- Duplicate guarantor rejection and real collateral locking
- Full repayment unlock + peer yield + zero trapped capital
- AgentSessionAccount ERC-4337 validation and EIP-2612 permit deposit
"""

from __future__ import annotations

import importlib.util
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
    ZeroTrustSessionKeySigner,
    build_facility_terms,
    facility_terms_tuple,
    hash_facility_terms,
    to_bdtc_wei,
    to_bytes32,
)

ROOT = Path(__file__).resolve().parent.parent
CONTRACTS_OUT = ROOT / "contracts" / "out"
SUPPLIER_MEGHNA = Web3.to_checksum_address("0x71c0000000000000000000000000000000000a91")
UNTRUSTED_SUPPLIER = Web3.to_checksum_address("0xDead00000000000000000000000000000000Beef")
ZERO_ADDRESS = "0x0000000000000000000000000000000000000000"
CANONICAL_STAKES_BDT = [18184.93, 15911.82, 11365.58]

# Cross-runtime fixture: the same constant is asserted in contracts/test/KendraEscrow.t.sol.
TERMS_HASH_FIXTURE = "0xbaab8c3fb01b5b7b7f305a4935a65180463cd8d286e7e885e4b5313b7f3c7c48"


def _fixture_terms() -> dict:
    return build_facility_terms(
        invoice_id="INV-2026-DHAKA-001",
        borrower="0x" + "11" * 20,
        supplier=SUPPLIER_MEGHNA,
        funder="0x" + "99" * 20,
        principal=to_bdtc_wei(45000),
        gross_repayment=to_bdtc_wei(45462.33),
        tenor_days=30,
        grace_days=3,
        peer_yield_apr_bps=100,
        deadline=1767225600,
        guarantors=["0x" + "44" * 20, "0x" + "22" * 20, "0x" + "33" * 20],
        guarantor_stakes=[to_bdtc_wei(s) for s in CANONICAL_STAKES_BDT],
        risk_report_hash=Web3.keccak(text="risk"),
        zk_proof_hash=Web3.keccak(text="zk"),
        model_version="kendrafi-risk-v1",
    )


def _load_artifact(sol_file: str, contract_name: str) -> dict:
    path = CONTRACTS_OUT / sol_file / f"{contract_name}.json"
    if not path.exists():
        pytest.skip(f"Compiled contract artifact missing: {path}")
    return json.loads(path.read_text(encoding="utf-8"))


def _load_pack_reference():
    spec = importlib.util.spec_from_file_location(
        "utility_reference_v1", ROOT / "docs" / "superpowers" / "contracts" / "utility_reference_v1.py"
    )
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


@pytest.fixture
def evm_env():
    backend = PyEVMBackend()
    tester = EthereumTester(backend=backend)
    w3 = Web3(EthereumTesterProvider(tester))

    accounts = w3.eth.accounts
    deployer = accounts[0]  # relayer / demo capital pool
    entrypoint = accounts[1]

    bdtc_art = _load_artifact("MockBDTc.sol", "MockBDTc")
    escrow_art = _load_artifact("KendraEscrow.sol", "KendraEscrow")
    acct_art = _load_artifact("AgentSessionAccount.sol", "AgentSessionAccount")

    Bdtc = w3.eth.contract(abi=bdtc_art["abi"], bytecode=bdtc_art["bytecode"]["object"])
    bdtc_addr = w3.eth.wait_for_transaction_receipt(Bdtc.constructor().transact({"from": deployer})).contractAddress
    bdtc = w3.eth.contract(address=bdtc_addr, abi=bdtc_art["abi"])

    Escrow = w3.eth.contract(abi=escrow_art["abi"], bytecode=escrow_art["bytecode"]["object"])
    escrow_addr = w3.eth.wait_for_transaction_receipt(
        Escrow.constructor(bdtc_addr, deployer).transact({"from": deployer})
    ).contractAddress
    escrow = w3.eth.contract(address=escrow_addr, abi=escrow_art["abi"])

    bdtc.functions.approve(escrow_addr, 2**256 - 1).transact({"from": deployer})

    signer = ZeroTrustSessionKeySigner(
        chain_id=w3.eth.chain_id, verifying_contract=escrow_addr, agent_keys=dict(ANVIL_AGENT_KEYS)
    )
    for aid in ("AGT-04", "AGT-02", "AGT-03"):
        escrow.functions.depositCollateral(signer.agent_wallets[aid], to_bdtc_wei(50_000)).transact({"from": deployer})
    # Governance-registered Kendra membership; EOA agents sign for themselves.
    for aid in ("AGT-01", "AGT-02", "AGT-03", "AGT-04", "AGT-05"):
        wallet = signer.agent_wallets[aid]
        escrow.functions.registerAgentSessionSigner(wallet, wallet).transact({"from": deployer})

    return {
        "w3": w3,
        "tester": tester,
        "deployer": deployer,
        "entrypoint": entrypoint,
        "bdtc": bdtc,
        "escrow": escrow,
        "acct_art": acct_art,
        "signer": signer,
    }


def _canonical_terms(env, invoice_id: str, **overrides) -> dict:
    signer = env["signer"]
    w3 = env["w3"]
    kwargs = dict(
        invoice_id=invoice_id,
        borrower=signer.agent_wallets["AGT-01"],
        supplier=SUPPLIER_MEGHNA,
        funder=env["deployer"],
        principal=to_bdtc_wei(45000.0),
        gross_repayment=to_bdtc_wei(45462.33),
        tenor_days=30,
        guarantors=[signer.agent_wallets[a] for a in ("AGT-04", "AGT-02", "AGT-03")],
        guarantor_stakes=[to_bdtc_wei(s) for s in CANONICAL_STAKES_BDT],
        deadline=w3.eth.get_block("latest")["timestamp"] + 3600,
    )
    kwargs.update(overrides)
    return build_facility_terms(**kwargs)


def _sign(env, terms: dict, guarantor_ids=("AGT-04", "AGT-02", "AGT-03")):
    return env["signer"].generate_quorum_signatures(terms=terms, guarantor_agent_ids=list(guarantor_ids))


def _execute(env, terms: dict, sigs, sender=None):
    return env["escrow"].functions.executeSyndicateEscrow(facility_terms_tuple(terms), sigs).transact(
        {"from": sender or env["deployer"]}
    )


# ------------------------------------------------------------------ hashing and units (C1)


def test_python_terms_hash_matches_cross_runtime_fixture():
    assert "0x" + hash_facility_terms(_fixture_terms()).hex() == TERMS_HASH_FIXTURE


def test_solidity_terms_hash_matches_python_hash(evm_env):
    on_chain = evm_env["escrow"].functions.hashFacilityTerms(facility_terms_tuple(_fixture_terms())).call()
    assert "0x" + on_chain.hex() == TERMS_HASH_FIXTURE


def test_to_bdtc_wei_matches_pack_bdt_to_minor():
    ref = _load_pack_reference()
    for amount in (45000, 45462.33, 18184.93, 1.005, 2.675, 0.015, 37.365):
        assert to_bdtc_wei(amount) == ref.bdt_to_minor(amount), amount


def test_invoice_and_model_version_use_utf8_keccak():
    terms = _fixture_terms()
    assert terms["invoiceId"] == Web3.keccak(text="INV-2026-DHAKA-001") == to_bytes32("INV-2026-DHAKA-001")
    assert terms["modelVersion"] == Web3.keccak(text="kendrafi-risk-v1")


# ------------------------------------------------------------------ origination and repayment


def test_escrow_settle_repay_and_zero_trapped_funds(evm_env):
    w3, deployer, bdtc, escrow = evm_env["w3"], evm_env["deployer"], evm_env["bdtc"], evm_env["escrow"]
    terms = _canonical_terms(evm_env, "INV-PYEVM-001")
    inv = terms["invoiceId"]
    guarantors = terms["guarantors"]
    stakes = terms["guarantorStakes"]

    sup_before = bdtc.functions.balanceOf(SUPPLIER_MEGHNA).call()
    g0_collat_before = escrow.functions.guarantorAvailableCollateral(guarantors[0]).call()

    assert w3.eth.wait_for_transaction_receipt(_execute(evm_env, terms, _sign(evm_env, terms))).status == 1
    assert bdtc.functions.balanceOf(SUPPLIER_MEGHNA).call() - sup_before == to_bdtc_wei(44325.0)
    assert g0_collat_before - escrow.functions.guarantorAvailableCollateral(guarantors[0]).call() == stakes[0]
    assert escrow.functions.facilityFunder(inv).call() == deployer
    assert escrow.functions.facilityTermsHash(inv).call() == hash_facility_terms(terms)

    relayer_before = bdtc.functions.balanceOf(deployer).call()
    g0_bal_before = bdtc.functions.balanceOf(guarantors[0]).call()
    repay = escrow.functions.repayFacility(inv, to_bdtc_wei(45462.33)).transact({"from": deployer})
    assert w3.eth.wait_for_transaction_receipt(repay).status == 1

    assert int(escrow.functions.getFacility(inv).call()[7]) == 2  # REPAID
    assert escrow.functions.guarantorAvailableCollateral(guarantors[0]).call() == g0_collat_before
    yields = [(s * 100 * 30) // (10000 * 365) for s in stakes]
    assert bdtc.functions.balanceOf(guarantors[0]).call() - g0_bal_before == yields[0] > 0
    # Zero trapped capital: the pool's net delta is exactly the peer yield it paid.
    assert relayer_before - bdtc.functions.balanceOf(deployer).call() == sum(yields)


def test_mutated_terms_are_rejected(evm_env):
    terms = _canonical_terms(evm_env, "INV-MUT-001")
    sigs = _sign(evm_env, terms)
    for field, value in (
        ("tenorDays", 31),
        ("graceDays", 4),
        ("peerYieldAprBps", 101),
        ("deadline", terms["deadline"] + 1),
        ("riskReportHash", Web3.keccak(text="other")),
    ):
        with pytest.raises(Exception, match="INVALID_BORROWER_EIP712_SIGNATURE"):
            _execute(evm_env, {**terms, field: value}, sigs)


def test_unauthorized_funder_and_caller_are_rejected(evm_env):
    signer = evm_env["signer"]
    terms = _canonical_terms(evm_env, "INV-FUNDER-001", funder=signer.agent_wallets["AGT-01"])
    with pytest.raises(Exception, match="UNAUTHORIZED_FUNDER"):
        _execute(evm_env, terms, _sign(evm_env, terms))

    terms = _canonical_terms(evm_env, "INV-CALLER-001")
    with pytest.raises(Exception, match="UNAUTHORIZED_CALLER"):
        _execute(evm_env, terms, _sign(evm_env, terms), sender=evm_env["entrypoint"])


def test_escrow_blocks_duplicate_guarantor(evm_env):
    signer = evm_env["signer"]
    g0 = signer.agent_wallets["AGT-04"]
    terms = _canonical_terms(
        evm_env, "INV-DUP-001", guarantors=[g0, g0, signer.agent_wallets["AGT-02"]]
    )
    with pytest.raises(Exception, match="DUPLICATE_GUARANTOR"):
        _execute(evm_env, terms, _sign(evm_env, terms, ("AGT-04", "AGT-04", "AGT-02")))


def test_escrow_reverts_when_guarantor_lacks_real_collateral(evm_env):
    signer = evm_env["signer"]
    guarantors = [signer.agent_wallets[a] for a in ("AGT-05", "AGT-04", "AGT-02")]  # AGT-05 never deposited
    terms = _canonical_terms(evm_env, "INV-NOCOL-001", guarantors=guarantors)
    with pytest.raises(Exception):
        _execute(evm_env, terms, _sign(evm_env, terms, ("AGT-05", "AGT-04", "AGT-02")))


def _time_travel(env, seconds: int):
    now = env["w3"].eth.get_block("latest")["timestamp"]
    env["tester"].time_travel(now + seconds)
    env["tester"].mine_blocks(1)


def test_partial_default_liquidates_outstanding_and_returns_residual(evm_env):
    deployer, bdtc, escrow = evm_env["deployer"], evm_env["bdtc"], evm_env["escrow"]
    terms = _canonical_terms(evm_env, "INV-DEFAULT-001")
    inv, guarantors, stakes = terms["invoiceId"], terms["guarantors"], terms["guarantorStakes"]
    _execute(evm_env, terms, _sign(evm_env, terms))
    repaid = to_bdtc_wei(15000)
    escrow.functions.repayFacility(inv, repaid).transact({"from": deployer})

    with pytest.raises(Exception, match="DEFAULT_BEFORE_GRACE_END"):
        escrow.functions.liquidateDefault(inv).transact({"from": deployer})
    _time_travel(evm_env, (30 + 3) * 86400 + 10)

    free_before = [escrow.functions.guarantorAvailableCollateral(g).call() for g in guarantors]
    pool_before = bdtc.functions.balanceOf(deployer).call()
    escrow.functions.liquidateDefault(inv).transact({"from": deployer})

    gross = terms["grossRepayment"]
    outstanding = gross - repaid
    assert bdtc.functions.balanceOf(deployer).call() - pool_before == repaid + outstanding
    residual = [escrow.functions.guarantorAvailableCollateral(g).call() - f for g, f in zip(guarantors, free_before)]
    assert sum(residual) == gross - outstanding
    assert [s_ - r for s_, r in zip(stakes, residual)][:2] == [s_ * outstanding // gross for s_ in stakes[:2]]
    assert int(escrow.functions.getFacility(inv).call()[7]) == 5  # DEFAULTED
    with pytest.raises(Exception, match="FACILITY_NOT_ACTIVE"):
        escrow.functions.liquidateDefault(inv).transact({"from": deployer})


def test_monsoon_grace_extends_due_date_once_and_keeps_collateral_locked(evm_env):
    deployer, escrow = evm_env["deployer"], evm_env["escrow"]
    terms = _canonical_terms(evm_env, "INV-MONSOON-001")
    inv = terms["invoiceId"]
    _execute(evm_env, terms, _sign(evm_env, terms))
    due = escrow.functions.dueAt(inv).call()
    attestation = Web3.keccak(text="TEST-LABELLED weather attestation")

    with pytest.raises(Exception, match="ONLY_RELAYER"):
        escrow.functions.extendMonsoonGrace(inv, attestation).transact({"from": evm_env["entrypoint"]})
    escrow.functions.extendMonsoonGrace(inv, attestation).transact({"from": deployer})
    assert escrow.functions.dueAt(inv).call() - due == 14 * 86400
    assert escrow.functions.weatherAttestationHash(inv).call() == attestation
    assert sum(escrow.functions.collateralLockedAmounts(inv, i).call() for i in range(3)) == terms["grossRepayment"]
    with pytest.raises(Exception, match="GRACE_ALREADY_EXTENDED"):
        escrow.functions.extendMonsoonGrace(inv, attestation).transact({"from": deployer})


def test_legacy_bailout_is_not_in_the_abi(evm_env):
    names = {f.get("name") for f in evm_env["escrow"].abi}
    assert "triggerBesleyCoateBailout" not in names
    assert "fundBailoutReserve" not in names


# ------------------------------------------------------------------ account and permit


def test_gasless_eip2612_permit_deposit_and_agent_session_account(evm_env):
    w3, deployer, entrypoint = evm_env["w3"], evm_env["deployer"], evm_env["entrypoint"]
    bdtc, escrow, acct_art = evm_env["bdtc"], evm_env["escrow"], evm_env["acct_art"]

    g_acct = Account.create()
    amount = to_bdtc_wei(10_000.0)
    bdtc.functions.mint(g_acct.address, amount).transact({"from": deployer})
    deadline = int(time.time()) + 3600
    struct_hash = Web3.keccak(
        encode(
            ["bytes32", "address", "address", "uint256", "uint256", "uint256"],
            [
                bdtc.functions.PERMIT_TYPEHASH().call(),
                g_acct.address,
                escrow.address,
                amount,
                bdtc.functions.nonces(g_acct.address).call(),
                deadline,
            ],
        )
    )
    digest = Web3.keccak(b"\x19\x01" + bdtc.functions.DOMAIN_SEPARATOR().call() + struct_hash)
    signed = Account._sign_hash(digest, g_acct.key)
    tx = escrow.functions.depositCollateralWithPermit(
        g_acct.address, amount, deadline, signed.v, signed.r.to_bytes(32, "big"), signed.s.to_bytes(32, "big")
    ).transact({"from": deployer})
    assert w3.eth.wait_for_transaction_receipt(tx).status == 1
    assert escrow.functions.guarantorAvailableCollateral(g_acct.address).call() == amount

    SessionAcct = w3.eth.contract(abi=acct_art["abi"], bytecode=acct_art["bytecode"]["object"])
    sa_addr = w3.eth.wait_for_transaction_receipt(
        SessionAcct.constructor(deployer, entrypoint).transact({"from": deployer})
    ).contractAddress
    sa = w3.eth.contract(address=sa_addr, abi=acct_art["abi"])
    session_key = Account.create()
    sa.functions.setAllowedTarget(escrow.address).transact({"from": deployer})
    sa.functions.registerSessionKey(session_key.address, 4000, int(time.time()) + 86400).transact({"from": deployer})
    assert sa.functions.isStakeWithinSessionPolicy(session_key.address, to_bdtc_wei(18184.93), to_bdtc_wei(45462.33)).call()
    assert not sa.functions.isStakeWithinSessionPolicy(session_key.address, to_bdtc_wei(20000), to_bdtc_wei(45462.33)).call()

    op_hash = Web3.keccak(text="OP_ALLOWLIST_CHECK")
    op_sig = bytes(Account._sign_hash(op_hash, session_key.key).signature)
    repay_inner = bytes.fromhex(escrow.encode_abi("repayFacility", args=[b"\x01" * 32, 1])[2:])
    good_cd = bytes.fromhex(sa.encode_abi("execute", args=[escrow.address, 0, repay_inner])[2:])
    bad_cd = bytes.fromhex(sa.encode_abi("execute", args=[UNTRUSTED_SUPPLIER, 0, repay_inner])[2:])
    op = lambda cd: (sa_addr, 0, b"", cd, b"\x00" * 32, 0, b"\x00" * 32, b"", op_sig)  # noqa: E731
    assert sa.functions.validateUserOp(op(good_cd), op_hash, 0).call({"from": entrypoint}) != 1
    assert sa.functions.validateUserOp(op(bad_cd), op_hash, 0).call({"from": entrypoint}) == 1


# ------------------------------------------------------------------ bounded authority (C2)


def test_unregistered_agent_is_rejected(evm_env):
    escrow, deployer, signer = evm_env["escrow"], evm_env["deployer"], evm_env["signer"]
    terms = _canonical_terms(evm_env, "INV-UNREG-001")
    sigs = _sign(evm_env, terms)
    escrow.functions.registerAgentSessionSigner(signer.agent_wallets["AGT-03"], ZERO_ADDRESS).transact({"from": deployer})
    assert escrow.functions.isKendraAgent(signer.agent_wallets["AGT-03"]).call() is False
    with pytest.raises(Exception, match="UNREGISTERED_KENDRA_AGENT"):
        _execute(evm_env, terms, sigs)


def test_session_key_cannot_approve_tokens_or_call_other_selectors(evm_env):
    w3, deployer, entrypoint = evm_env["w3"], evm_env["deployer"], evm_env["entrypoint"]
    bdtc, escrow, acct_art = evm_env["bdtc"], evm_env["escrow"], evm_env["acct_art"]
    SessionAcct = w3.eth.contract(abi=acct_art["abi"], bytecode=acct_art["bytecode"]["object"])
    sa_addr = w3.eth.wait_for_transaction_receipt(
        SessionAcct.constructor(deployer, entrypoint).transact({"from": deployer})
    ).contractAddress
    sa = w3.eth.contract(address=sa_addr, abi=acct_art["abi"])
    key = Account.create()
    sa.functions.setAllowedTarget(escrow.address).transact({"from": deployer})
    sa.functions.registerSessionKey(key.address, 4000, int(time.time()) + 86400).transact({"from": deployer})

    def validation(dest, inner_hex: str) -> int:
        cd = bytes.fromhex(sa.encode_abi("execute", args=[dest, 0, bytes.fromhex(inner_hex[2:])])[2:])
        op_hash = Web3.keccak(cd)
        sig = bytes(Account._sign_hash(op_hash, key.key).signature)
        op = (sa_addr, 0, b"", cd, b"\x00" * 32, 0, b"\x00" * 32, b"", sig)
        return sa.functions.validateUserOp(op, op_hash, 0).call({"from": entrypoint})

    assert validation(escrow.address, escrow.encode_abi("repayFacility", args=[b"\x01" * 32, 1])) & (2**160 - 1) == 0
    assert validation(bdtc.address, bdtc.encode_abi("approve", args=[escrow.address, 1])) == 1
    assert validation(escrow.address, escrow.encode_abi("withdrawCollateral", args=[1])) == 1
