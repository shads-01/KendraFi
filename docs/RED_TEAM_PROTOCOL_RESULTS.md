# Red-Team Protocol Results (Integration Task I5)

**Date:** 2026-12-11 · **Tree:** `integration/release` (Leads 5 → 3 → 1 → 2 → 4 merged, plus I1–I5 commits)
**Scope:** the integrated protocol: BFF, FastAPI, agents, signatures, chain gateway, escrow, ledger and UI.

## Method

- **Backend faults** (`tests/agents/test_fault_matrix.py`). Every request goes through the real FastAPI app with real HMAC; `TEST_BYPASS_AUTH` is never set. Faults are injected only at external boundaries: the AA-worker transport (`httpx.MockTransport`), the chain (a real `KendraEscrow` on py-evm), and the clock (`time_travel`).
- **Browser faults** (`tests/e2e/protocol-lifecycle.spec.ts`, `tests/integration/test_frontend_backend.spec.ts`). These run with no API mocks: real Next.js BFF → FastAPI → agents. The one interception holds a real request in flight and then forwards it unchanged; it never fabricates a response.
- **Rule.** Every failure got a named regression test that was red before its fix and green after it. No expectation was loosened to hide a defect.

## Backend fault matrix: 25 passed (F01–F13 plus the R-series review regressions below)

| ID | Fault | Test | Result |
|---|---|---|---|
| F01 | Unsigned, stale (>30 s) or body-tampered API request | `test_f01_…` | 401; no facility created |
| F02 | AA worker returns 500, or reports a failed UserOp | `test_f02_…` (2 cases) | `CHAIN_SETTLEMENT_FAILED`, never ACTIVE or simulated; ledger agrees |
| F03 | Chain timeout | `test_f03_…` | Stays pending, reconciles to failed, exactly one submission |
| F04 | Arbitrary selector or action sent to the worker | `test_f04_…` | `ACTION_NOT_ALLOWED` before any request; only ORIGINATE/REPAY allowed |
| F05 | Mutated principal, yield or supplier, or a forged guarantor signature | `test_f05_…` (4 cases) | Reverts on-chain; `CHAIN_SETTLEMENT_FAILED`; `dueAt == 0` |
| F06 | Expired mandate or revoked session key | `test_f06_…` | NO_DEAL `MISSING_AGENT_CONSENT`; no artifacts |
| F07 | Wash ring (AGT-05) or thin evidence (AGT-02) | `test_f07_…` | `SYBIL_WASH_COLLUSION_HOLD` / `INSUFFICIENT_EVIDENCE`; no deal artifacts |
| F08 | Fixture leakage on the live path | `test_f08_…` | No fixture file is opened |
| F09 | Unknown facility, or a missing, foreign or wrong-issuer weather attestation | `test_f09_…` | 404/400; the relayer is never called |
| F10 | MFS replay, stale MFS timestamp, wrong borrower | `test_f10_…` | Idempotent / 401 / 409; paid amount unchanged |
| F11 | Canonical demo IDs used on payment, repayment or extension routes | `test_f11_…` | 404; nothing is seeded |
| F12 | Partial payment, then maturity | `test_f12_…` | 401/400/404, and 409 before maturity; after real maturity `liquidateDefault` puts on-chain status 5 (DEFAULTED); later MFS credits refused |
| F13 | One visitor exhausts the shared rate limit | `test_f13_…` | Still throttled per visitor; another visitor unaffected |

## Browser fault matrix: 18 of 18 Playwright tests pass (all projects)

| ID | Fault | Test | Result |
|---|---|---|---|
| B01 | Stale UI response (slow real request) | `a slow real response cannot be overtaken…` | Every request control stays disabled until the response lands; one request only; its own result renders |
| B02 | Risk-blocked request (90,000 BDT, DSCR below 1.25) | `a risk-blocked request shows its own block…` | `BLOCKED_ADVERSARIAL` `TIER2_INSUFFICIENT_DSCR`; no transaction, signatures or simulation id |
| B03 | Fixture leakage to the browser | `no fixture file or fixture identifier reaches the browser…` | No fixture URL fetched; no fixture identifiers rendered |
| B04 | Reload | `reload rehydrates the facility from the server ledger…` | Rehydrated from `GET /api/kendra/ledger` without re-executing |
| B05 | Chain failure | `@chain-failure real chain failure cannot fall back to fixture proof` | `CHAIN_SETTLEMENT_FAILED`; no fixture proof shown |

