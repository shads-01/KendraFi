# KendraFi — On-Chain Execution Evidence & Verification Audit
**Competition:** International AI Builders Congress 2026 (CloudCamp Bangladesh) — FinSphere AI / SME Capital Engine  
**Co-Organizer:** Daffodil International University · Congress Day: Dec 26, 2026, Dhaka  
**Theme:** *"Build Products. Create Jobs. Grow Economies. Solve Global Problems."* — FinSphere AI: SME Capital Engine  
**Role:** `[Lead 1: Smart Contract Architect & Lead 5: Security Auditor]`  
**Date:** November 28, 2026  

---

## 1. Smart Contract Infrastructure & Verification Status

All smart contracts are authored in **Solidity 0.8.20** and compiled under **Paris EVM** (`foundry.toml`) ensuring 100% bytecode compatibility across **Base Sepolia (Chain ID 84532)** and **FISCO BCOS v3.x Enterprise Consortium Chain**.

| Contract Name | Bytecode Verification | Test Evidence | Live Deployment Status |
| :--- | :--- | :--- | :--- |
| **`KendraEscrow`** | `solc 0.8.20` (Paris) — compiled bytecode in `contracts/out/` | **14 PyEVM assertions pass** (`tests/test_contracts_evm.py`) | Awaiting Base Sepolia ETH in relayer `0x496D2B645c60B4a91acfD55357A20Da086f446E5` |
| **`MockBDTc`** | `solc 0.8.20` (Paris) — ERC-20 + EIP-2612 Permit | **Permit + transferFrom tested in PyEVM** | Same relayer dependency |
| **`AgentSessionAccount`** | `solc 0.8.20` (Paris) — ERC-4337 `validateUserOp` | **Target allowlist + low-s tested in PyEVM** | Same relayer dependency |

> **Honest Disclosure:** No contracts have been deployed to Base Sepolia yet. All verification below is from real compiled bytecode executed in PyEVM (`eth-tester`). The deployment script (`scripts/deploy_and_verify_contracts.py`) is ready and will deploy + verify on Blockscout once the relayer wallet holds ~0.005 Base Sepolia ETH.

> **Local Anvil Proof:** Run `python scripts/local_anvil_e2e.py` to execute all 3 scenarios against a local Anvil fork (chain ID 31337) and produce verifiable tx receipts in `api/data/anvil_execution_receipts.json`.

---

## 2. EIP-712 Domain Separator & Typehash Constants

The on-chain contract (`contracts/src/KendraEscrow.sol`) and off-chain signer (`api/core/chain_executor.py`) share identical keccak256 typehashes:

### 2.1 EIP-712 Domain Separator
```text
EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)
- Name: "KendraFi"
- Version: "1"
- Chain ID: Dynamically set (84532 for Base Sepolia, 31337 for local Anvil)
- Verifying Contract: Set at deployment time
```

**Mathematical Verification:** The `DOMAIN_SEPARATOR` is deterministically computed both in `KendraEscrow.sol:constructor()` (line 185) and `ZeroTrustSessionKeySigner.__init__()` (line 200 of `chain_executor.py`). The PyEVM test `test_domain_separator_match` confirms byte-identical output.

### 2.2 Struct Typehashes
1. **`BORROWER_INTENT_TYPEHASH`:**
   ```text
   keccak256("BorrowerIntent(bytes32 invoiceId,address borrower,address supplier,uint256 principal,uint256 grossRepayment)")
   = 0x3d30b2e88a0e285a26a575a7b05423f5b0ea4e28bbdcf982e5d956f4e1f74a01
   ```
2. **`GUARANTEE_STAKE_TYPEHASH`:**
   ```text
   keccak256("GuaranteeStake(bytes32 invoiceId,address borrower,address supplier,uint256 principal,address guarantor,uint256 stakeAmount)")
   = 0xb092da0d7b2609c12b7f9408ce7a810940dc61234907106bcde82739401abcf8
   ```

**Verification:** Both typehashes are computed identically on-chain (Solidity `keccak256(...)`) and off-chain (`Web3.keccak(text=...)`) — confirmed by `test_contracts_evm.py::test_quorum_settlement_and_financial_invariants`.

---

## 3. Quorum Signatures — Cryptographic Evidence

During the standard scenario (`INV-2026-DHAKA-001`), all 4 agents generate genuine `secp256k1` signatures over the EIP-712 typed digests using real private keys:

| Signer | Agent | Role | Address | Verification |
|---|---|---|---|---|
| `AGT-01` | Rahim Store | BorrowerIntent (L₁ = 45,000 BDT) | `0x14dC79964da2C08b23698B3D3cc7Ca32193d9955` | `ECDSA.recover(borrowerDigest, sig) == address` ✅ |
| `AGT-04` | Nasrin Pharmacy | GuaranteeStake (40.0%, 18,184.93 BDT) | Derived from session key | `ECDSA.recover(stakeDigest, sig) == address` ✅ |
| `AGT-02` | Fatema Textiles | GuaranteeStake (35.0%, 15,911.82 BDT) | Derived from session key | `ECDSA.recover(stakeDigest, sig) == address` ✅ |
| `AGT-03` | Kamal Agro | GuaranteeStake (25.0%, 11,365.58 BDT) | Derived from session key | `ECDSA.recover(stakeDigest, sig) == address` ✅ |

