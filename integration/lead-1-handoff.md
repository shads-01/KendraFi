# Lead 1 Handoff — Contracts and Account Abstraction

Branch `feat/contracts-aa` (from `main` @ `3937ce8`). Plan: `docs/superpowers/plans/2026-12-08-kendrafi-contracts-aa.md`.

> **Headline:** C1–C4 are implemented and tested locally. **No public testnet evidence exists.**
> C0 and C5 are blocked because this environment has no bundler URL and no funded Base Sepolia keys.
> Nothing on this branch may be described as live, deployed, or sponsored.

## 1. Branch and commits

| Task | Commit | Summary |
|---|---|---|
| C0 | `90910ce` | AA provider probe and offline tests. Live probe **blocked** (no bundler, no keys). |
| C1 | `698e3ef` | Full-terms EIP-712 binding (`FacilityTerms`), funder and caller checks |
| C2 | `5ca7486` | Bounded agent authority: registered agents, session policy, per-account call allowlist |
| C3 | `7f15800` | `liquidateDefault`, `extendMonsoonGrace`; legacy bailout removed |
| C4 | `9f4bfb5` | Serialized ERC-4337 worker, custom account adapter, Python client |
| C5 | see `git log` | Deploy script ported to the new ABI, evidence validator and gate, evidence doc marked PENDING. **No deployment** (blocked). |

## 2. Exports and ABI changes

**Solidity (`contracts/src/`)**
- `KendraTypes.sol` (new): `struct FacilityTerms` (15 fields, pack v1.1 order), `IKendraEscrow`, `IAgentSessionPolicy`.
- `KendraEscrow.sol`:
  - `executeSyndicateEscrow(FacilityTerms t, bytes[4] quorumSignatures) returns (uint256)`. Selector `0x51d092b1`; it replaces the old flat-argument version.
  - `hashFacilityTerms(FacilityTerms) pure returns (bytes32)`: the EIP-712 struct hash. Arrays are encoded as `keccak256(abi.encode(arr))`. Cross-runtime fixture hash: `0xbaab8c3f…7c48`.
  - Signed types: `BorrowerIntent(bytes32 termsHash,address borrower)` and `GuaranteeStake(bytes32 termsHash,address guarantor,uint256 stakeAmount)`.
  - `repayFacility(bytes32,uint256)`: selector `0x95f2d547`, unchanged. Yield now uses each facility's `peerYieldAprBps`.
  - `liquidateDefault(bytes32)`: permissionless, only after `dueAt + graceDays`. Takes collateral pro rata and releases any residual.
  - `extendMonsoonGrace(bytes32 invoiceId, bytes32 weatherAttestationHash)`: relayer only, once per facility, +14 days, while the grace window is open.
  - New views: `dueAt`, `weatherAttestationHash`, `facilityFunder`, `facilityTermsHash`, `isKendraAgent`. `getFacility` is unchanged.
  - New events: `FacilityTermsBound`, `CollateralLiquidated`, `FacilityDefaulted`, `MonsoonGraceExtended`.
  - Status enum: `NONE, ACTIVE, REPAID, BAILED_OUT (legacy, never written), INTERCEPTED, DEFAULTED`.
  - **Removed:** `triggerBesleyCoateBailout`, `fundBailoutReserve`, and their events.
- `AgentSessionAccount.sol`: implements `IAgentSessionPolicy` (`isSessionActive`, `isStakeWithinSessionPolicy`). A session-signed UserOperation may only call `execute(escrow, 0, …)` with `repayFacility` or `executeSyndicateEscrow`, where this account is the borrower or a guarantor within `maxAlphaBps`.

**Python (`api/core/`)**
- `chain_executor.py`:
  - New: `build_facility_terms(...)`, `facility_terms_tuple`, `hash_facility_terms`, `sign_borrower_intent`, `sign_guarantee_stake`, `execute_onchain_monsoon_grace(invoice_id, weather_attestation_hash)`, `execute_onchain_default_liquidation(invoice_id)`.
  - `execute_onchain_escrow` gained the kwargs `terms`, `grace_days`, `peer_yield_apr_bps`, `deadline`, `risk_report_hash`, `zk_proof_hash`, `model_version`.
  - `to_bdtc_wei` now rounds half-up, matching the pack's `bdt_to_minor`.
- `aa_worker.py` (new): `submit_userop(agent_id, action, terms, amount, signature) -> dict` and `reconcile_userop(user_op_hash) -> dict`. Both use HMAC-signed HTTP. Only `ORIGINATE` and `REPAY` are allowed. uint256 values are sent as decimal strings. Worker failures come back as `ONCHAIN_ERROR` / `CHAIN_SETTLEMENT_FAILED`, never as success.

