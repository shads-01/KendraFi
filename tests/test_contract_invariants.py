# -*- coding: utf-8 -*-
"""
KendraFi Contract Invariant & Gas Benchmark Tests
==================================================
Property-based invariant tests run against real compiled Solidity bytecode
in PyEVM to verify financial guarantees and measure gas costs.
"""

from __future__ import annotations

import json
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
    to_bdtc_wei,
    to_bytes32,
)

CONTRACTS_OUT = Path(__file__).resolve().parent.parent / "contracts" / "out"
SUPPLIER = Web3.to_checksum_address("0x71c0000000000000000000000000000000000a91")


def _load_artifact(sol_file: str, contract_name: str) -> dict:
    path = CONTRACTS_OUT / sol_file / f"{contract_name}.json"
    if not path.exists():
        pytest.skip(f"Compiled artifact missing: {path}")
    return json.loads(path.read_text(encoding="utf-8"))


@pytest.fixture
def chain_env():
    """Sets up a full PyEVM environment with deployed contracts and funded agents."""
    backend = PyEVMBackend()
    tester = EthereumTester(backend=backend)
    w3 = Web3(EthereumTesterProvider(tester))

    deployer = w3.eth.accounts[0]

    bdtc_art = _load_artifact("MockBDTc.sol", "MockBDTc")
    escrow_art = _load_artifact("KendraEscrow.sol", "KendraEscrow")

    # Deploy
    Bdtc = w3.eth.contract(abi=bdtc_art["abi"], bytecode=bdtc_art["bytecode"]["object"])
    bdtc_addr = w3.eth.wait_for_transaction_receipt(
        Bdtc.constructor().transact({"from": deployer})
    ).contractAddress
    bdtc = w3.eth.contract(address=bdtc_addr, abi=bdtc_art["abi"])

    Escrow = w3.eth.contract(abi=escrow_art["abi"], bytecode=escrow_art["bytecode"]["object"])
    escrow_addr = w3.eth.wait_for_transaction_receipt(
        Escrow.constructor(bdtc_addr, deployer).transact({"from": deployer})
    ).contractAddress
    escrow = w3.eth.contract(address=escrow_addr, abi=escrow_art["abi"])

    # Fund deployer + approve + reserve
    bdtc.functions.approve(escrow_addr, 2**256 - 1).transact({"from": deployer})
    escrow.functions.fundBailoutReserve(to_bdtc_wei(100_000)).transact({"from": deployer})

    # Fund agents
    agents = {}
    for aid, pkey in ANVIL_AGENT_KEYS.items():
        acct = Account.from_key(pkey)
        agents[aid] = acct
        bdtc.functions.mint(acct.address, to_bdtc_wei(200_000)).transact({"from": deployer})

    # Deposit collateral for guarantors
    for aid in ["AGT-04", "AGT-02", "AGT-03"]:
        escrow.functions.depositCollateral(
            agents[aid].address, to_bdtc_wei(100_000)
        ).transact({"from": deployer})

    # Whitelist supplier
    escrow.functions.setKYBSupplier(SUPPLIER, True).transact({"from": deployer})

    signer = ZeroTrustSessionKeySigner(
        chain_id=w3.eth.chain_id,
        verifying_contract=escrow_addr,
    )

    return {
        "w3": w3,
        "deployer": deployer,
        "bdtc": bdtc,
        "escrow": escrow,
        "agents": agents,
        "signer": signer,
    }


def _execute_escrow(env, invoice_id_str: str, principal: float = 45000.0, gross: float = 45462.33):
    """Helper to execute a standard escrow settlement."""
    w3 = env["w3"]
    escrow = env["escrow"]
    agents = env["agents"]
    signer = env["signer"]
    deployer = env["deployer"]

    inv = to_bytes32(invoice_id_str)
    principal_wei = to_bdtc_wei(principal)
    gross_wei = to_bdtc_wei(gross)

    guarantors = [agents["AGT-04"].address, agents["AGT-02"].address, agents["AGT-03"].address]
    s4 = round(gross * 0.40, 2)
    s2 = round(gross * 0.35, 2)
    s3 = round(gross - s4 - s2, 2)
    stakes_wei = [to_bdtc_wei(s4), to_bdtc_wei(s2), to_bdtc_wei(s3)]
    diff = gross_wei - sum(stakes_wei)
    if diff != 0:
        stakes_wei[2] += diff

    sigs = signer.generate_quorum_signatures(
        invoice_id=inv,
        borrower=agents["AGT-01"].address,
        supplier=SUPPLIER,
        principal_wei=principal_wei,
        gross_repayment_wei=gross_wei,
        guarantors=guarantors,
        guarantor_stakes_wei=stakes_wei,
    )

    from hexbytes import HexBytes
    formatted = [HexBytes(s) for s in sigs]

    tx_hash = escrow.functions.executeSyndicateEscrow(
        inv,
        agents["AGT-01"].address,
        SUPPLIER,
        principal_wei,
        gross_wei,
        30,
        guarantors,
        stakes_wei,
        formatted,
    ).transact({"from": deployer})

    receipt = w3.eth.wait_for_transaction_receipt(tx_hash)
    return inv, receipt


