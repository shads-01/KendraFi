# Admin Panel P0 — implementation evidence

Branch `feat/admin-panel`, base `2a40cfa` (origin/main). Design: `docs/superpowers/specs/2026-12-15-admin-panel-p0-design.md`.
Plan: `docs/superpowers/plans/2026-12-15-admin-panel-p0.md`.

**Status: P0 implementation is complete for Tasks 3–11 and 13. The repository release gate is NOT green.**
Task 12 (real-auth E2E) is blocked. Several Docker-backed and environment-backed gates were not run. See section 2.

Test ledger only: every money figure is a test-ledger value. No real money moves. No result here is an empirical
or live-market finding.

---

## 1. Commits

| Commit | Task | Subject |
| --- | --- | --- |
| 97fe892 | design | propose admin panel P0 design |
| 1013481 | design | resolve admin P0 builder questions |
| 0ad3936 | plan | add admin panel P0 implementation plan |
| f3e2439 | 1–2 | add P0 admin decision and platform RBAC |
| 31b77d1 | 2 | add P0 admin identity, audit, and shop suspension schema |
| 06211b6 | 3 | add platform session guard and MFA gate |
| fc14f4b | 3 | fail MFA closed outside dev/test and tighten MFA route (review fix) |
| bd83fd5 | 4 | add shared request, audit, masking, and formatting layer |
| a40a663 | 4 | require request metadata on admin audit rows; harden helpers (review fix) |
| 151f2cd | 5 | add audited staff provisioning and offboarding |
| e9a47ec | 5 | refuse unconfirmed self-registered identities in provisioning (review fix) |
| 3da0b96 | 6 | make document review hash-bound and race-safe |
| 71f7629 | 10 | guard existing commitments against suspended shops |
| 84ce03f | 7, 8, 9, 11 | hash-safe KYB queue, scoped shop directory, dashboard, audit viewer, and suspension |
| b0b3936 | 13 | launch reviewed shop onboarding and retire direct CLI |
| (this change) | 10, 13 | return the matching status code on every shop route; evidence and docs |

Grouping note: Tasks 7, 8, 9 and 11 share `src/lib/admin/queries/shops.ts`, the admin layout, and the shop detail page,
so they were committed together rather than split by hunk. Each task's scope is listed in its progress entry.

## 2. Command results (this session, Docker kept off)

| Command | Result | Notes |
| --- | --- | --- |
| `npm run lint` | PASS (exit 0) | "No ESLint warnings or errors" |
| `npm run typecheck` | PASS (exit 0) | `tsc --noEmit` clean |
| `npx vitest run --config tests/part4/vitest.unit.config.ts` | PASS 30 files, 601/601 | includes 4 admin-launch, 11 suspension, 8 shop-status, 12 KYB route, 8+ query-scope tests |
| `npm run test:ui` | PASS 3 files, 20/20 | |
| `npm run build` | PASS (exit 0) | all admin pages and `/api/admin/*` routes present in the route table |
| `npm run test:aa` | NOT PASSING (exit 1), not a code failure | `tests/aa/global-setup.ts` calls `spawnSync("npm")`; on this Windows host that cannot resolve `npm.cmd` without a shell. File unchanged on this branch. Pre-existing harness limitation. |
| `npm run test:api` | NOT PASSING (exit 2), environment | 38 collection errors: Python dependencies missing. `safe-pysha3` (transitive) has no Python 3.14 wheel and needs Microsoft C++ Build Tools, not installed. No dependency was changed. `api/data/` restored with `git checkout`. |
| `npm run test:auth` | NOT RUN | Docker-backed (`tests/part4/vitest.config.ts`, global setup starts the test database). Docker kept off by instruction. |
| `npm run test:e2e` | NOT RUN | Starts uvicorn (needs the API deps above) and needs Supabase sign-in. |
| `npm run test:e2e:admin` | NOT RUN, script does not exist | Task 12 blocked (section 4). |
| `forge test` (contracts/) | NOT RUN | `forge` is not installed on this host. Contracts are untouched on this branch. |

Earlier sessions, when Docker was available (recorded for traceability; not re-run this session):
- Task 3 guard/MFA 67/67 (unit). Task 4 admin unit 233/233.
- Task 5 provisioning 22/22 on real PostgreSQL 17 (`tests/part4/admin-db/admin-provision.test.ts`).
- Task 6 KYB race suite 28/28 on real PostgreSQL 17 (`tests/part4/admin-db/admin-kyb-races.test.ts`), including
  concurrent upload/review and approval/re-upload races and an audit-failure rollback. Mutation check: removing the
  view-proof check, the VERIFIED check, or the guarded update each made tests fail.
