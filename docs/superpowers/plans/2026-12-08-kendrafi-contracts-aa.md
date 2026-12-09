# KendraFi Contracts and Account Abstraction Implementation Plan

> **For agentic workers:** Recommended sub-skill: superpowers:subagent-driven-development or superpowers:executing-plans (the superpowers plugin is not installed here as of 2026-12-09; install it, or execute the tasks in order by hand with one commit per task). Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Enforce complete facility terms and bounded account policies, implement meaningful default/monsoon lifecycle, and produce real Base Sepolia EntryPoint evidence.

**Architecture:** The borrower smart account executes origination and repayment through canonical EntryPoint v0.7 while the authorized capital pool supplies principal. Escrow verifies full-terms EIP-712 consent and account policies, locks guarantor collateral, pays suppliers, releases yield on repayment, and liquidates guarantees on ordinary default. A custom `permissionless` adapter submits UserOperations through an existing bundler.

**Tech Stack:** Solidity 0.8.20/Paris, Foundry, Base Sepolia 84532, EntryPoint v0.7, Node/TypeScript, `viem`, `permissionless`, Python web3.

**Spec:** `docs/superpowers/specs/2026-12-08-kendrafi-bounded-autonomy-protocol-design.md` and shared interfaces in `docs/superpowers/plans/2026-12-08-kendrafi-master-roadmap.md`

## Global Constraints

Follow the master roadmap. In particular: test BDTc only, canonical EntryPoint v0.7, fresh testnet keys, no fake paymaster, no hidden demo-time accelerator, no borrower-as-accidental-funder, and no default/bailout state without confirmed evidence.

## Standalone Execution Contract

Work only in the `feat/contracts-aa` worktree. You do not need any other lead's PR. Use `docs/superpowers/contracts/` v1 for agent signatures, risk hashes, API results, and backend transaction states. Own only the Lead 1 files listed in the master roadmap; do not edit root package manifests, FSM/agent files, `.env.example`, or final release docs. Put actual exports, provider requirements, and integration wiring in `integration/lead-1-handoff.md`. Root script aliases and cross-system API wiring are integration work, not blockers for this plan.

## Review Focus

- Expired/revoked session keys must fail in both EIP-712 and UserOperation paths.
- Calldata mutation of tenor, yield, funder, deadline, or stake must invalidate signatures/policy.
- Partial-repayment default must liquidate only outstanding exposure and return residual collateral.
- Origination submitted by the borrower must still debit the authorized capital pool, not the borrower.
- RPC timeout after submission must reconcile by UserOperation/transaction hash, never blind resubmission.
- Independent branch checks must not import Lead 2/3/4/5 unfinished modules; use v1 fixtures and local test doubles.

---

### Task C0: Provider, key, and testnet-ETH spike

**Owner:** Lead 1  
**Files:**
- Create: `scripts/spike_aa_provider.mjs`
- Create: `docs/research/aa-provider.md`
- Create: `integration/lead-1-provider-env.md`
- Test: `tests/aa/provider-config.test.ts`

**Interfaces:**
- Produces: selected `BUNDLER_RPC_URL`, optional `PAYMASTER_RPC_URL`, canonical `ENTRYPOINT_V07_ADDRESS`, fresh relayer/agent account configuration, and a documented prefund fallback.

- [ ] **Step 1: Write failing provider configuration and probe checks**

```ts
test("Base Sepolia bundler supports canonical EntryPoint v0.7", async () => {
  const result = await probeProvider();
  expect(result.chainId).toBe(84532);
  expect(result.supportedEntryPoints).toContain(ENTRYPOINT_V07_ADDRESS);
});
```

The spike uses only Node 22 built-in `fetch` for raw JSON-RPC (`eth_chainId`, `eth_supportedEntryPoints`, `eth_getBalance`), so it runs before any dependency is installed.

- [ ] **Step 2: Run the probe before configuration and record the expected failure**

Run: `node scripts/spike_aa_provider.mjs`
Expected: actionable failure for missing `BUNDLER_RPC_URL` or unsupported provider, never a fabricated success.

- [ ] **Step 3: Configure the provider and claim test ETH**

Use the official Base faucet documentation. The currently inspected relayer has 0 ETH. Configure fresh relayer, five owners, and five session keys; do not print or commit them. Test paymaster sponsorship only if the provider supports it; otherwise select EntryPoint prefunding.

