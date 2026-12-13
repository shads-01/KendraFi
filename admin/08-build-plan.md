# 08 · Build plan, setup, testing and open questions

## 1. Getting started

```bash
git fetch origin
git checkout -b feat/admin-panel origin/main   # or from the branch the team says is current (feat/grameen-features)
npm install
cp .env.example .env.local                      # ask the team for real values; never commit .env.local
npm run dev                                     # Next.js on http://localhost:3000
```

The risk engine (FastAPI) must run for engine-backed figures and the health page. It reads its signing secret from
the environment, otherwise from `.env`; Next.js reads `.env.local`. **Both must hold the same
`ZEROTRUST_INTERNAL_HMAC_SECRET`**, or every engine call fails with 401 ("rate engine unreachable"). Locally:

```bash
export ZEROTRUST_INTERNAL_HMAC_SECRET="$(grep -E '^ZEROTRUST_INTERNAL_HMAC_SECRET=' .env.local | cut -d= -f2- | tr -d '"')"
.venv/bin/python -m uvicorn api.index:app --host 127.0.0.1 --port 8000 --reload
```

Read first: `admin/` (this folder), `architecture/11-data-model.md`, `architecture/12-grameen.md`, `DESIGN.md`,
`src/lib/rbac.ts`, `src/lib/auth-context.ts`, `src/lib/loan-requests.ts` (`settleIfDue`, `dueWhere`, `event`),
`src/lib/shop-create.ts` (`NEW_SHOP_STATUS`).

## 2. Phases and tasks

Small PRs, one feature each (CLAUDE.md: one feature per branch, small reviewable changes). Each task lists its
done-criteria.

### Phase 0 — foundation (P0)
| # | Task | Done when |
| --- | --- | --- |
| 0.1 | Write `docs/decisions/ADR-0010-admin-panel.md`: platform roles, separate table, audit log, what admins can never do (copy from 01 §4, 05 §3, 07) | ADR merged / approved by the team |
| 0.2 | Migration `<ts>_admin_panel` (06 §1): new tables, SUSPENDED status, ADMIN actor kind, trigger, RLS; both folders | Applied locally; `prisma generate` ok; test that UPDATE on `admin_audit_log` raises |
| 0.3 | `src/lib/admin/rbac.ts` + matrix in `docs/permissions.md` | Unit test: every role × action matches the table; unknown role/action denied |
| 0.4 | `src/lib/admin/guard.ts` (`getAdminContext`, `requireAdmin`, `AdminError`, `adminErrorResponse`), idle timeout | Tests: 401 / 404 / 403 / ok; disabled admin → 404 |
| 0.5 | `src/lib/admin/audit.ts`, `validate.ts`, `mask.ts`, `notices.ts` | Unit tests for each helper |
| 0.6 | `scripts/admin-seed.ts` + `"admin:seed"` npm script | Creates first SA; refuses a second time |
| 0.7 | `src/app/admin/layout.tsx` + `AdminShell` + empty Overview | Non-admin gets 404; admin sees shell with Admin-mode marker |

### Phase 1 — verification (P0)
| # | Task | Done when |
| --- | --- | --- |
| 1.1 | Dashboard query + page (F-03) | Counts match fixtures |
| 1.2 | KYB queue + claim (F-04) | Oldest-first list; claim conflict 409 |
| 1.3 | Document stream + per-document review (F-05) | Headers per 07 T7; DOC_VIEW audited |
| 1.4 | Approve / reject / request changes + notifications (F-04, W-02) | All tests in 07 §7 checklist |
| 1.5 | Shop directory + detail tabs with masking + reveal (F-06) | PII never unmasked without reveal |
| 1.6 | Suspend / reinstate (F-07) | Suspended shop can repay, can't request / bid / be disbursed (tests against existing libs) |
| 1.7 | Audit log page (F-02) | Filters work; before/after diff renders |
| 1.8 | **Launch switch**: `NEW_SHOP_STATUS = "PENDING_REVIEW"` in `src/lib/shop-create.ts` (remove the `shortcut:` comment), turn Supabase "Confirm email" back on, update the signup/profile copy to say "waiting for review" | Signup test expects PENDING_REVIEW; shop profile shows waiting state |

### Phase 2 — operations (P1)
| # | Task |
| --- | --- |
| 2.1 | Loans monitor + loan detail/timeline (F-08, F-09) |
| 2.2 | Refactor: `cancelRequest(id, actor)` shared by borrower route and admin; widen `event()` actor type to `ADMIN` |
| 2.3 | Stuck tools: settle now, cancel (F-10) |
| 2.4 | Defaults & recovery, reschedule oversight + remind (F-11, F-12) |
| 2.5 | Kendra centres/groups + change chief/chair/remove member (F-13) |
| 2.6 | Savings & fund oversight (F-14) |
| 2.7 | Ledger viewer + reconciliation (F-15) |
| 2.8 | Refactor cron body into `runCloseRounds(trigger)` + `job_runs`; System page + run-now (F-16) |
| 2.9 | Supplier registry viewer (F-17) |
| 2.10 | Global search (F-23) |

### Phase 3 — reporting (P2)
Notices + broadcast (F-18), exports + reports (F-19), security viewers (F-20), rule tables viewer (F-21), admin user
management UI (F-22).

### Phase 4 — later (P3, each needs an ADR first)
Two-person wallet adjustment (F-24), default write-off (F-25), supplier management (F-26), multi-community (F-27).

Suggested timeline against the 2026-12-26 deadline: Phase 0 + 1 first (they unblock turning auto-approval off);
Phase 2 as time allows; Phases 3–4 after the Congress unless the team decides otherwise.

