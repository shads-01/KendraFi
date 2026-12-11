# KendraFi — Captured Automated Verification Proof

**Generated (UTC):** `2026-12-11T07:32:14.856151+00:00`  
**Overall Status:** `FAILURES DETECTED`  
**Pending external evidence:** `3` (Base Sepolia Protocol Evidence (verify_testnet_protocol.py), Usability Session Evidence (validate_usability_evidence.py), Live Postgres Security Proof)  

| Suite / Check | Status | Duration | Exit Code |
| :--- | :---: | :---: | :---: |
| **Pytest Full Suite (Backend, Contracts, Red-Team, DB Security, Encoding)** | `FAIL` | `83.13s` | `1` |
| **Pytest Agent Suite (tests/agents, incl. I5 fault matrix)** | `PASS` | `21.44s` | `0` |
| **MFS 30-Day Lifecycle & Replay Protection Simulator (UTF-8)** | `PASS` | `2.08s` | `0` |
| **MFS 30-Day Lifecycle Simulator (Windows cp1252 Console Guard)** | `PASS` | `2.06s` | `0` |
| **Vitest BFF & RBAC Unit Security Suite** | `PASS` | `1.53s` | `0` |
| **Prisma Schema Validation** | `PASS` | `1.24s` | `0` |
| **TypeScript Typecheck (tsc --noEmit)** | `PASS` | `2.91s` | `0` |
| **ESLint Full-Repo Security & UI Checks** | `PASS` | `2.77s` | `0` |
| **Vitest AA Worker Suite (test:aa)** | `PASS` | `2.11s` | `0` |
| **Vitest Frontend Suite (test:ui)** | `PASS` | `1.34s` | `0` |
| **Foundry Contract Suite (forge test)** | `PASS` | `0.14s` | `0` |
| **Playwright Chromium E2E Suite (fixture-contract + unmocked integration + chain-failure)** | `PASS` | `124.87s` | `0` |
| **Base Sepolia Protocol Evidence (verify_testnet_protocol.py)** | `PENDING` | `0.07s` | `1` |
| **Usability Session Evidence (validate_usability_evidence.py)** | `PENDING` | `0.04s` | `1` |
| **Partner Claim Evidence (validate_partner_evidence.py)** | `PASS` | `0.04s` | `0` |
| **Live Postgres Security Proof** | `PENDING` | `0s` | `None` |

## Captured Output Tails

### Pytest Full Suite (Backend, Contracts, Red-Team, DB Security, Encoding)
```text
E   Failed: PENDING (I4 not run): NO_EVIDENCE: /run/media/arkosaha/Volume1/KendraFi-integration/contracts/deployment_receipt.json does not exist (no live Base Sepolia run recorded)
__________________ test_requires_five_real_consented_sessions __________________
tests/test_usability_evidence.py:20: in test_requires_five_real_consented_sessions
    assert result["problems"] == [], (
E   AssertionError: Usability evidence is pending: expected exactly 5 sessions, found 0
E   assert ['expected ex...ons, found 0'] == []
E     
E     Left contains one more item: 'expected exactly 5 sessions, found 0'
E     Use -v to get more diff
=============================== warnings summary ===============================
tests/agents/test_fault_matrix.py: 8133 warnings
tests/integration/test_protocol_backend.py: 6891 warnings
tests/test_contract_invariants.py: 23206 warnings
tests/test_contracts_evm.py: 16450 warnings
  /run/media/arkosaha/Volume1/KendraFi-integration/.venv/lib/python3.14/site-packages/cached_property.py:27: DeprecationWarning: 'asyncio.iscoroutinefunction' is deprecated and slated for removal in Python 3.16; use inspect.iscoroutinefunction() instead
    if asyncio.iscoroutinefunction(self.func):

-- Docs: https://docs.pytest.org/en/stable/how-to/capture-warnings.html
=========================== short test summary info ============================
FAILED tests/integration/test_handoffs.py::test_lead_handoff_and_merge_record_are_complete[lead-1]
FAILED tests/integration/test_handoffs.py::test_lead_handoff_and_merge_record_are_complete[lead-2]
FAILED tests/integration/test_public_protocol_evidence.py::test_public_protocol_evidence_matches_integrated_backend
FAILED tests/test_onchain_evidence.py::test_evidence_is_real_and_bound_to_exact_facilities
FAILED tests/test_usability_evidence.py::test_requires_five_real_consented_sessions
5 failed, 455 passed, 54680 warnings in 80.96s (0:01:20)
```