## Findings and fixes

| # | Finding | Severity | Owner | Fix | Regression tests |
|---|---|---|---|---|---|
| 1 | Contract pack v1.1 rounds stakes half-up to the paisa, but both contracts enforce the cap exactly. An 800 BDT one-day facility reverted with `STAKE_EXCEEDS_40_PERCENT_CAP`, then `STAKE_EXCEEDS_SESSION_POLICY`. | Critical | Lead 1 | A 0.01 BDTc tolerance in `KendraEscrow` and `AgentSessionAccount` | `test_packRoundedStakeWithinOnePaisaOfCapSettles`, `test_revertOnStakeMoreThanOnePaisaOverCap`, F12 |
| 2 | Payment and repayment routes created canonical demo facilities that were never originated (a fixture fallback on a live path). | Critical | Lead 2 / Lead 5 | Removed `seed_demo_facility_if_allowed` and the SQLite seeding. `test_mfs_webhook_idempotency` now originates its facility first; its assertions are unchanged. | F11 |
| 3 | No backend path to default a matured facility, so the one-day-default claim had no product route. | Important | Lead 2 | `run_default_sweep`, `POST /api/kendra/default` (HMAC, validated, rate-limited, 409 before maturity), and `liquidate_default` on every gateway | F12, `test_grace_through_aa_gateway_needs_a_live_relayer` |
| 4 | The BFF forwarded no client IP, so every visitor shared one FastAPI bucket: one visitor's 10 executes locked everyone out for a minute. Found when the full Playwright run hit real 429s. | Important | Lead 5 | `endUserIp()` in `src/lib/zerotrust.ts` sends the platform's first `x-forwarded-for` hop as `X-Kendra-End-User-IP`; FastAPI trusts that header only on a fresh, valid BFF HMAC (review I6). Each Playwright test is a distinct visitor (`tests/e2e/visitor.ts`). | `tests/part4/zerotrust-client-ip.test.ts` (red, then green), F13 |
| 5 | The release gate `test_evidence_is_real_and_bound_to_exact_facilities` was skipped when evidence was missing. | Important | Lead 1 | It now fails as `PENDING (I4 not run)` | itself |
| 6 | The chain-failure Next dev server rewrote the tracked `next-env.d.ts`. | Minor | Integration | Playwright `globalTeardown` restores it | full Playwright run leaves the tree clean |
| 7 | Self-introduced while fixing #4: a top-level `next/headers` import broke the plain-Node HMAC interop path. | Important | Integration | `next/headers` is loaded lazily inside `endUserIp()` | existing `test_cross_runtime_hmac_node_to_python` / `_python_to_node` (red, then green) |

## Open items (narrowed or pending, not fixed here)