- Docker run of admin-db + admin + shop-onboarding + profile: 13 files, 339/339 (before Tasks 7–13).

## 3. Review outcomes

- Task 3: reviewer found MFA failing open when `NODE_ENV` was unset or staging. Fixed in fc14f4b. Re-review APPROVED.
- Task 4: reviewer found audit rows could omit request metadata. Fixed in a40a663. Re-review APPROVED.
- Task 5: reviewer APPROVED with minors; the security-relevant one (refuse unconfirmed self-registered identities) fixed in e9a47ec.
- Task 6: adversarial reviewer APPROVED, no Critical or Important findings. Minors recorded in progress.md:
  (1) actions do not check RBAC themselves (Tasks 7 and 11 route tests pin each action; Task 11 actions now also check);
  (2) the legacy-backlog "completed review" marker is any SHOP_APPROVE row, so reinstatement now requires the
  reinstater's DOC_VIEW of every current hash; (3) vanished-profile upload maps to a generic error (cosmetic).
- Tasks 7–13: independent security and test review run over `3da0b96..HEAD` (see section 6).

## 4. Task 12 — BLOCKED (stop condition)

Real-auth E2E needs: Supabase/GoTrue, a migrated test database, and `E2E_ADMIN_*` credentials for a SUPER_ADMIN and a
SUPPORT account with MFA. Docker is off, the environment is absent, and no credentials were provided. Per the handoff,
sign-in was not faked and no `tests/e2e/admin-*.spec.ts` was added. The auth.sessions revocation proof (design §7)
also needs this environment. **Request:** provide `E2E_ADMIN_*` and a running Supabase test stack, then run Task 12.

## 5. Mocks, stubs, fixtures and why they are acceptable

- `tests/part4/admin/*.test.ts` mock Prisma and transactions. They prove validation, error mapping, permission gating
  and audit/notice calls. They do NOT prove locking, rollback, RLS or audit immutability. Those are in
  `tests/part4/admin-db/` (run earlier with Docker; not re-run here).
- Suspension and commitment guards in `tests/part4/grameen.test.ts`, `guarantees.test.ts`, `loan-requests.test.ts` and
  `loan-settlement.test.ts`: `lockShopsInTx` and `assertShopsApprovedInTx` are mocked to "all approved", because those
  suites' fixtures are all approved and the lock queries are not what they test. The guard itself is covered by
  `tests/part4/admin/shop-status.test.ts` (8 tests with a fake transaction client). **Not covered: real-PostgreSQL
  concurrency for suspension** (a designed Task 10 test in `tests/part4/admin-db/`; NOT written in this session).
- `tests/part4/shop-onboarding.test.ts`: three expectations changed from `APPROVED` to `PENDING_REVIEW` for new shops.
  This is the intended launch behaviour (Task 13), not a weakened gate.
- Test fixtures in `admin-shop-suspension.test.ts`, `admin-shop-queries.test.ts`: fake Prisma objects. Document ids
  are UUIDs because `hasDocumentView` rejects non-UUIDs (this exposed a fixture bug, fixed).
- `DocumentViewer`: PDFs render in a same-origin iframe with the bytes from the audited stream route (no sandbox
  attribute, since an empty sandbox blocks PDF rendering).

## 6. Scoped review and gaps still open

Independent security and test review over `3da0b96..HEAD` (read-only, Docker off): verdict CHANGES_REQUIRED, no
Critical. Its seven Important findings were fixed in the following commit, each with a unit test or an explicit
route mapping:
1. Group-fund advance: the shop check moved into `repay()`'s own transaction, under the same lock that writes the advance.
2. Loan request creation: `assertShopsApprovedInTx` is the first statement of the insert transaction.
3. Opening bidding: asserts the borrower inside the transaction, and maps the failure to a status code.
4. Auto-bid rule: the rule write is checked under lock.
5. Consent route: `shopErrorResponse` before `authzErrorResponse`, so SHOP_SUSPENDED is returned, not a 500.
6. Meeting recording: asserted inside its transaction (judged an administrative group action under §10).
7. Own-shop exclusion: added to the KYB queue, backlog and pending-document counts.
Minor items fixed: activity tab gated by `audit:read_own` with the query narrowed to the caller's rows (spec §8);
exact "0.00" money text and SQL text pass-through; DOC_VIEW recorded only for streamable MIME types; masked fields
re-mask after 60 s; two test titles corrected to what they prove, and their assertions aligned with the spec.
Accepted as-is: the dashboard `SUM(amount_bdt - repaid_bdt)` aggregate (exact NUMERIC, no rate or split involved).