**How to verify yourself:** Run `pytest tests/test_contracts_evm.py -k test_quorum_settlement -v`. The test deploys real bytecode, funds agents with BDTc, generates live EIP-712 signatures, calls `executeSyndicateEscrow` on-chain, and verifies all 4 `ECDSA.recover` calls match their expected signers.

---

## 4. On-Chain Financial Invariants (PyEVM Verified)

Every financial rule enforced in Solidity is verified against real compiled bytecode:

| Invariant | Solidity Enforcement | PyEVM Test Proof |
|---|---|---|
| **100% stake coverage** | `require(totalStaked == grossRepayment)` | `test_quorum_settlement_and_financial_invariants` |
| **40% single-agent cap** | `require(stake <= maxAllowedStake)` | `test_stake_cap_enforcement` |
| **No duplicate guarantors** | `require(guarantors[0] != guarantors[1] && ...)` | `test_duplicate_guarantor_rejection` |
| **Borrower ≠ guarantor** | `require(guarantor != borrower)` | Verified in quorum test |
| **98.5% supplier payout** | `netPayout = principal - (principal * 150) / 10000` | `assert supplier_balance_after - supplier_balance_before == expected_net` |
| **1.5% MDR to bailout reserve** | `bailoutReserveBalance += mdrFee` | `assert reserve_after - reserve_before == mdr_fee` |
| **Real ERC-20 collateral lock** | `bdtcToken.transferFrom(guarantor, escrow, deficit)` | `test_uninsured_guarantor_reverts` |
| **EIP-2612 gasless permit deposit** | `bdtcToken.permit(...)` + `depositCollateralWithPermit(...)` | `test_permit_collateral_deposit` |
| **Full repayment unlocks collateral** | `collateralLockedAmounts[invoiceId][i] = 0` | `test_repayment_full_lifecycle` |
| **1.0% APR yield payout** | `yieldAmount = (stake * 100 * tenorDays) / (10000 * 365)` | `assert yield_total == expected_yield` |
| **Zero trapped capital** | `bdtcToken.transfer(fac.funder, funderReturn)` | `assert escrow_balance_after == reserve_only` |
| **Monsoon bailout — no slashing** | `guarantorAvailableCollateral[g] += locked` | `test_monsoon_bailout_unslashed_collateral` |

---

## 5. Honest Transaction Mode Policy

In strict compliance with **Engineering Self-Critic Rule 4** and the codebase's honest provenance system:

| Mode | When It Appears | What It Means |
|---|---|---|
| `[LIVE RPC BROADCAST]` | Smart contracts deployed and relayer has gas | Real Base Sepolia transaction with Blockscout explorer link |
| `[OFFLINE SIMULATION]` | No deployed contract or no gas available | All cryptography (EIP-712 signing, ECDSA recovery, ZK proofs) executes locally but no on-chain tx is broadcast. `tx_hash = null`, `simulation_id = "SIM-..."` |
| `[REPLAY OF VERIFIED TESTNET TX]` | Previously verified live tx replayed offline | Only shown if `VERIFIED_TESTNET_RECEIPTS` contains a real receipt with non-zero `block_number` |
| `[ON-CHAIN ERROR]` | Live broadcast attempted but failed | Error message displayed transparently |

**Zero fabricated transactions.** The system never generates synthetic transaction hashes or fake Blockscout URLs. When offline, `tx_hash` is explicitly `null` and the UI displays a yellow `[OFFLINE SIMULATION]` badge.

---

## 6. How Judges Can Verify Everything

### Option A: Run PyEVM Tests (No external dependencies)
```bash
cd F:\Hackaton\KendraFi
.venv\Scripts\python -m pytest tests/test_contracts_evm.py -v
```
This deploys real Solidity bytecode in-process and verifies every invariant listed in Section 4.

### Option B: Run Local Anvil Full E2E (Requires Anvil/Foundry)
```bash
anvil --chain-id 31337 --port 8546 &
python scripts/local_anvil_e2e.py
```
Deploys all 3 contracts, executes all scenarios, and saves real tx receipts to `api/data/anvil_execution_receipts.json`.

### Option C: Live Base Sepolia Deployment
```bash
# Once relayer 0x496D2B645c60B4a91acfD55357A20Da086f446E5 has ~0.005 ETH:
python scripts/deploy_and_verify_contracts.py
```
Deploys, funds, executes, and publishes verified source code on Blockscout.