**Worker (`worker/`)**, Node ≥ 20, ESM JavaScript with JSDoc types; `tsc -p worker/tsconfig.json` runs with `checkJs`:
- `src/agent-account.js`: `toAgentSessionAccount` is a custom viem `toSmartAccount` for EntryPoint v0.7. It has a fixed address, no factory, a single call to the escrow at zero value, and only the two allowed selectors. It signs a raw ECDSA signature over the userOpHash and refuses `signMessage`/`signTypedData`. Also exports `encodeAgentAction`, `decodeAgentAction`, `recoverUserOpSigner`, `ESCROW_SELECTORS`.
- `src/bundler.js`: `createRelayer({bundler, chainId})` runs a FIFO queue with one UserOperation in flight. It computes the userOpHash locally before sending. If sending or waiting times out, it returns `CHAIN_SETTLEMENT_PENDING` with the hash. If the bundler refuses (JSON-RPC error), it returns `CHAIN_SETTLEMENT_FAILED`. `reconcile(hash)` only looks the operation up; it never resubmits.
- `src/server.js`: built on `node:http`.
  - `POST /v1/userops` takes `{agent_id, action, args}` and returns 202 with a `TransactionResult`.
  - `GET /v1/userops/:hash` reconciles a submitted operation.
  - `GET /health` is public and contains no secrets.
  - Auth uses HMAC over `"<ts>.<body>"` with a 30 s window and a replay cache. Bodies are capped at 64 KiB. Any key matching `private|secret|mnemonic|seed` is rejected.
  - Environment variables: see `integration/lead-1-provider-env.md`.
- Dependencies: **`viem` 2.58.10 only** (pinned, `worker/package-lock.json`).

## 3. Tests

The commands below must pass on this branch. Output is in the PR description.
- `cd contracts && forge test`: KendraEscrow suite (C1–C3).
- `python -m pytest tests/`: includes `test_contracts_evm.py`, `test_prompt07_chain_executor.py`, `test_contract_invariants.py`, `test_aa_worker.py`.
- `npm run test:aa`: provider probe (offline), account adapter, relayer queue, worker HTTP API. The live provider test is skipped unless `BUNDLER_RPC_URL` is set.
- `python -m pytest tests/test_onchain_evidence.py`: 15 validator self-tests pass. The real-evidence test is **skipped as PENDING** because `contracts/deployment_receipt.json` does not exist. `REQUIRE_TESTNET_EVIDENCE=1` turns that into a failure; use it as the release gate.
- `npx tsc -p worker/tsconfig.json`, `npx tsc --noEmit`, `npm run lint`.
- `scripts/deploy_and_verify_contracts.py` was dry-run against a local Anvil with chain ID 84532, Blockscout stubbed, and a temp `.env`. The checks covered four registered agents, 250,000 test BDTc of collateral per guarantor, and the capped borrower allowance. On Anvil, the EntryPoint prefund only sent ETH to an empty address.

Pending checks, which need credentials:
- The live C0 provider probe.
- A real UserOperation through a bundler. The adapter's hash and signature are checked against viem's v0.7 `getUserOperationHash`, not against a deployed EntryPoint.
- Testnet deployment and evidence (C5).
- `verify_testnet_protocol.verify_onchain` (receipt, UserOperationEvent, and post-state reads) has never run against a chain. Only `validate_structure` is tested.

## 4. Deviations from the plan