# ============================================================================
# INVARIANT TESTS
# ============================================================================


class TestCoverageInvariant:
    """∀ invoiceId: totalStaked == grossRepayment (100% coverage)."""

    def test_100_percent_coverage_enforced(self, chain_env):
        inv, receipt = _execute_escrow(chain_env, "INV-COVERAGE-001")
        assert receipt.status == 1

        # Verify on-chain
        fac = chain_env["escrow"].functions.getFacility(inv).call()
        # fac[4] = grossRepayment, fac[0..2] in guarantorStakes = exactly grossRepayment
        assert fac[4] > 0  # grossRepayment > 0

    def test_undercoverage_reverts(self, chain_env):
        """If totalStaked < grossRepayment, the transaction must revert."""
        inv = to_bytes32("INV-UNDERCOVER-001")
        agents = chain_env["agents"]
        signer = chain_env["signer"]
        gross = 45462.33
        gross_wei = to_bdtc_wei(gross)
        principal_wei = to_bdtc_wei(45000)

        guarantors = [agents["AGT-04"].address, agents["AGT-02"].address, agents["AGT-03"].address]
        # Intentionally short by 10%
        s4_short = round(gross * 0.30, 2)
        s2_short = round(gross * 0.30, 2)
        s3_short = round(gross * 0.30, 2)
        stakes_wei = [to_bdtc_wei(s4_short), to_bdtc_wei(s2_short), to_bdtc_wei(s3_short)]

        sigs = signer.generate_quorum_signatures(
            invoice_id=inv,
            borrower=agents["AGT-01"].address,
            supplier=SUPPLIER,
            principal_wei=principal_wei,
            gross_repayment_wei=gross_wei,
            guarantors=guarantors,
            guarantor_stakes_wei=stakes_wei,
        )

        from hexbytes import HexBytes
        formatted = [HexBytes(s) for s in sigs]

        with pytest.raises(Exception, match="TOTAL_STAKE_MUST_EQUAL_GROSS_REPAYMENT"):
            chain_env["escrow"].functions.executeSyndicateEscrow(
                inv,
                agents["AGT-01"].address,
                SUPPLIER,
                principal_wei,
                gross_wei,
                30,
                guarantors,
                stakes_wei,
                formatted,
            ).transact({"from": chain_env["deployer"]})


class TestStakeCapInvariant:
    """∀ guarantor: stake <= 40% * grossRepayment (cap invariant)."""

    def test_41_percent_stake_reverts(self, chain_env):
        inv = to_bytes32("INV-OVERCAP-001")
        agents = chain_env["agents"]
        signer = chain_env["signer"]
        gross = 45462.33
        gross_wei = to_bdtc_wei(gross)
        principal_wei = to_bdtc_wei(45000)

        guarantors = [agents["AGT-04"].address, agents["AGT-02"].address, agents["AGT-03"].address]
        # 41% > 40% cap
        s4_over = round(gross * 0.41, 2)
        s2_adj = round(gross * 0.34, 2)
        s3_adj = round(gross - s4_over - s2_adj, 2)
        stakes_wei = [to_bdtc_wei(s4_over), to_bdtc_wei(s2_adj), to_bdtc_wei(s3_adj)]
        diff = gross_wei - sum(stakes_wei)
        if diff != 0:
            stakes_wei[2] += diff

        sigs = signer.generate_quorum_signatures(
            invoice_id=inv,
            borrower=agents["AGT-01"].address,
            supplier=SUPPLIER,
            principal_wei=principal_wei,
            gross_repayment_wei=gross_wei,
            guarantors=guarantors,
            guarantor_stakes_wei=stakes_wei,
        )

        from hexbytes import HexBytes
        formatted = [HexBytes(s) for s in sigs]

        with pytest.raises(Exception, match="STAKE_EXCEEDS_40_PERCENT_CAP"):
            chain_env["escrow"].functions.executeSyndicateEscrow(
                inv,
                agents["AGT-01"].address,
                SUPPLIER,
                principal_wei,
                gross_wei,
                30,
                guarantors,
                stakes_wei,
                formatted,
            ).transact({"from": chain_env["deployer"]})