### Pytest Agent Suite (tests/agents, incl. I5 fault matrix)
```text
....................................................................     [100%]
=============================== warnings summary ===============================
tests/agents/test_fault_matrix.py: 8133 warnings
  /run/media/arkosaha/Volume1/KendraFi-integration/.venv/lib/python3.14/site-packages/cached_property.py:27: DeprecationWarning: 'asyncio.iscoroutinefunction' is deprecated and slated for removal in Python 3.16; use inspect.iscoroutinefunction() instead
    if asyncio.iscoroutinefunction(self.func):

-- Docs: https://docs.pytest.org/en/stable/how-to/capture-warnings.html
68 passed, 8133 warnings in 19.90s
```

### MFS 30-Day Lifecycle & Replay Protection Simulator (UTF-8)
```text
[2/6] Sending 30 daily HMAC-signed MFS installments...
  Day  1: ACTIVE          Paid ৳  1,515.41 (3.3%)
  Day 15: ACTIVE          Paid ৳ 22,731.15 (50.0%)
  Day 30: OFFCHAIN_PAID   Paid ৳ 45,462.33 (100.0%)
  MFS ledger: OFFCHAIN_PAID (collateral still locked; chain repayment not yet confirmed)
  Chain ledger: REPAID via OFFLINE_SIMULATION (SIM-REPAY-DF0EBFA8DC89) — offline simulation, not testnet evidence

[3/6] Testing deduplication (replay attack)...
  PASS: Duplicate tx_id 'BKASH-TX-DAY01-1796974194' correctly rejected (is_new=False)

[4/6] Testing expired timestamp rejection...
  PASS: Expired timestamp correctly rejected (MFS_PROVIDER_TIMESTAMP_EXPIRED)

[5/6] Testing wrong HMAC signature rejection...
  PASS: Wrong HMAC correctly rejected (MFS_PROVIDER_SIGNATURE_MISMATCH)

[6/6] Testing tampered amount rejection...
  PASS: Tampered amount correctly rejected (MFS_PROVIDER_SIGNATURE_MISMATCH)

======================================================================
ALL 6 MFS LIFECYCLE TESTS PASSED
Results saved to: /run/media/arkosaha/Volume1/KendraFi-integration/api/data/mfs_lifecycle_results.json
Status transitions: ACTIVE → OFFCHAIN_PAID → REPAID (offline-simulated chain) ✓
Security: Replay ✗ | Expired ✗ | Wrong HMAC ✗ | Tampered Amount ✗
======================================================================
```

### MFS 30-Day Lifecycle Simulator (Windows cp1252 Console Guard)
```text
[2/6] Sending 30 daily HMAC-signed MFS installments...
  Day  1: ACTIVE          Paid ৳  1,515.41 (3.3%)
  Day 15: ACTIVE          Paid ৳ 22,731.15 (50.0%)
  Day 30: OFFCHAIN_PAID   Paid ৳ 45,462.33 (100.0%)
  MFS ledger: OFFCHAIN_PAID (collateral still locked; chain repayment not yet confirmed)
  Chain ledger: REPAID via OFFLINE_SIMULATION (SIM-REPAY-6AA71F65E967) — offline simulation, not testnet evidence

[3/6] Testing deduplication (replay attack)...
  PASS: Duplicate tx_id 'BKASH-TX-DAY01-1796974196' correctly rejected (is_new=False)

[4/6] Testing expired timestamp rejection...
  PASS: Expired timestamp correctly rejected (MFS_PROVIDER_TIMESTAMP_EXPIRED)

[5/6] Testing wrong HMAC signature rejection...
  PASS: Wrong HMAC correctly rejected (MFS_PROVIDER_SIGNATURE_MISMATCH)

[6/6] Testing tampered amount rejection...
  PASS: Tampered amount correctly rejected (MFS_PROVIDER_SIGNATURE_MISMATCH)

======================================================================
ALL 6 MFS LIFECYCLE TESTS PASSED
Results saved to: /run/media/arkosaha/Volume1/KendraFi-integration/api/data/mfs_lifecycle_results.json
Status transitions: ACTIVE → OFFCHAIN_PAID → REPAID (offline-simulated chain) ✓
Security: Replay ✗ | Expired ✗ | Wrong HMAC ✗ | Tampered Amount ✗
======================================================================
```