The reviewer ran no real-PostgreSQL suites, so the locking, RLS, trigger and race claims above are still UNVERIFIED at
runtime. Gates after these fixes: unit 601/601 (30 files), `tsc --noEmit` exit 0, lint clean, `npm run build` exit 0.

Known gaps (not covered by tests in this session):
- Real-PostgreSQL suspension concurrency tests (Task 10 brief).
- Task 11 real-DB reinstatement race tests.
- Shop-status UI tests (`admin-shop-status-ui.test.ts`), the KYB queries test file, and a full route-test matrix for
  Tasks 8–9. Coverage is partial and is labelled as such here.
- Staff-only shop-detail labels are English-only (the KYB and judge-facing screens are bilingual).
- The `team` tab shows staff names of the shop's organisation (names only, no contact data).
- Cover-advance pre-check (`coverArrears`) runs its shop-lock check in a transaction before the engine call, so a
  suspension committed in that window is not seen until the next request. This is a disclosed race window.

## 7. Files changed (summary)

- `src/lib/admin/**` — guard, HTTP wrapper, audit, validation, masking, notices, RBAC use, KYB actions, shop actions,
  read models (queue, workspace, shops, dashboard, audit). Reason: P0 admin core.
- `src/lib/shop-status.ts` (new) — suspension guard and locked shop checks, plus `ShopStatusError`.
- `src/lib/kyb-documents.ts`, `src/lib/shop-create.ts`, `src/lib/loan-requests.ts`, `loan-reschedule.ts`,
  `loan-settlement.ts`, `kendra-groups.ts` — locks and guards on commitment paths; launch flag `PENDING_REVIEW`.
- `src/app/api/admin/**` (new) — all admin routes; each uses `withAdminRoute` or `requireAdmin`.
- `src/app/api/guarantees/**`, `src/app/api/loan-requests/**`, `src/app/api/shop/**`, `src/app/api/kendra/**`,
  `src/app/api/wallet/mfs.ts`, `src/app/page.tsx` — shop status codes and guards.
- `src/app/admin/**` (new) — layout, Overview, KYB queue and workspace, shops directory and detail, audit, Security.
- `src/components/admin/**` (new) — shell, chips, money, masking, dialogs, document viewer, filters, tiles, MFA, suspension.
- `src/components/{AccountMenu,CommandCenterScreen,ProfileClient,ShopLoanRequest}.tsx` — suspended/rejected/pending copy.
- `scripts/admin-provision.mjs`, `package.json` (`admin:provision`, `admin:disable`) — audited staff provisioning.
- `scripts/review-shop.mjs` — deleted (direct-SQL review bypass retired).
- `docs/RUNNING_LOCALLY.md`, `architecture/README.md`, `architecture/13-admin.md`, `CLAUDE.md` — runbook, architecture, phase.
- `tests/part4/admin/**` and `tests/part4/admin-db/**` — new; several existing suites updated for mocks or launch behaviour.

## 8. Assumptions that need owner confirmation

1. Re-provisioning a disabled staff email is refused (UNIQUE constraints on `users.email` and `platform_admins.user_id`).
   Design §7 promised it. Owner decision needed.
2. Reinstatement requires the reinstating admin's own `DOC_VIEW` of every current document hash.
3. `SUPPORT` may suspend; only `SUPER_ADMIN` may reinstate (design matrix).
4. Savings deposit, withdrawal and meeting attendance are not gated by suspension (design §10 lists savings withdrawal as allowed).
5. Wallet money moves (mobile-money top-up, cash-out) stay blocked for non-approved shops and now return the matching code.
6. Bangla admin notice copy needs native-speaker review.
7. Real-environment proof still needed for: Supabase `auth.sessions` revocation on disable; the real Supabase seam in the
   provisioning CLI (`listUsers`, invite, session delete); IP capture behind the hosting proxy (advisory off Vercel).

## 9. Is P0 release-complete?

**No.** Implementation is complete for the tasks above. Release is not complete because:
- Task 12 (real-auth E2E) is blocked and not run.
- `test:auth`, `test:e2e`, `test:aa`, `test:api` and `forge test` were not passing or not run in this session.
- The real-PostgreSQL suspension and reinstatement suites were not written.
- The four baseline release gates in the plan (usability sessions, public testnet receipt, Lead 1/Lead 2 PR records,
  team-flow isolation failures) are not addressed by this branch and remain as recorded in the plan.