- [ ] **Step 4: Verify capabilities and balances**

Run: `node scripts/spike_aa_provider.mjs`
Expected: chain ID 84532, canonical EntryPoint supported, non-zero deployer balance, and `paymaster=PROVEN | PREFUND_FALLBACK` recorded with exact evidence in `docs/research/aa-provider.md`.

- [ ] **Step 5: Commit the reproducible spike and redacted configuration documentation**

```bash
git add scripts/spike_aa_provider.mjs tests/aa/provider-config.test.ts docs/research/aa-provider.md integration/lead-1-provider-env.md
git commit -m "test: prove Base Sepolia AA provider capabilities"
```

---

### Task C1: Complete facility terms and capital-pool funding

**Owner:** Lead 1  
**Files:**
- Modify: `contracts/src/KendraEscrow.sol`
- Modify: `contracts/test/KendraEscrow.t.sol`
- Modify: `tests/test_contracts_evm.py`
- Modify: `api/core/chain_executor.py`

**Interfaces:**
- Produces: `FacilityTerms`, `hashFacilityTerms()`, `executeSyndicateEscrow(terms, signatures)`, and the two full-terms EIP-712 hashes defined in the master roadmap.

- [ ] **Step 1: Write failing terms-integrity tests**

```solidity
function test_revertOnTenorDeadlineFunderOrRiskMutation() public {
    FacilityTerms memory changed = canonicalTerms();
    changed.tenorDays += 1;
    bytes[4] memory sigs = signCanonicalTerms();
    vm.expectRevert("INVALID_BORROWER_EIP712_SIGNATURE");
    escrow.executeSyndicateEscrow(changed, sigs);
}

function test_borrowerSubmissionDoesNotBecomeFunder() public {
    executeCanonicalFromBorrowerAccount();
    (,, address funder,,,,,) = escrow.facilities(canonicalInvoice());
    assertEq(funder, capitalPool);
}
```

- [ ] **Step 2: Run tests and confirm the current interface fails**

Run: `cd contracts && forge test --match-test 'test_revertOnTenor|test_borrowerSubmission' -vvv`
Expected: compilation or assertion failure because the complete terms structure does not exist.

- [ ] **Step 3: Implement terms hashing and explicit capital-pool funding**

Use the exact `FacilityTerms` (including signed `graceDays`) and signature order in the master roadmap, and the v1.1 unit/hash rules in `interface-v1.json`: 18-decimal minor units via `utility_reference_v1.bdt_to_minor`, `invoiceId`/`modelVersion` through the existing `to_bytes32`. Extend the mutation test to cover `graceDays`. Recompute the hash in Solidity, include `deadline`, require `block.timestamp <= deadline`, require `terms.funder == relayer` for the demo capital pool, and require the caller to be `terms.borrower` or `relayer`. Transfer principal from `terms.funder` and store that funder so a borrower UserOperation cannot make the borrower the lender. Update Python hashing byte-for-byte and add a cross-runtime hash fixture plus unauthorized-funder/caller revert tests.

- [ ] **Step 4: Run Solidity, Python, and hash-parity tests**

Run: `cd contracts && forge test -vvv && cd .. && python -m pytest tests/test_contracts_evm.py tests/test_prompt07_chain_executor.py -q`
Expected: PASS for all mutated fields, expiry, funding, and Python/Solidity hash parity.

- [ ] **Step 5: Commit**

```bash
git add contracts/src/KendraEscrow.sol contracts/test/KendraEscrow.t.sol tests/test_contracts_evm.py api/core/chain_executor.py tests/test_prompt07_chain_executor.py
git commit -m "feat: bind escrow authorization to complete facility terms"
```

---

### Task C2: Enforce session calldata and account policy everywhere

**Owner:** Lead 1  
**Files:**
- Modify: `contracts/src/AgentSessionAccount.sol`
- Modify: `contracts/src/KendraEscrow.sol`
- Modify: `contracts/test/KendraEscrow.t.sol`
- Modify: `tests/test_contracts_evm.py`

**Interfaces:**
- Consumes: C1 terms.
- Produces: selector-limited `execute()`, enforced `isStakeWithinSessionPolicy()`, and escrow rejection of expired/revoked account sessions.

- [ ] **Step 1: Write failing authority tests**