1. **Terms-hash encoding.** `hashFacilityTerms` uses `bytes.concat` of two `abi.encode` halves to avoid "stack too deep". The bytes are identical to a single `abi.encode`. Parity with Python is tested.
2. **Error name.** `liquidateDefault` on a facility that isn't active reverts with `FACILITY_NOT_ACTIVE`, not the plan's `FACILITY_NOT_DEFAULTED`. Before the grace period ends it reverts with `DEFAULT_BEFORE_GRACE_END`.
3. **New file `KendraTypes.sol`.** It holds the shared struct and interfaces so the account can call the escrow's policy without a circular import.
4. **`facilities` mapping is now `internal`.** Its auto-generated getter (17 return values) caused "stack too deep". Use `getFacility`, `dueAt`, and the other views. No consumers referenced the old getter.
5. **`fundBailoutReserve` removed** along with the bailout. The MDR retained at origination still accrues in `bailoutReserveBalance`, but nothing pays it out (see `docs/research/contract-accounting.md`, "Known limits").
6. **Python status strings.** `chain_executor` results still use `status: "SUCCESS"` for compatibility with Lead 2's FSM. `aa_worker` uses the v1.1 statuses.
7. **`tests/test_contract_invariants.py`** (no lead owns it; contract-only) was ported to the new ABI. The bailout invariants became `liquidateDefault` invariants.
8. **Worker language.** The plan says `.ts`. The worker is ESM `.js` with JSDoc, type-checked strictly by `worker/tsconfig.json`. Reason: the root `tsconfig.json` includes `**/*.ts`, so `.ts` worker files would make the root `npx tsc --noEmit` and `next build` fail in CI, where `worker/node_modules` is not installed. `tsc -p worker/tsconfig.json` still emits `worker/dist/server.js` for the systemd unit.
9. **No `permissionless`.** viem 2.x's `toSmartAccount` and `createBundlerClient` cover everything the worker needs, so one fewer dependency.
10. **`tests/aa/global-setup.ts`** runs `npm --prefix worker ci` from the committed lockfile when `worker/node_modules/viem` is missing. Root CI only runs `npm ci`, and this keeps `npm run test:aa` green without editing root manifests or CI.
11. **Legacy shim.** `execute_onchain_monsoon_bailout` is kept as a deprecated shim. It returns an offline simulation, or `ONCHAIN_ERROR "LEGACY_BAILOUT_REMOVED"` when live, and never broadcasts.
12. **C5 evidence not produced.** `contracts/deployment_receipt.json` is deliberately absent; creating it without a live run would be fabrication. The plan's Step 2 "FAIL" is kept as an opt-in gate (`REQUIRE_TESTNET_EVIDENCE=1`), so default CI stays green while reporting the test as skipped/PENDING.
13. **Deploy script scope.** `deploy_and_verify_contracts.py` now deploys and configures only, and writes the deployment section of the receipt. It no longer runs the old EOA "live smoke cycle", which used the removed bailout and could write offline-simulation results into the receipt. Protocol execution goes through the worker; the runbook is in `docs/ONCHAIN_EXECUTION_EVIDENCE.md`. Writing an untested orchestration script was skipped on purpose.
14. **Pre-existing deploy bugs fixed.** `std_in` was undefined, so source verification would have crashed. `send_tx` added `gasPrice` on top of `build_transaction`'s EIP-1559 fees, which raised `TypeError`. So the old script could never have deployed anything.

## 5. Integration wiring still required

- **Lead 2 (FSM/agents):**
  - Pass `terms=build_facility_terms(..., funder=<relayer>)` into `generate_quorum_signatures` and `execute_onchain_escrow`. The legacy keyword path signs `funder = 0x0`, which the escrow rejects (`UNAUTHORIZED_FUNDER`), so live origination through the current FSM will revert until this is wired.
  - Replace the bailout path with `execute_onchain_monsoon_grace` / `execute_onchain_default_liquidation`.
  - For AA execution, call `aa_worker.submit_userop` and persist `userOpHash` so `reconcile_userop` can be retried.
  - Map statuses to the v1.1 `TransactionResult`.
- **Lead 3 (risk/attestation):** supply the `weatherAttestationHash` (bytes32, nonzero) for `extendMonsoonGrace`, and the `riskReportHash` / `zkProofHash` / `modelVersion` bytes32 values that go into `FacilityTerms`.
- **Lead 5 (delivery):**
  - Add the env vars in `integration/lead-1-provider-env.md` to `.env.example` and `/etc/kendrafi/worker.env`.
  - Root `worker:build` already runs `npm --prefix worker ci && tsc -p worker/tsconfig.json`. It needs the root `npm ci` too, for `@types/node`.
  - Optionally add `npm --prefix worker ci` to the CI web job, which would make `global-setup.ts` a no-op.
- **Unowned script:** `scripts/local_anvil_e2e.py` still calls the old flat `executeSyndicateEscrow` and the removed bailout. It is broken against this ABI and needs porting at integration.

## 6. Files another owner or integration must touch

`.env.example`; `api/core/syndicate_fsm.py` and `api/agents/**` (Lead 2); `scripts/local_anvil_e2e.py`; optionally `.github/workflows/ci.yml`.

## 7. Secrets and resources needed

- A Base Sepolia bundler that supports EntryPoint v0.7 (`BUNDLER_RPC_URL`).
- A funded relayer key (`RELAYER_PRIVATE_KEY`) with Base Sepolia ETH for deployment and EntryPoint prefunding.
- Five fresh session keys plus deployed `AgentSessionAccount` addresses.
- `WORKER_HMAC_SECRET` (≥ 32 random characters).
- A BaseScan API key if contract source verification is wanted.

## 8. Claims that must not be made

- That anything is deployed on, or was executed on, Base Sepolia from this branch.
- That UserOperations are paymaster-sponsored (no paymaster has been proven).
- That a bundler accepted a UserOperation from this worker (not yet exercised).
- That bailouts exist (removed; replaced by default recovery and one 14-day monsoon grace extension).
- That the escrow pays out the MDR reserve (no payout path exists).