## 3. Testing

| Layer | Tool | Where | What |
| --- | --- | --- | --- |
| Unit (libs, routes with mocked Prisma) | vitest | `tests/part4/admin/*.test.ts`, add to `tests/part4/vitest.unit.config.ts` | Matrix, guard, validators, masking, every action's happy path + 401/404/403/400/409 + audit row + rollback |
| DB integration | vitest + Docker (like `npm run test:auth`) | `tests/part4/` | Migration applies; audit trigger blocks UPDATE/DELETE; status CHECK accepts SUSPENDED |
| Python (only if you add a FastAPI ping/supplier endpoint) | pytest | `tests/` | Signed call ok; unsigned 401 |
| End-to-end | Playwright | `tests/e2e/admin.spec.ts` | Seed admin + a pending shop → sign in → review 3 docs → approve → shop sees approved status; shop user gets 404 on `/admin` |
| Accessibility | Playwright + manual keyboard pass | — | Tab order, focus trap in dialogs, labels |

Follow the mocking style already used in `tests/part4/loan-requests.test.ts` and `tests/part4/grameen.test.ts`
(`vi.mock("@/lib/prisma")` with per-model mocks).

Note: running pytest rewrites two tracked files, `api/data/mfs_lifecycle_demo.db` and
`api/data/mfs_lifecycle_results.json`. Restore them with `git checkout -- api/data/` before committing.

## 4. Done-check (from the root CLAUDE.md — required before saying any task is done)

```bash
npm run lint
npx tsc --noEmit
npx vitest run --config tests/part4/vitest.unit.config.ts
npm run test:api          # pytest
npm run test:e2e          # if the admin e2e spec exists
```

Then, in the PR description:
1. Show the output of the commands above.
2. List every file changed and why.
3. List anything skipped, stubbed, mocked or hard-coded.
4. List assumptions that need confirming.
A task with a failing or skipped test is not done.

## 5. Definition of done per screen

- [ ] Server-side `requireAdmin` with the right read action.
- [ ] Loading, empty, error, 403, 409 and stale states (04 §7).
- [ ] Money via `taka()`, tabular numerals, Test-ledger tag; demo items badged.
- [ ] PII masked; reveal audited.
- [ ] Keyboard and screen-reader pass (04 §8).
- [ ] Bilingual strings for anything a shop will read.
- [ ] Tests listed in 07 §7.
- [ ] Screenshot added to the PR.

## 6. Open questions for the team (decide before or during Phase 0)

| # | Question | Proposal |
| --- | --- | --- |
| Q1 | Must admins use MFA? | Yes in production (`ADMIN_REQUIRE_MFA=true`), off in dev |
| Q2 | Can an admin account also own a shop? | No — use a dedicated account; if it happens, block actions on own shop (07 §3) |
| Q3 | What happens to shops approved automatically before launch? | Keep them APPROVED; show their documents in a "Review backlog" filter so reviewers can verify them without blocking them |
| Q4 | Can a REJECTED shop re-apply by re-uploading? | Yes: re-upload moves it back to PENDING_REVIEW (one extra line in the document upload route) |
| Q5 | Should suspended shops see `SHOP_SUSPENDED` instead of `SHOP_VERIFICATION_PENDING`? | Yes, clearer for the shop; small change in two guards + UI strings |
| Q6 | Who are the first admins and their roles? | Team lead = SUPER_ADMIN; one REVIEWER; judges get AUDITOR accounts for the demo |
| Q7 | Is the admin panel shown to judges? | If yes, prepare a demo dataset and an AUDITOR login; never show real PII on screen |
| Q8 | Removing a group member: should the group drop to FORMING if it falls below 3 active members? | No (existing loans keep guarantors); block new loans until refilled — needs a check in `createLoanRequest` |
| Q9 | Should "Settle now" be available to SUPPORT or SA only? | SUPPORT too: `settleIfDue` is idempotent and only applies existing rules |
| Q10 | Where do KYB document bytes live long-term? | Today in Postgres (`shortcut:` in the schema). Moving to a private Supabase Storage bucket changes only the stream route |

## 7. Known constraints and gotchas

- **Contract pack is frozen.** Don't edit anything in `docs/superpowers/contracts/` (the rule-table viewer only reads it).
- **Grameen rules are PROPOSED** in `rate-table-v1.2.json` → `grameen` (and `default.fine_bps`), awaiting the
  integration coordinator's sign-off. Show the badge; don't treat them as final in reports.
- **Test ledger only.** All money is `SANDBOX_LEDGER`; label it everywhere.
- **Demo defaults** (`payload.demo: true` on DEFAULTED events, from the demo "miss payments" button) must be
  shown as demo, and excluded from report totals by default (toggle to include).
- **Community** is limited to `KARWAN_BAZAR` by a DB CHECK; build filters generically anyway.
- **Prisma 7** needs the driver adapter (`PrismaPg` + `pg` Pool) for any standalone script such as `admin-seed.ts`
  — copy the setup from `src/lib/prisma.ts`.
- `prisma migrate diff --from-schema-datamodel` no longer exists; use `--from-schema` / `--to-schema`.
- Wallet entries and bid events are append-only by design; never write an UPDATE against them.
- The existing `ADMIN` role in `users.role` is a **shop-team** role. Don't reuse it for the panel (05 §3).

## 8. After the panel ships

- Update the root `CLAUDE.md` "Current phase" with the admin panel status and ADR-0010.
- Add `architecture/13-admin.md` (short summary + link to this folder) and a row in `architecture/README.md`.
- Remove the "shops are auto-approved" note from team docs once `NEW_SHOP_STATUS` is flipped.