```solidity
function test_revertOnArbitrarySelectorAndOverCapCalldata() public {
    assertFalse(callAsSession(abi.encodeWithSelector(escrow.withdrawCollateral.selector, 1 ether)));
    FacilityTerms memory changed = canonicalTerms();
    changed.guarantorStakes[0] = changed.grossRepayment * 5000 / 10000;
    assertFalse(validateAsSession(changed));
}

function test_revertOnExpiredOrRevokedSessionInEscrow() public {
    revokeOrExpire(canonicalGuarantorSession());
    bytes[4] memory sigs = signCanonicalTerms();
    vm.expectRevert("AGENT_SESSION_INACTIVE");
    escrow.executeSyndicateEscrow(canonicalTerms(), sigs);
}

function test_revertOnUnregisteredAgent() public {
    FacilityTerms memory changed = canonicalTerms();
    changed.guarantors[0] = makeAddr("UNREGISTERED");
    bytes[4] memory sigs = signChangedGuarantor(changed, 0);
    vm.expectRevert("UNREGISTERED_KENDRA_AGENT");
    escrow.executeSyndicateEscrow(changed, sigs);
}
```

- [ ] **Step 2: Confirm these fail against the current account**

Run: `cd contracts && forge test --match-test 'test_revertOnArbitrary|test_revertOnExpiredOrRevoked|test_revertOnUnregisteredAgent' -vvv`
Expected: FAIL because validation only checks outer target/length and escrow does not query policy.

- [ ] **Step 3: Implement exact selector and stake-policy enforcement**

Allow only origination, repayment, and explicitly approved owner setup operations. Decode `FacilityTerms`; require `address(this)` to match the borrower or relevant guarantor and enforce decoded stake/gross. Require nonzero exact escrow target. Add a governance-registered Kendra membership mapping for the five demo accounts and reject unregistered borrowers/guarantors. Do not add token approval authority to session keys; owner setup handles capped BDTc allowance. Escrow queries each account's active policy even when authorization is direct EIP-712.

- [ ] **Step 4: Run contract suites**

Run: `cd contracts && forge test -vvv && cd .. && python -m pytest tests/test_contracts_evm.py -q`
Expected: all selector, role, cap, expiry, revocation, and existing escrow tests pass.

- [ ] **Step 5: Commit**

```bash
git add contracts/src/AgentSessionAccount.sol contracts/src/KendraEscrow.sol contracts/test/KendraEscrow.t.sol tests/test_contracts_evm.py
git commit -m "fix: enforce bounded agent authority in every execution path"
```

---

### Task C3: Add ordinary default and safe monsoon grace

**Owner:** Lead 1, using the v1 waterfall fixture  
**Files:**
- Modify: `contracts/src/KendraEscrow.sol`
- Modify: `contracts/test/KendraEscrow.t.sol`
- Modify: `tests/test_contracts_evm.py`
- Create: `docs/research/contract-accounting.md`

**Interfaces:**
- Produces: `dueAt`, `DEFAULTED`, `liquidateDefault(invoiceId)`, and `extendMonsoonGrace(invoiceId, weatherAttestationHash)` implementing the master waterfall.

- [ ] **Step 1: Write failing lifecycle tests**

```solidity
function test_partialDefaultUsesOutstandingAndReturnsResidual() public {
    executeCanonicalEscrow();
    repayCanonical(15000 ether);
    advancePastDueAndGrace();
    escrow.liquidateDefault(canonicalInvoice());
    assertEq(funderRecovery(), expectedOutstandingRecovery());
    assertEq(residualCollateralReleased(), expectedResidualCollateral());
    assertEq(totalPeerYieldPaidOnDefault(), 0);
    vm.expectRevert("FACILITY_NOT_DEFAULTED");
    escrow.liquidateDefault(canonicalInvoice());
}

function test_monsoonExtendsFourteenDaysAndKeepsCollateralLocked() public {
    executeCanonicalEscrow();
    uint256 before = escrow.dueAt(canonicalInvoice());
    escrow.extendMonsoonGrace(canonicalInvoice(), TEST_WEATHER_HASH);
    assertEq(escrow.dueAt(canonicalInvoice()), before + 14 days);
    assertGt(lockedCollateralTotal(), 0);
}
```

Also add:

