# KendraFi — On-Chain Execution Evidence

**Owner:** Lead 1 (contracts/AA) · **Updated:** 2026-12-10 · **Protocol:** ADR-0006 bounded autonomy, contract pack v1.1

## Status: PENDING — no public testnet evidence exists

The bounded-autonomy contracts have not been deployed to Base Sepolia, and no UserOperation has
been sent. This environment has no ERC-4337 bundler URL and no funded keys (see
`docs/research/aa-provider.md`). So `contracts/deployment_receipt.json` does not exist, and
`python scripts/verify_testnet_protocol.py` exits 1 with `NO_EVIDENCE`. Until this section says
otherwise, any screen, deck or message that claims live Base Sepolia execution is false.

**Integration Task I4 (2026-12-10): not run, still PENDING.** Every protected key in the env files
(`RELAYER_PRIVATE_KEY`, `AGT_0N_SESSION_PRIVATE_KEY`) is empty, and no `BUNDLER_RPC_URL` or deployed escrow
address is set. The I4 gate `tests/integration/test_public_protocol_evidence.py` therefore fails with
`PENDING (I4 not run): NO_EVIDENCE`. It is not skipped.

Earlier versions of this page described the pre-ADR-0006 contracts (flat-argument escrow,
Besley-Coate bailout). Those contracts and claims are retired.

## What is verified today (local and reproducible)

| Evidence | Command | What it proves |
|---|---|---|
| Foundry suite | `cd contracts && forge test` | Full-terms EIP-712 binding: changing any term makes the signatures fail. Also funder and caller checks, registered-agent plus session-policy authority, default recovery after grace, one 14-day monsoon extension, bailout removal, and gas budgets. |
| PyEVM suite | `python -m pytest tests/test_contracts_evm.py tests/test_contract_invariants.py` | The same contracts driven from Python: terms-hash parity with `chain_executor`, settlement and repayment with zero trapped capital, and liquidation that never takes more than is owed. |
| Live Anvil relayer | `python -m pytest tests/test_prompt07_chain_executor.py` (needs `anvil`) | The Python relayer against a local node: origination, monsoon grace (+14 days), and repayment. |
| AA worker | `npm run test:aa` | The custom account signs the v0.7 userOpHash with the session key. Only ORIGINATE and REPAY reach the escrow, one UserOperation is in flight at a time, and a timeout returns the hash as pending. |
| Evidence validator | `python -m pytest tests/test_onchain_evidence.py` | The gate rejects wrong chains, placeholder hashes, simulated tx modes, and unbound or duplicate facilities. The real-evidence test is reported **PENDING (skipped)**; with `REQUIRE_TESTNET_EVIDENCE=1` it fails. |

Everything above runs on local chains or in-process EVMs. None of it is testnet evidence.

## Signed types (contract pack v1.1)

```text
EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)  name "KendraFi", version "1"
FacilityTerms(bytes32 invoiceId,address borrower,address supplier,address funder,uint256 principal,
              uint256 grossRepayment,uint256 tenorDays,uint256 graceDays,uint256 peerYieldAprBps,
              uint256 deadline,address[3] guarantors,uint256[3] guarantorStakes,bytes32 riskReportHash,
              bytes32 zkProofHash,bytes32 modelVersion)
BorrowerIntent(bytes32 termsHash,address borrower)
GuaranteeStake(bytes32 termsHash,address guarantor,uint256 stakeAmount)
```

`termsHash` is `KendraEscrow.hashFacilityTerms(terms)`, the EIP-712 struct hash, with arrays encoded
as `keccak256(abi.encode(arr))`. Cross-runtime fixture: `0xbaab8c3fb01b5b7b7f305a4935a65180463cd8d286e7e885e4b5313b7f3c7c48`.

## Runbook to produce real evidence (when credentials exist)

1. Configure `.env` (never committed):
   - `BASE_SEPOLIA_RPC_URL`
   - `RELAYER_PRIVATE_KEY`, holding at least 0.02 Base Sepolia ETH
   - `AGT_01..04_SESSION_PRIVATE_KEY`
   - a bundler URL that lists EntryPoint v0.7 (`npm run spike:aa` must pass first)
2. Run `python scripts/deploy_and_verify_contracts.py`. It:
   - deploys BDTc, the escrow, and four agent accounts
   - binds the session keys
   - deposits guarantor collateral under the account addresses
   - caps the borrower's repayment allowance
   - prefunds the EntryPoint deposits
   - submits Blockscout source verification
   - writes the deployment section of `contracts/deployment_receipt.json`
3. Start the worker (`npm run worker:build && npm run worker:start`, env per
   `integration/lead-1-provider-env.md`). Then, through `api.core.aa_worker.submit_userop`:
   - **origination**: the canonical facility, submitted from AGT-01's account (`tx_mode` LIVE_AA_USEROP);
   - **repayment**: AGT-01's account repays the gross amount from its own BDTc;
   - **default**: a separate one-day facility, left unpaid past `dueAt + graceDays`, then
     `liquidateDefault` (anyone may call it);
   - **monsoon**: `extendMonsoonGrace` on an active facility, with a real weather-attestation hash
     (`dueAt` moves by exactly 14 days);
   - **replay**: resubmit the origination terms and record the rejection.
   The origination must come from the integrated backend (`POST /api/kendra/execute` with
   `AA_WORKER_URL` set), not a hand-built facility.
4. Append each result (userOpHash, containing tx hash, invoiceId, termsHash, sender or payer) to
   `contracts/deployment_receipt.json`. Copy every value from a receipt; never type one in.
   The origination also records the integrated backend's own output: `backend_facility` (the
   `GET /api/kendra/ledger` facility, exported right after the run), `risk_report` (the Lead 3 report),
   `risk_report_hash`, and `peer_votes` (`[{guarantor, stake}]`). `validate_integration` recomputes the
   termsHash and riskReportHash from them, and it rejects Lead 1 fixture-only evidence.
5. Run `python scripts/verify_testnet_protocol.py && REQUIRE_TESTNET_EVIDENCE=1 python -m pytest tests/test_onchain_evidence.py tests/integration/test_public_protocol_evidence.py`.
   The script re-reads every transaction from the chain and checks the EntryPoint
   `UserOperationEvent` for each recorded userOpHash and sender. It also compares escrow
   post-state: the originated facility is REPAID, the one-day facility is DEFAULTED, and the
   termsHash and weather attestation match.
6. Only then update the Status section above, with explorer links.

## Transaction mode policy (TransactionResult v1.1)

| `tx_mode` | Meaning |
|---|---|
| `LIVE_AA_USEROP` | Submitted by the AA worker. Status stays `CHAIN_SETTLEMENT_PENDING` until a receipt exists. |
| `LIVE_RPC_BROADCAST` | A transaction from the relayer EOA, for relayer-only calls such as monsoon grace. |
| `REPLAY_OF_VERIFIED_TESTNET_TX` | A replay of a receipt that passed the validator above. |
| `OFFLINE_SIMULATION` | Nothing was broadcast. `tx_hash` is null and a `simulation_id` is shown. |
| `ONCHAIN_ERROR` | A broadcast was attempted and failed. The error is shown as is. |

No component generates synthetic transaction hashes or explorer URLs.
