# KendraFi — Captured Automated Verification Proof

**Generated (UTC):** `2026-11-28T11:12:34.721397+00:00`  
**Overall Status:** `FAILURES DETECTED`  

| Suite / Check | Status | Duration | Exit Code |
| :--- | :---: | :---: | :---: |
| **Pytest Full Suite (Backend, Contracts, Red-Team, DB Security, Encoding)** | `PASS` | `90.68s` | `0` |
| **MFS 30-Day Lifecycle & Replay Protection Simulator (UTF-8)** | `PASS` | `5.73s` | `0` |
| **MFS 30-Day Lifecycle Simulator (Windows cp1252 Console Guard)** | `PASS` | `4.62s` | `0` |
| **Vitest BFF & RBAC Unit Security Suite** | `PASS` | `3.34s` | `0` |
| **Prisma Schema Validation** | `PASS` | `2.23s` | `0` |
| **TypeScript Typecheck (tsc --noEmit)** | `PASS` | `3.26s` | `0` |
| **ESLint Full-Repo Security & UI Checks** | `PASS` | `6.38s` | `0` |
| **Playwright Chromium E2E Suite** | `FAIL` | `244.05s` | `1` |

## Captured Output Tails

### Pytest Full Suite (Backend, Contracts, Red-Team, DB Security, Encoding)
```text
........................................................................ [ 54%]
............................................................             [100%]
132 passed in 87.47s (0:01:27)
```

### MFS 30-Day Lifecycle & Replay Protection Simulator (UTF-8)
```text

[2/6] Sending 30 daily HMAC-signed MFS installments...
  Day  1: PARTIALLY_PAID  Paid ৳  1,515.41 (3.3%)
  Day 15: PARTIALLY_PAID  Paid ৳ 22,731.15 (50.0%)
  Day 30: REPAID          Paid ৳ 45,462.33 (100.0%)
  Final: REPAID — Yield distributed: ৳37.37

[3/6] Testing deduplication (replay attack)...
  PASS: Duplicate tx_id 'BKASH-TX-DAY01-1795864080' correctly rejected (is_new=False)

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
  PASS: Duplicate tx_id 'BKASH-TX-DAY01-1795864085' correctly rejected (is_new=False)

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
RUN  v3.2.7 F:/Hackaton/KendraFi

 ✓ tests/part4/rbac.test.ts (68 tests) 14ms
 ✓ tests/part4/mfs-simulate-guard.test.ts (2 tests) 12ms
 ✓ tests/part4/public-routes.test.ts (11 tests) 14ms

 Test Files  3 passed (3)
      Tests  81 passed (81)
   Start at  17:08:10
   Duration  2.16s (transform 212ms, setup 0ms, collect 1.23s, tests 40ms, environment 1ms, prepare 2.56s)
```

### Prisma Schema Validation
```text
The schema at prisma\schema.prisma is valid 🚀

Loaded Prisma config from prisma.config.ts.

Prisma schema loaded from prisma\schema.prisma.
```

### TypeScript Typecheck (tsc --noEmit)
```text

```

### ESLint Full-Repo Security & UI Checks
```text

```

### Playwright Chromium E2E Suite
```text
Isolated Next.js (start) failed to start on 127.0.0.1:60363
```