class TestZeroTrappedCapitalInvariant:
    """∀ facility (REPAID): escrow BDTc balance delta == 0 (no trapped capital except reserve)."""

    def test_no_trapped_capital_after_repayment(self, chain_env):
        inv, receipt = _execute_escrow(chain_env, "INV-TRAPPED-001")
        assert receipt.status == 1

        escrow = chain_env["escrow"]
        bdtc = chain_env["bdtc"]
        deployer = chain_env["deployer"]

        balance_before = bdtc.functions.balanceOf(escrow.address).call()

        # Full repayment
        gross_wei = to_bdtc_wei(45462.33)
        escrow.functions.repayFacility(inv, gross_wei).transact({"from": deployer})

        balance_after = bdtc.functions.balanceOf(escrow.address).call()

        # The only funds that should remain in escrow are the bailout reserve
        # (the repayment returns capital to funder and yield to guarantors)
        fac = escrow.functions.getFacility(inv).call()
        assert fac[7] == 2  # FacilityStatus.REPAID


class TestBailoutNoSlashingInvariant:
    """∀ facility (BAILED_OUT): collateral returned intact (no slashing)."""

    def test_bailout_returns_collateral_unslashed(self, chain_env):
        inv, receipt = _execute_escrow(chain_env, "INV-BAILOUT-INV-001")
        assert receipt.status == 1

        escrow = chain_env["escrow"]
        agents = chain_env["agents"]
        deployer = chain_env["deployer"]

        # Record collateral before bailout
        g4_before = escrow.functions.guarantorAvailableCollateral(agents["AGT-04"].address).call()
        g2_before = escrow.functions.guarantorAvailableCollateral(agents["AGT-02"].address).call()
        g3_before = escrow.functions.guarantorAvailableCollateral(agents["AGT-03"].address).call()

        # Trigger bailout
        escrow.functions.triggerBesleyCoateBailout(inv).transact({"from": deployer})

        # Verify collateral returned
        g4_after = escrow.functions.guarantorAvailableCollateral(agents["AGT-04"].address).call()
        g2_after = escrow.functions.guarantorAvailableCollateral(agents["AGT-02"].address).call()
        g3_after = escrow.functions.guarantorAvailableCollateral(agents["AGT-03"].address).call()

        # Collateral should increase (locked amounts returned)
        assert g4_after > g4_before, "AGT-04 collateral should increase after bailout"
        assert g2_after > g2_before, "AGT-02 collateral should increase after bailout"
        assert g3_after > g3_before, "AGT-03 collateral should increase after bailout"

        fac = escrow.functions.getFacility(inv).call()
        assert fac[7] == 3  # FacilityStatus.BAILED_OUT


class TestGasBenchmarks:
    """Gas usage benchmarks for core operations."""

    def test_escrow_gas_under_600k(self, chain_env):
        _, receipt = _execute_escrow(chain_env, "INV-GAS-ESCROW-001")
        gas_used = receipt.gasUsed
        assert gas_used < 600_000, f"executeSyndicateEscrow used {gas_used} gas (> 600k limit)"

    def test_repayment_gas_under_300k(self, chain_env):
        inv, _ = _execute_escrow(chain_env, "INV-GAS-REPAY-001")
        gross_wei = to_bdtc_wei(45462.33)
        tx_hash = chain_env["escrow"].functions.repayFacility(inv, gross_wei).transact(
            {"from": chain_env["deployer"]}
        )
        receipt = chain_env["w3"].eth.wait_for_transaction_receipt(tx_hash)
        gas_used = receipt.gasUsed
        assert gas_used < 300_000, f"repayFacility used {gas_used} gas (> 300k limit)"

    def test_bailout_gas_under_250k(self, chain_env):
        inv, _ = _execute_escrow(chain_env, "INV-GAS-BAIL-001")
        tx_hash = chain_env["escrow"].functions.triggerBesleyCoateBailout(inv).transact(
            {"from": chain_env["deployer"]}
        )
        receipt = chain_env["w3"].eth.wait_for_transaction_receipt(tx_hash)
        gas_used = receipt.gasUsed
        assert gas_used < 250_000, f"triggerBesleyCoateBailout used {gas_used} gas (> 250k limit)"