### Vitest BFF & RBAC Unit Security Suite
```text
RUN  v3.2.7 /run/media/arkosaha/Volume1/KendraFi-integration

 ✓ tests/part4/zerotrust-client-ip.test.ts (3 tests) 44ms
 ✓ tests/part4/rbac.test.ts (68 tests) 42ms
 ✓ tests/part4/mfs-simulate-guard.test.ts (2 tests) 25ms
 ✓ tests/part4/public-routes.test.ts (11 tests) 27ms

 Test Files  4 passed (4)
      Tests  84 passed (84)
   Start at  13:29:58
   Duration  989ms (transform 366ms, setup 0ms, collect 755ms, tests 138ms, environment 1ms, prepare 770ms)
```

### Prisma Schema Validation
```text
The schema at prisma/schema.prisma is valid 🚀

Loaded Prisma config from prisma.config.ts.

Prisma schema loaded from prisma/schema.prisma.
┌─────────────────────────────────────────────────────────┐
│  Update available 7.10.1 -> 8.0.0-rc.42                 │
│                                                         │
│  This is a major update - please follow the guide at    │
│  https://pris.ly/d/major-version-upgrade                │
│                                                         │
│  Run the following to update                            │
│    npm i --save-dev prisma@latest                       │
│    npm i @prisma/client@latest                          │
└─────────────────────────────────────────────────────────┘
```

### TypeScript Typecheck (tsc --noEmit)
```text

```

### ESLint Full-Repo Security & UI Checks
```text

```

### Vitest AA Worker Suite (test:aa)
```text
RUN  v3.2.7 /run/media/arkosaha/Volume1/KendraFi-integration

 ✓ tests/aa/provider-config.test.ts (5 tests | 1 skipped) 14ms
 ✓ tests/aa/server.test.ts (7 tests) 139ms
 ✓ tests/aa/agent-account.test.ts (6 tests) 152ms

 Test Files  3 passed (3)
      Tests  17 passed | 1 skipped (18)
   Start at  13:30:06
   Duration  1.56s (transform 417ms, setup 0ms, collect 825ms, tests 305ms, environment 1ms, prepare 337ms)
```

### Vitest Frontend Suite (test:ui)
```text
RUN  v3.2.7 /run/media/arkosaha/Volume1/KendraFi-integration

 ✓ tests/frontend/mandate-and-capital.test.ts (2 tests) 12ms
 ✓ tests/frontend/execution-result.test.ts (8 tests) 23ms

 Test Files  2 passed (2)
      Tests  10 passed (10)
   Start at  13:30:08
   Duration  741ms (transform 146ms, setup 0ms, collect 230ms, tests 35ms, environment 1ms, prepare 459ms)
```

### Foundry Contract Suite (forge test)
```text
[PASS] test_revertOnExpiredSessionInEscrow() (gas: 174770)
[PASS] test_revertOnForgedBorrowerSignature() (gas: 202440)
[PASS] test_revertOnForgedGuarantorSignature() (gas: 277072)
[PASS] test_revertOnInsufficientRealCollateral() (gas: 276040)
[PASS] test_revertOnMonsoonAfterDefaultOrRepay() (gas: 891441)
[PASS] test_revertOnMonsoonAfterRepay() (gas: 1050644)
[PASS] test_revertOnRevokedBorrowerSessionInEscrow() (gas: 215231)
[PASS] test_revertOnStakeExceeding40PercentCap() (gas: 181471)
[PASS] test_revertOnStakeMoreThanOnePaisaOverCap() (gas: 181147)
[PASS] test_revertOnStakeMutationEvenWithinCap() (gas: 190708)
[PASS] test_revertOnTenorDeadlineFunderOrRiskMutation() (gas: 848406)
[PASS] test_revertOnUnauthorizedCaller() (gas: 147091)
[PASS] test_revertOnUnauthorizedFunderEvenWhenSigned() (gas: 148136)
[PASS] test_revertOnUnregisteredAgent() (gas: 208843)
[PASS] test_revertOnUnverifiedSupplierAddress() (gas: 154738)
[PASS] test_revertOnYieldExceedingInterest() (gas: 151155)
[PASS] test_revertWhenStakeExceedsGuarantorSessionPolicy() (gas: 244002)
[PASS] test_revokedOrExpiredSessionFailsUserOperationPath() (gas: 151438)
[PASS] test_sessionAllowsOnlyOriginationAndRepayment() (gas: 402619)
[PASS] test_sessionCannotApproveTokensSendValueOrLeaveTarget() (gas: 1487910)
[PASS] test_sessionRejectsOriginationWhereAccountIsNotAParty() (gas: 1497614)
[PASS] test_zeroGraceOneDayFacilityDefaultsAfterMaturity() (gas: 834687)
Suite result: ok. 42 passed; 0 failed; 0 skipped; finished in 15.18ms (93.72ms CPU time)

Ran 1 test suite in 16.31ms (15.18ms CPU time): 42 tests passed, 0 failed, 0 skipped (42 total tests)
```