- **Off-chain partial payments are not netted against on-chain liquidation.** In F12, 300 BDT of MFS credit stays off-chain while `liquidateDefault` treats the whole facility as defaulted. Narrowed claim: default liquidation is proven; partial-payment netting is not.
- **`POST /api/kendra/default` has no scheduler or BFF caller yet.** ADR-0004 needs a scheduled sweep.
- **`/api/kendra/repay` simulated sweep** still exists on the labelled offline-simulation gateway only; on a live gateway it is refused (`REPAYMENT_NEEDS_MFS_RECEIPTS`, review I2).
- **`POST /api/kendra/reconcile` has no scheduler either.** Outcome-unknown and pending submissions reconcile only when it is called.
- **Off-chain maturity vs on-chain `dueAt`.** The default sweep uses the off-chain `created_at`; an early sweep reverts on-chain and the facility resumes its prior status (R-I3/I4), so this is a wasted transaction, not a wrong state.
- **Key custody and relayer count (review I3/I5), narrowed not fixed:** FastAPI reads all five agent session keys and broadcasts grace/liquidation with its own relayer key. See `deploy/README.md` and `docs/THREAT_MODEL.md` T11/T13; per-agent key isolation and a single relayer are not claimed.
- **Stake tolerance (review M1):** the 0.01 BDTc tolerance is absolute; `_validateSessionCallData` applies none, so a pack-rounded stake can still fail there. Not reached by the canonical facility.
- **Retired names kept only where pinned by legacy tests (review M3):** the `run_empirical_backtest` alias and `docs/traces/scenario_c_bailout_trace.json`; neither is on a judge-facing surface.
- **Auth outside production.** HMAC is bypassed when the secret is unset or `TEST_BYPASS_AUTH` is true. Body validation runs before the HMAC check, so an unsigned invalid body gets 400, not 401.
- **Forwarded-IP trust.** The BFF trusts the platform's `x-forwarded-for` (Vercel overwrites it at the edge). Behind another proxy, that proxy must overwrite it.
- **External evidence still PENDING:**
  - Base Sepolia I4 run (no protected keys, no bundler)
  - live bundler probe (`tests/aa/provider-config.test.ts`, runs only with `BUNDLER_RPC_URL`)
  - live Postgres proof (no disposable DSN)
  - `npm run test:auth` (needs Docker)
  - five integrated usability sessions

## Independent whole-branch review

A fresh reviewer that did not write the code reviewed `2761e43` read-only. Every Critical or Important finding was fixed with a named regression test, or narrowed in the claim surfaces where the code was not changed.

| # | Finding | Resolution | Evidence |
|---|---|---|---|
| C1 | Test-issuer weather attestations were accepted in production | Fixed: `verify_monsoon_attestation` refuses them when `is_production_runtime()` | `test_r_c1_…` |
| C2 | A worker timeout after send was recorded as a durable failure, so a retry could double-submit | Fixed: `ChainOutcomeUnknown`, idempotency keys, worker `GET /v1/userops/by-key/<key>`, `POST /api/kendra/reconcile` | `test_r_c2_…` (2), `tests/aa/server.test.ts` idempotency test |
| I1 | Worker GET lookups were unsigned and lookup errors failed pending facilities | Fixed: GETs sign their path; lookup errors keep the facility pending | `test_r_i1_…`, worker vitest |
| I2 | Live repayment could be marked repaid without MFS receipts | Fixed: refused on live gateways | `test_r_i2_…` |
| I3 | Default sweep and liquidation relayer path | Lock/status fixed (`test_r_i3_i4_…`); relayer-in-FastAPI deployment gap **narrowed** in deploy README and THREAT_MODEL T13 | `test_r_i3_i4_…` |
| I4 | A failed follow-on transaction overwrote the origination evidence and status | Fixed: resumes prior status; origination kept in `tx_result.origination` | `test_r_i3_i4_…` |
| I5 | All five agent keys live in one FastAPI process | **Narrowed**: per-agent key isolation removed from the claims (THREAT_MODEL T11, deploy README) | docs |
| I6 | Forwarded-IP header spoofable by any caller | Fixed: HMAC-gated `X-Kendra-End-User-IP` | `test_r_i6_…`, `tests/part4/zerotrust-client-ip.test.ts` |
| M1 | Absolute stake tolerance; none in session validation | Noted (open items) | — |
| M2 | F05 "supplier" case hit the KYB check, not the signature binding | Fixed: mutates to a second allowlisted KYB supplier | `test_f05_…` |
| M3 | Retired names in types, model labels and the FSM docstring | Fixed in `types/index.ts`, model labels and the docstring; two legacy-pinned remnants noted | — |
| M4 | Live path fell back to the public Anvil dev funder | Fixed: production requires `KENDRA_FUNDER_ADDRESS`; vars documented in `.env.example` | `test_r_m4_…` |
| M5 | Settlement overwrote `paid_bdt` with gross, erasing accepted overpayment | Fixed: `max(paid, gross)` | backend suite |

**Unresolved Critical/Important findings:** 0. I3 (deployment part) and I5 are resolved by narrowing the claim, not by code, as the integration plan allows.