```solidity
function test_monsoonIsRelayerOnlyOneShotAndAttested() public {
    executeCanonicalEscrow();
    vm.prank(makeAddr("ANYONE"));
    vm.expectRevert("KendraEscrow: ONLY_RELAYER");
    escrow.extendMonsoonGrace(canonicalInvoice(), TEST_WEATHER_HASH);
    vm.expectRevert("ZERO_ATTESTATION_HASH");
    escrow.extendMonsoonGrace(canonicalInvoice(), bytes32(0));
    escrow.extendMonsoonGrace(canonicalInvoice(), TEST_WEATHER_HASH);
    vm.expectRevert("GRACE_ALREADY_EXTENDED");
    escrow.extendMonsoonGrace(canonicalInvoice(), TEST_WEATHER_HASH);
}

function test_legacyBailoutIsRemoved() public {
    (bool ok,) = address(escrow).call(abi.encodeWithSignature("triggerBesleyCoateBailout(bytes32)", canonicalInvoice()));
    assertFalse(ok);
}
```

plus `test_revertOnEarlyDefault` (before `dueAt + graceDays`) and `test_revertOnMonsoonAfterDefaultOrRepay`.

- [ ] **Step 2: Confirm failure**

Run: `cd contracts && forge test --match-test 'test_partialDefault|test_monsoonExtends|test_revertOnEarlyDefault' -vvv`
Expected: FAIL because default and grace states/functions are absent.

- [ ] **Step 3: Implement the minimum correct lifecycle**

Set `dueAt` at origination from `tenorDays`, read the signed `graceDays` (canonical 3, public one-day test 0), and allow default only after `dueAt + graceDays`. Liquidate pro rata up to `grossRepayment - amountRepaid`; return residual collateral, pay no peer yield on default, and prevent a second liquidation. Monsoon follows `interface-v1.json#MonsoonPolicy`: `onlyRelayer`, facility `ACTIVE` and not yet past `dueAt + graceDays`, nonzero attestation hash, at most once per facility, +14 days, hash recorded and emitted. The relayer submits only after Lead 3's off-chain `verify_attestation` passes (integration wiring). It never creates a facility or releases collateral. Delete `triggerBesleyCoateBailout` and its reserve payout; keep the `BAILED_OUT` enum value only for storage/ABI compatibility, never written. Record the removal in `docs/research/contract-accounting.md` and in the handoff (Lead 2 retires the FSM/BFF bailout path).

- [ ] **Step 4: Verify lifecycle and accounting**

Run: `cd contracts && forge test -vvv && cd .. && python -m pytest tests/test_contracts_evm.py -q`
Expected: all early/partial/double-default, repayment, bailout-removed, and monsoon access/one-shot tests pass with the v1 waterfall documented in `docs/research/contract-accounting.md`.

- [ ] **Step 5: Commit**

```bash
git add contracts/src/KendraEscrow.sol contracts/test/KendraEscrow.t.sol tests/test_contracts_evm.py docs/research/contract-accounting.md
git commit -m "feat: add default recovery and safe monsoon grace"
```

---

### Task C4: Build and test the custom AA worker

**Owner:** Lead 1  
**Files:**
- Create: `worker/src/agent-account.ts`
- Create: `worker/src/bundler.ts`
- Create: `worker/src/server.ts`
- Create: `worker/tsconfig.json`
- Create: `worker/package.json`, `worker/package-lock.json` (only `viem` and `permissionless` as dependencies)
- Create: `api/core/aa_worker.py`
- Create: `tests/test_aa_worker.py`
- Create: `tests/aa/agent-account.test.ts`
- Create: `tests/aa/server.test.ts`
- Create: `tests/aa/vitest.config.ts`
- Create: `integration/lead-1-handoff.md`

**Interfaces:**
- Consumes: C0 provider config, C1–C3 contracts, and independent agent signatures.
- Produces: `submit_userop(agent_id, action, terms, amount, signature) -> UserOperationReceipt` and the worker API in the master roadmap.

- [ ] **Step 1: Write failing adapter and queue tests**

```ts
test("signs the EntryPoint hash and submits only allowlisted actions", async () => {
  const receipt = await submitCanonicalOrigination(mockBundler);
  expect(mockBundler.lastAction).toBe("ORIGINATE");
  expect(receipt.status).toBe("CHAIN_SETTLEMENT_PENDING");
  await expect(submitAction("WITHDRAW_COLLATERAL")).rejects.toThrow("ACTION_NOT_ALLOWED");
});

test("serializes relayer submissions and reconciles timeout by userOpHash", async () => {
  const receipts = await Promise.all([submitA(), submitB()]);
  expect(maxInFlight).toBe(1);
  expect(receipts.map(r => r.status)).toContain("CHAIN_SETTLEMENT_PENDING");
});
```

