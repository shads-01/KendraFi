# KendraFi — Captured Automated Verification Proof

**Generated (UTC):** `2026-11-29T06:44:32.308483+00:00`  
**Overall Status:** `FAILURES DETECTED`  

| Suite / Check | Status | Duration | Exit Code |
| :--- | :---: | :---: | :---: |
| **Pytest Full Suite (Backend, Contracts, Red-Team, DB Security, Encoding)** | `PASS` | `71.41s` | `0` |
| **MFS 30-Day Lifecycle & Replay Protection Simulator (UTF-8)** | `PASS` | `4.31s` | `0` |
| **MFS 30-Day Lifecycle Simulator (Windows cp1252 Console Guard)** | `PASS` | `4.26s` | `0` |
| **Vitest BFF & RBAC Unit Security Suite** | `PASS` | `3.37s` | `0` |
| **Prisma Schema Validation** | `PASS` | `5.64s` | `0` |
| **TypeScript Typecheck (tsc --noEmit)** | `PASS` | `2.4s` | `0` |
| **ESLint Full-Repo Security & UI Checks** | `PASS` | `3.43s` | `0` |
| **Playwright Chromium E2E Suite** | `FAIL` | `41.9s` | `1` |

## Captured Output Tails

### Pytest Full Suite (Backend, Contracts, Red-Team, DB Security, Encoding)
```text
........................................................................ [ 54%]
............................................................             [100%]
132 passed in 67.03s (0:01:07)
```

### MFS 30-Day Lifecycle & Replay Protection Simulator (UTF-8)
```text

[2/6] Sending 30 daily HMAC-signed MFS installments...
  Day  1: PARTIALLY_PAID  Paid ৳  1,515.41 (3.3%)
  Day 15: PARTIALLY_PAID  Paid ৳ 22,731.15 (50.0%)
  Day 30: REPAID          Paid ৳ 45,462.33 (100.0%)
  Final: REPAID — Yield distributed: ৳37.37

[3/6] Testing deduplication (replay attack)...
  PASS: Duplicate tx_id 'BKASH-TX-DAY01-1795934599' correctly rejected (is_new=False)

[4/6] Testing expired timestamp rejection...
  PASS: Expired timestamp correctly rejected (MFS_PROVIDER_TIMESTAMP_EXPIRED)

[5/6] Testing wrong HMAC signature rejection...
  PASS: Wrong HMAC correctly rejected (MFS_PROVIDER_SIGNATURE_MISMATCH)

[6/6] Testing tampered amount rejection...
  PASS: Tampered amount correctly rejected (MFS_PROVIDER_SIGNATURE_MISMATCH)

======================================================================
ALL 6 MFS LIFECYCLE TESTS PASSED
Results saved to: F:\Hackaton\KendraFi\api\data\mfs_lifecycle_results.json
Status transitions: ACTIVE → PARTIALLY_PAID → REPAID ✓
Security: Replay ✗ | Expired ✗ | Wrong HMAC ✗ | Tampered Amount ✗
======================================================================
```

### MFS 30-Day Lifecycle Simulator (Windows cp1252 Console Guard)
```text

[2/6] Sending 30 daily HMAC-signed MFS installments...
  Day  1: PARTIALLY_PAID  Paid ৳  1,515.41 (3.3%)
  Day 15: PARTIALLY_PAID  Paid ৳ 22,731.15 (50.0%)
  Day 30: REPAID          Paid ৳ 45,462.33 (100.0%)
  Final: REPAID — Yield distributed: ৳37.37

[3/6] Testing deduplication (replay attack)...
  PASS: Duplicate tx_id 'BKASH-TX-DAY01-1795934603' correctly rejected (is_new=False)

[4/6] Testing expired timestamp rejection...
  PASS: Expired timestamp correctly rejected (MFS_PROVIDER_TIMESTAMP_EXPIRED)

[5/6] Testing wrong HMAC signature rejection...
  PASS: Wrong HMAC correctly rejected (MFS_PROVIDER_SIGNATURE_MISMATCH)

[6/6] Testing tampered amount rejection...
  PASS: Tampered amount correctly rejected (MFS_PROVIDER_SIGNATURE_MISMATCH)

======================================================================
ALL 6 MFS LIFECYCLE TESTS PASSED
Results saved to: F:\Hackaton\KendraFi\api\data\mfs_lifecycle_results.json
Status transitions: ACTIVE → PARTIALLY_PAID → REPAID ✓
Security: Replay ✗ | Expired ✗ | Wrong HMAC ✗ | Tampered Amount ✗
======================================================================
```

### Vitest BFF & RBAC Unit Security Suite
```text
[1m[46m RUN [49m[22m [36mv3.2.7 [39m[90mF:/Hackaton/KendraFi[39m

 [32m✓[39m tests/part4/rbac.test.ts [2m([22m[2m68 tests[22m[2m)[22m[32m 22[2mms[22m[39m
 [32m✓[39m tests/part4/mfs-simulate-guard.test.ts [2m([22m[2m2 tests[22m[2m)[22m[32m 11[2mms[22m[39m
 [32m✓[39m tests/part4/public-routes.test.ts [2m([22m[2m11 tests[22m[2m)[22m[32m 14[2mms[22m[39m

[2m Test Files [22m [1m[32m3 passed[39m[22m[90m (3)[39m
[2m      Tests [22m [1m[32m81 passed[39m[22m[90m (81)[39m
[2m   Start at [22m 12:43:28
[2m   Duration [22m 1.57s[2m (transform 280ms, setup 0ms, collect 1.15s, tests 48ms, environment 1ms, prepare 1.23s)[22m
```

### Prisma Schema Validation
```text
The schema at prisma\schema.prisma is valid 🚀

Loaded Prisma config from prisma.config.ts.

Prisma schema loaded from prisma\schema.prisma.
┌─────────────────────────────────────────────────────────┐
│  Update available 7.10.1 -> 8.0.0-rc.36                 │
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

### Playwright Chromium E2E Suite
```text
      - waiting for getByText('[OFFLINE SIMULATION]').first()


      11 |   // 2. Navigate to Workspace -> runs real Scenario A against live Next.js + FastAPI
      12 |   await page.getByRole("button", { name: "Workspace", exact: true }).first().click();
    > 13 |   await expect(page.getByText("[OFFLINE SIMULATION]").first()).toBeVisible({ timeout: 30_000 });
         |                                                                ^
      14 |
      15 |   // 3. Submit custom valid Bangla restock request (25,000 BDT / 15 days)
      16 |   await page.getByRole("button", { name: /Evaluate Live/i }).click();
        at F:\Hackaton\KendraFi\tests\e2e\full-stack-journey.spec.ts:13:64

    Error Context: test-results\full-stack-journey-Real-fu-8d650--DSCR-Appeal-2-of-3-Endorse-chromium\error-context.md

    attachment #2: trace (application/zip) ─────────────────────────────────────────────────────────
    test-results\full-stack-journey-Real-fu-8d650--DSCR-Appeal-2-of-3-Endorse-chromium\trace.zip
    Usage:

        npx playwright show-trace test-results\full-stack-journey-Real-fu-8d650--DSCR-Appeal-2-of-3-Endorse-chromium\trace.zip

    ────────────────────────────────────────────────────────────────────────────────────────────────

  1 failed
    [chromium] › tests\e2e\full-stack-journey.spec.ts:3:5 › Real full-stack start-to-finish journey (no API mocks): Bangla request -> Escrow -> bKash Ledger -> DSCR Appeal + 2-of-3 Endorse 
  2 passed (41.1s)
```