### Playwright Chromium E2E Suite (fixture-contract + unmocked integration + chain-failure)
```text
  ✓   5 [fixture-contract] › tests/e2e/evidence-integrity.spec.ts:48:5 › blocked and chain-error runs show no downstream proof or approval (4.3s)
  ✓   6 [fixture-contract] › tests/e2e/evidence-integrity.spec.ts:69:5 › a failed chain settlement is reported as failed, never as success (3.9s)
  ✓   7 [fixture-contract] › tests/e2e/judge-hardening.spec.ts:12:5 › Bilingual toggle, custom Bangla request, honest offline mode, and shopkeeper appeal UX (6.2s)
  ✓   8 [fixture-contract] › tests/e2e/mandate-capital.spec.ts:14:5 › workspace shows the full capital stack and owner-mandate consent model (3.9s)
  ✓   9 [fixture-contract] › tests/e2e/mandate-capital.spec.ts:43:5 › Risk Study is presented as a synthetic mechanism simulation, never an empirical backtest (2.4s)
  ✓  10 [fixture-contract] › tests/e2e/scenario-a.spec.ts:17:5 › Scenario A renders locked CNP negotiation, settlement and signers from mocked execute API (4.5s)
  ✓  11 [integration] › tests/e2e/full-stack-journey.spec.ts:4:5 › Real full-stack start-to-finish journey (no API mocks): Bangla request -> Escrow -> bKash Ledger -> DSCR Appeal + 2-of-3 Endorse (9.0s)
  ✓  12 [integration] › tests/e2e/protocol-lifecycle.spec.ts:27:5 › a slow real response cannot be overtaken: every request control stays locked until it lands (5.7s)
  ✓  13 [integration] › tests/e2e/protocol-lifecycle.spec.ts:60:5 › a risk-blocked request shows its own block and no deal artifacts (5.3s)
  ✓  14 [integration] › tests/e2e/protocol-lifecycle.spec.ts:75:5 › no fixture file or fixture identifier reaches the browser on the live path (5.1s)
  ✓  15 [integration] › tests/integration/test_frontend_backend.spec.ts:33:5 › real custom execution renders only its actual evidence (5.4s)
  ✓  16 [integration] › tests/integration/test_frontend_backend.spec.ts:54:5 › reload rehydrates the facility from the server ledger without re-executing (7.4s)
  ✓  17 [integration] › tests/integration/test_frontend_backend.spec.ts:74:5 › evidence-driven holds render their own durable state and no deal artifacts (5.6s)
  ✓  18 [integration-chain-failure] › tests/integration/test_frontend_backend.spec.ts:90:5 › @chain-failure real chain failure cannot fall back to fixture proof (4.5s)

  18 passed (2.1m)

[WebServer] INFO:     Started server process [172292]
[WebServer] INFO:     Waiting for application startup.
[WebServer] INFO:     Application startup complete.
[WebServer] INFO:     Uvicorn running on http://127.0.0.1:8000 (Press CTRL+C to quit)
[WebServer] INFO:     Started server process [172307]
[WebServer] INFO:     Waiting for application startup.
[WebServer] INFO:     Application startup complete.
[WebServer] INFO:     Uvicorn running on http://127.0.0.1:8001 (Press CTRL+C to quit)
```

### Base Sepolia Protocol Evidence (verify_testnet_protocol.py)
```text
FAIL NO_EVIDENCE: /run/media/arkosaha/Volume1/KendraFi-integration/contracts/deployment_receipt.json does not exist (no live Base Sepolia run recorded)
```

### Usability Session Evidence (validate_usability_evidence.py)
```text
EVIDENCE_PENDING
- expected exactly 5 sessions, found 0
Run the five consented fixture-backed UI sessions per docs/USABILITY_PILOT_PROTOCOL.md before claiming evidence.
```

### Partner Claim Evidence (validate_partner_evidence.py)
```text
5 claims checked; 4 outreach slots still PENDING (no partnership claimed)
```

### Live Postgres Security Proof
```text
PENDING (no DISPOSABLE_POSTGRES_DSN supplied; nothing was run)
```