- [ ] **Step 2: Run tests before the worker exists**

Run: `npx vitest run --config tests/aa/vitest.config.ts`
Expected: FAIL because the custom adapter and worker API are missing.

- [ ] **Step 3: Implement the smallest worker**

Install the worker's own dependencies with `npm --prefix worker install viem permissionless` (pinned versions recorded in the handoff); tests in `tests/aa/` import from `worker/src/`, so Node resolves `worker/node_modules` without touching root manifests. Implement the custom `SmartAccount` methods documented by `permissionless`: address, encode/decode calls, EntryPoint nonce, stub signature, UserOperation signature, and no factory args after account deployment. Use Node's built-in `http`, HMAC authentication, an in-process promise queue, no web framework, and no private keys in request bodies. Use paymaster only when C0 proved it; otherwise prefund EntryPoint. During this branch use `npx vitest run --config tests/aa/vitest.config.ts`, `npx tsc -p worker/tsconfig.json`, and `node worker/dist/server.js`; confirm the root aliases `test:aa`, `worker:build` (`npm --prefix worker ci && tsc -p worker/tsconfig.json`), and `worker:start` that Lead 5 adds instead of editing root manifests.

- [ ] **Step 4: Run worker and Python-client tests**

Run: `npx vitest run --config tests/aa/vitest.config.ts && python -m pytest tests/test_aa_worker.py -q`
Expected: signatures, action validation, serialization, timeout status, and authentication pass; the complete existing TypeScript suite remains green.

- [ ] **Step 5: Commit**

```bash
git add worker api/core/aa_worker.py tests/aa tests/test_aa_worker.py integration/lead-1-handoff.md
git commit -m "feat: add serialized ERC-4337 worker and custom account adapter"
```

---

### Task C5: Deploy and publish real protocol evidence

**Owner:** Lead 1  
**Files:**
- Modify: `scripts/deploy_and_verify_contracts.py`
- Create: `scripts/verify_testnet_protocol.py`
- Create: `contracts/deployment_receipt.json`
- Modify: `docs/ONCHAIN_EXECUTION_EVIDENCE.md`
- Test: `tests/test_onchain_evidence.py`

**Interfaces:**
- Consumes: C0–C4 plus owner-configured collateral and capped borrower repayment allowance.
- Produces: verified addresses, real UserOperation/transaction hashes, exact facilities, and final post-state evidence.

- [ ] **Step 1: Write the evidence validator before deployment**

```python
def test_evidence_is_real_and_bound_to_exact_facilities():
    evidence = load_evidence()
    assert evidence["chain_id"] == 84532
    assert evidence["origination"]["userOpHash"].startswith("0x")
    assert evidence["repayment"]["payer"] == evidence["accounts"]["AGT-01"]
    assert evidence["default"]["facility"]["tenorDays"] == 1
    assert evidence["monsoon"]["dueAtDelta"] == 14 * 86400
    assert evidence["replay"]["termsHash"] == evidence["origination"]["termsHash"]
```

- [ ] **Step 2: Run validator and confirm missing honest evidence**

Run: `python -m pytest tests/test_onchain_evidence.py -q`
Expected: FAIL because no real deployment receipt exists.

- [ ] **Step 3: Deploy and execute only after local suites pass**

Deploy BDTc/escrow/accounts, register account-to-session mappings and collateral under account addresses, preauthorize the capital pool and capped borrower repayment, verify source, then execute: canonical origination, canonical borrower-funded repayment, separate one-day origination/default after real maturity, and existing-facility monsoon extension. Wait for receipts and post-state reads.

- [ ] **Step 4: Validate public evidence**

Run: `python scripts/verify_testnet_protocol.py && python -m pytest tests/test_onchain_evidence.py -q`
Expected: all UserOperations and containing transactions exist on Base Sepolia, events and balances match, and Blockscout returns verified source.

- [ ] **Step 5: Commit the redacted reproducible evidence**

```bash
git add scripts/deploy_and_verify_contracts.py scripts/verify_testnet_protocol.py contracts/deployment_receipt.json docs/ONCHAIN_EXECUTION_EVIDENCE.md tests/test_onchain_evidence.py
git commit -m "docs: publish verified Base Sepolia protocol evidence"
```
