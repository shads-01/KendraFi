# KendraFi Admin Panel P0 Design

- **Status:** Proposed — owner approval required before implementation planning or product code
- **Date:** 2026-12-15
- **Branch:** `feat/admin-panel` from `origin/main` (`2a40cfa`)
- **Scope chosen by the owner:** Option A — P0 only
- **Sources:** `admin/`, ADR-0002/0004/0005/0007/0008/0009, three read-only codebase audits, and direct spot-checks

## 1. Intent

Build the smallest safe admin surface that replaces automatic shop approval with real KYB review, gives operators a trustworthy view of shops, and records every privileged action and sensitive read. The panel is part of the existing Next.js modular monolith, not another application or deployment.

P0 succeeds when a dedicated platform admin can sign in, review the exact uploaded document bytes, approve or reject a shop without a race, suspend and reinstate it without allowing new commitments, and leave an append-only evidence trail. New shops enter `PENDING_REVIEW` only after that flow has passed real database and real-auth browser tests.

## 2. Goals, non-goals, and anti-goals

### Goals

- Separate platform roles from shop-team roles and fail closed on every server page and route.
- Support `SUPER_ADMIN`, `REVIEWER`, `SUPPORT`, and `AUDITOR`, with dedicated staff accounts.
- Provide overview, KYB queue/review, shop directory/detail, and audit pages only.
- Review trade licence, NID front, and NID back independently, bound to the viewed SHA-256.
- Support approve, reject, request changes, suspend, and reinstate with guarded transitions and bilingual notifications.
- Mask PII by default; audit document views, PII reveals, and denied admin access.
- Keep repayment and other explicitly whitelisted obligations available to suspended shops.
- Use read-only database aggregates only for accurately named stored metrics. Never derive rates, splits, arrears, or outstanding debt in TypeScript.

### Non-goals for P0

- P1/P2/P3 screens and APIs: loan timelines, stuck-request tools, defaults/recovery, reschedule actions, Kendra administration, savings administration, global ledger reconciliation, suppliers, broadcasts, exports, reports, security viewers, rule tables, admin-management UI, global search, manual jobs, and all two-person actions.
- Optional review claims, `job_runs`, and `ADMIN` as a `bid_events.actor_kind` value.
- Parsed sales-history content, invoice bytes, and request-document bytes. The P0 Evidence tab is metadata only.
- Historical KYB byte versioning or migration to Supabase Storage. The existing current-row replacement remains; admin audits retain document hashes, not files.
- Live outstanding/arrears figures or per-loan engine calls for dashboard aggregates.
- New dependencies, a separate deployment, a generic table/chart/PDF/component library, or changes to frozen contract-pack values.
- Fixes for unrelated existing wallet/default/cron defects listed in §16.

### Anti-goals

- A visually complete shell with dead navigation, fake health, fake auth, or unsupported actions.
- Treating mocked Prisma callbacks as proof of rollback, row locking, RLS, or concurrent behavior.
- Treating an admin web route as optional because a direct-SQL review CLI exists.
- Claiming P0 or the repository is done while required tests are red or silently skipped.
- Presenting test-ledger money, demo data, or simulated defaults as real funds or live evidence.

## 3. Approaches considered

### Chosen: P0-only vertical release

Land auth/data foundations, then KYB verification, then shop oversight, and flip auto-approval last. Each stage produces working, testable behavior and can be reviewed independently.

### Rejected for this plan: P0 plus selected P1 judge-demo operations

Loan/default/cron/supplier administration would pull in stale default settlement, an invalid wallet CHECK, audit-transaction exceptions, a daily cron cadence, and duplicate supplier authorities. Those are separate implementation plans with their own ADRs and tests.

### Rejected: separate admin app or broad shared UI framework

A second app duplicates Supabase auth, Prisma access, deployment, and design tokens. A generic UI framework adds code before the small P0 screen set proves a need.

## 4. Fixed constraints

- Next.js 15 App Router, TypeScript, Tailwind 3, Prisma 7, Supabase Auth/Postgres, existing FastAPI HMAC bridge.
- Every schema change has identical SQL in `prisma/migrations/<ts>_name/migration.sql` and `supabase/migrations/<ts>_name.sql`.
- The browser never receives service keys, document bytes except through the authorized stream, unmasked PII except through the authorized reveal, or direct table access.
- Middleware remains coarse signed-in gating. Every admin page and API repeats exact server-side admin authorization.
- Responses are `Cache-Control: no-store`; admin pages are `force-dynamic`; money crosses API boundaries as two-decimal strings; timestamps are ISO UTC and displayed in `Asia/Dhaka`.
- Every mutation validates input, checks same-origin `Origin`, uses the atomic existing rate-limit RPC, and records its audit row in the same transaction where the domain model permits it.
- All state-changing verbs, including `DELETE`, receive the same CSRF checks. P0 has no custom `DELETE` route.
- All shop-facing notifications use existing `titleEn/titleBn/bodyEn/bodyBn` fields. Bangla is reviewed by a native speaker before launch.
- Existing unrelated working-tree edits in the original checkout are never included. Implementation continues in the isolated worktree.

## 5. P0 routes and components

### Pages

- `/admin` — overview.
- `/admin/kyb` — pending-review queue and a separate legacy-backlog filter.
- `/admin/kyb/[shopId]` — review workspace; auditors receive metadata only.
- `/admin/shops` — cursor-paginated directory.
- `/admin/shops/[id]?tab=…` — profile, documents, team, wallet, loans, group, evidence, notifications, activity.
- `/admin/audit` — scoped audit list and before/after diff.
- `/admin/mfa` — enrollment/challenge for an otherwise valid admin at AAL1.

Only these pages and their required APIs are created. Future navigation, global search, and the admin bell are not rendered.

### APIs

- `GET /api/admin/dashboard`
- `GET /api/admin/shops`
- `GET /api/admin/shops/:id?tab=…`
- `POST /api/admin/shops/:id/reveal`
- `GET /api/admin/shops/:id/documents/:kind`
- `POST /api/admin/shops/:id/documents/:kind/review`
- `POST /api/admin/shops/:id/approve`
- `POST /api/admin/shops/:id/reject`
- `POST /api/admin/shops/:id/request-changes`
- `POST /api/admin/shops/:id/suspend`
- `POST /api/admin/shops/:id/reinstate`
- `GET /api/admin/audit`
- MFA routes under `/api/admin/mfa/` only as needed for enroll, challenge, verify, and status.

Review input is `{ decision: "VERIFIED" | "REJECTED", note: string, expectedSha256: string }`; a valid note/reason is required for both decisions. Shop-decision input carries an English reason and optional Bangla shop-facing text. Reveal input is `{ field: "nid" | "mfs" | "dob", reason: string }`.

All business mutations require a trimmed 5–500 character reason/note, a confirmation dialog, a guarded current-state update, notification side effects where applicable, and an audit row in the same transaction. Sensitive read audits have no artificial reason requirement except PII reveal. The `V` keyboard shortcut opens the verify dialog; it never verifies immediately.

## 6. Data design

One additive admin migration follows live baseline inspection. Prisma and Supabase copies are byte-identical.

### `platform_admins`

- `id` UUID primary key.
- `user_id` unique FK to public `users.id`; this is not a Supabase Auth UUID.
- `role`: `SUPER_ADMIN | REVIEWER | SUPPORT | AUDITOR` with a DB CHECK.
- `added_by` nullable self-FK to `platform_admins.id`.
- `disabled_at`, `created_at`, `updated_at`.
- No account-wide `last_seen_at`; idle state is per Auth session.

### `admin_session_activity`

- `session_id` UUID primary key from the validated Supabase JWT's `session_id` claim.
- `admin_id` FK to `platform_admins.id`.
- `last_seen_at`, `created_at`.
- A row is created on first valid use. Activity updates at most once per minute per session.
- Thirty minutes without activity produces `401 session_idle`; activity in one browser cannot keep another browser alive.

### `admin_audit_log`

- `id` UUID primary key.
- Nullable `admin_id` FK and nullable `user_id` FK; both are null only for system bootstrap. A non-admin denied-access row has `admin_id = null` and the acting public `user_id`.
- Nullable `admin_role`, `action`, `target_type`, `target_id`, changed-field-only `before`/`after`, `reason`, safe `meta`, `request_id`, `ip`, `user_agent`, `created_at`.
- `ADMIN_BOOTSTRAP` records first/subsequent CLI provisioning without inventing a human actor.
- Indexes cover time, admin/time, action/time, and target/time.
- A row trigger rejects `UPDATE` and `DELETE`; a statement trigger rejects `TRUNCATE`.
- RLS is enabled with no anon/authenticated access. Service-role policies are separate `SELECT` and `INSERT`, not a misleading `FOR ALL` policy. Direct server DB access still requires application authorization; RLS is defense in depth.

### Existing-model changes

- Add `SUSPENDED` to `shop_profiles_status_check` without dropping existing rows or rewriting history.
- Add nullable `kyb_documents.reuploaded_at` for the queue's honest “re-uploaded” flag. Do not infer prior rejection after the old note has been cleared.
- Add proper relations needed for actor names and session activity; no scalar-only manual joins.
- No `admin_review_claims` or `job_runs` in P0.

### Identity-table prerequisite

Repository migrations do not prove RLS/grant hardening for `organizations`, `users`, and `invites`. Before the admin migration is applied, inspect the target environment's `_prisma_migrations`, table grants, policies, and existing objects. Add a separate additive identity-hardening migration only where needed, in both migration trees, and test with actual database roles. Never replay initial Prisma migrations blindly over a Supabase-created baseline.

## 7. Admin provisioning and session security

### Dedicated staff identity

A platform admin uses a dedicated email/account, not a shop account. Each staff user has a public `users` row linked to `auth_user_id`, an operations-only `Organization` with no `ShopProfile`, and shop-team role `VIEWER` solely to satisfy the existing auth context. Platform authority comes only from `platform_admins`.

A self-contained `scripts/admin-provision.mjs` uses existing `pg` and `@supabase/supabase-js` packages with `node --env-file=.env.local`; no TS runner or `server-only` import is added. It supports provision and disable, and both paths write auditable system rows because no admin UI exists in P0.

Provisioning:

1. Accepts email and platform role.
2. Uses Supabase Admin to find or invite the Auth identity; never prints secrets or sets a known password.
3. Rejects an identity/email already attached to a shop user instead of converting it into staff.
4. Creates the operations organization, public user, and admin grant transactionally.
5. Writes `ADMIN_BOOTSTRAP` audit evidence.
6. Creates the first `SUPER_ADMIN` only when no active one exists. Later REVIEWER/SUPPORT/AUDITOR accounts require an active SUPER_ADMIN and are provisioned by the same script until the P2 UI exists. Additional SUPER_ADMIN creation is deferred to P2.

Disable/offboarding:

1. Accepts email, a 5–500 character reason, and sets `disabled_at` transactionally with an `ADMIN_DISABLE` audit row before global session revocation.
2. Revokes Supabase sessions for the target's `authUserId`, never soft-deletes the public user.
3. Refuses to disable the last active `SUPER_ADMIN` by default. An explicit documented emergency flag may override that refusal, records `meta.emergency = true`, and is intended only for break-glass use with the service-role operator's accountability.
4. Re-provisioning the same email creates a new active grant with a new audit row; the old disabled row and its sessions remain historical.

### Auth context and errors

`AdminContext` retains the complete existing `AuthContext` plus the `PlatformAdmin` row and session ID. It never flattens away `authUserId` or `organizationId`.

- Signed out/unresolvable user: `401 unauthenticated`.
- Idle session: `401 session_idle` and client sign-out.
- No active grant, disabled admin, or shop-only user: `404 not_found` on pages and APIs.
- Authenticated admin lacking an action: `403 forbidden`.
- Production AAL1 admin outside the MFA flow: page redirect to `/admin/mfa`; API `403 mfa_required`.
- Rate limited: `429` with retry-after and request ID.

`requireAdmin(action)` uses one existing `getAuthContext()` resolution. Session claims come from the cookie session after `getUser()` validation; JWT `sub` must equal the context's `authUserId`. Disabling an admin sets `disabled_at` and uses `authUserId` with the existing Supabase Admin global-signout pattern; it never soft-deletes the public user.

### MFA

`ADMIN_REQUIRE_MFA=false` is allowed only in development/test. Production defaults to true and requires Supabase `aal2` through `getAuthenticatorAssuranceLevel()`. Enrollment/challenge/verify uses Supabase MFA APIs and the existing cookie client; TOTP secrets are never stored in application tables or logs. MFA endpoints require an active admin, origin checks, and a 5/minute attempt limit. Other admin routes remain inaccessible until AAL2.

### Shared HTTP protections

- Reuse `KENDRA_ALLOWED_ORIGINS` for exact same-origin mutation checks.
- Require JSON content type for JSON mutations; React renders all text as text.
- Generate or safely validate `x-request-id`; return it in errors and store it in audit rows.
- Call existing `check_rate_limit_atomic` through the server Supabase client: 120 reads/min, 30 mutations/min, 5 reveals/min, and 5 MFA attempts/min per admin/session as appropriate.
- Log denied non-admin access at most once/user/minute. Logs never contain raw PII, document bytes, reason HTML, secrets, or exact NID/MFS search text.

## 8. Authorization model

`src/lib/admin/rbac.ts` is the only role/action matrix. Unknown roles/actions fail closed. `docs/permissions.md` mirrors it with a drift test. Resource rules and tab rules use the same matrix rather than scattered role comparisons.

| Surface/action | SUPER_ADMIN | REVIEWER | SUPPORT | AUDITOR |
| --- | :-: | :-: | :-: | :-: |
| Dashboard, shop profile/team, loan/group summaries | ✓ | ✓ | ✓ | ✓ |
| KYB queue and metadata workspace | ✓ | ✓ | — | ✓ |
| KYB document bytes, review, final decisions | ✓ | ✓ | — | — |
| PII reveal | ✓ | ✓ | ✓ | — |
| Wallet entries | ✓ | — | ✓ | ✓ |
| Shop notification history | ✓ | — | ✓ | — |
| All audit rows | ✓ | — | — | ✓ |
| Own audit rows only | ✓ | ✓ | ✓ | ✓ |
| Suspend | ✓ | — | ✓ | — |
| Reinstate | ✓ | — | — | — |
| Health read | ✓ | ✓ | ✓ | ✓ |

Additional rules:

- Documents tab metadata follows `shop:read`; byte streaming requires `kyb:read_document`.
- Wallet tab requires `ledger:read`; notification tab requires `notice:read`; evidence is metadata-only under `shop:read`.
- Activity returns every row only for `audit:read`; otherwise it filters to the caller's own `admin_id` using `audit:read_own`.
- A shared/future staff-shop account is forbidden in P0. Every target action also rejects `own_shop` defensively if the admin's organization owns the target shop.
- Invalid UUIDs and missing resources return 404. Page navigation hides inaccessible tabs, but the server independently enforces the same rule.

## 9. KYB state and concurrency design

### Shop status policy on a valid re-upload

| Starting status | Result |
| --- | --- |
| `PENDING_REVIEW` | Remains `PENDING_REVIEW`. |
| `REJECTED` | Moves to `PENDING_REVIEW` for another review. |
| `APPROVED` | Moves to `PENDING_REVIEW`; new commitments stop while existing obligations continue. |
| `SUSPENDED` | Remains `SUSPENDED`; re-upload never reinstates. |

The uploaded document becomes `PENDING_REVIEW`, with new bytes/hash, cleared review fields, and `reuploaded_at = now`. The profile copy is updated: replacing a verified document pauses new activity until review; it does not cancel an existing disbursed loan or repayment.

Reinstatement is `SUSPENDED → APPROVED` by SUPER_ADMIN only and requires all three current documents to be `VERIFIED`. Ordinary reviewer approval cannot reinstate a suspended shop.

### Legacy backlog

Existing APPROVED shops remain APPROVED at migration; there is no destructive backfill. The backlog contains approved shops with missing/unverified documents or no completed review. Seeded shops with no documents appear as missing-evidence rows, not as approvable shops.

- Reviewers may inspect current documents and request uploads.
- Any new upload applies the normal `APPROVED → PENDING_REVIEW` rule.
- “Confirm review” for an already-approved backlog shop requires all three current verified documents and updates review metadata without pretending a new status transition occurred.
- A reviewer may reject a backlog shop from APPROVED only while it still matches the backlog predicate; this blocks new commitments with a reason and bilingual notice. Existing obligations continue.
- Double decisions and stale backlog checks return `409 already_decided` or `409 shop_changed`.

### Shared locking protocol

Every upload, document review, final shop decision, suspension, and reinstatement locks the shop profile first. Document rows needed by the operation are then locked in fixed `DOCUMENT_KINDS` order.

1. Upload locks the profile, upserts the current document, sets `reuploaded_at`, and applies the status policy in one transaction.
2. Streaming does not lock; it records `DOC_VIEW` before bytes are returned. Safe metadata records document ID, kind, MIME type, size, and SHA-256 — never bytes or PII.
3. Document review locks the profile/document, requires a matching `DOC_VIEW` by the same admin for the same document ID and SHA-256, requires `PENDING_REVIEW` and the exact `expectedSha256`, then updates status/note/time and writes `DOC_REVIEW`. Missing proof or a hash mismatch returns `409 document_changed`; possession of metadata alone is not enough to verify unseen bytes.
4. Final approval locks the profile and all three documents, rechecks kind, current hash, `VERIFIED`, and that the approving admin has a matching current-hash `DOC_VIEW` for every required kind, then performs the guarded shop update, notification, and audit. Approval records the three accepted hashes in safe audit metadata. Different reviewers may not pool views; the final approver must have viewed all three.
5. Request changes requires at least one currently rejected document and lists only current rejected kinds in the notification.

Because profile and document rows are locked together, a document cannot be replaced between proof lookup and decision. If a re-upload raced before either lock, the operation observes the new hash and fails rather than approving stale bytes.

This protocol prevents both “verified unseen bytes” and “approved while a document became pending.” Real concurrent PostgreSQL tests are mandatory.

## 10. Suspension semantics

Suspension blocks new commitments, not fulfillment of existing obligations.

### Blocked while not APPROVED

- New loan requests, manual bids, auto-bid rule changes, and automatic bid execution.
- Guarantee acceptance and new signatures, including already-locked terms; an existing consent window may expire instead.
- Group creation, new invitations, invitation acceptance, and administrative group actions.
- Starting a flexible-loan reschedule or casting a reschedule vote. An already-open vote may expire and default under existing rules; suspension does not rewrite its history.
- Creating a new group-fund arrears cover/advance when the borrower or acting chair is not APPROVED. Repaying an existing advance remains allowed.
- Disbursement of an AGREED but not yet disbursed loan.

### Allowed while SUSPENDED

- Ordinary borrower repayment and repayment of an existing fund advance.
- Borrower cancellation of an existing pre-disbursement request and read-only views.
- Savings withdrawal under existing rules.
- Existing group membership and existing disbursed-loan history remain intact.

### Transaction corrections

- `saveBid()` locks/re-reads the request and shop, requiring BIDDING on the expected round and an APPROVED guarantor before superseding or inserting a bid.
- `signTerms()` locks/re-reads request and shop before inserting consent, preserving existing party/terms checks.
- Reschedule request/vote and `coverArrears()` lock/re-read the participant profiles they depend on and require APPROVED before creating the request, vote, or new advance.
- Auto-bid execution filters on current APPROVED profiles and revalidates in its transaction.
- Disbursement retains its external engine/gate fast path, then locks party profiles in deterministic ID order and rechecks every party is APPROVED inside the disbursement transaction before any wallet or status mutation.
- Repayment and existing-advance repayment remain free of an approved-status requirement.

AccountMenu, ProfileClient, and CommandCenterScreen receive distinct `SUSPENDED`, `REJECTED`, and `PENDING_REVIEW` copy; none falls back to “No shop profile” or generic verification pending incorrectly.

## 11. Read models and dashboard

Admin reads use explicit Prisma selects in `src/lib/admin/queries/`. They do not call `walletView()` (which creates a wallet, returns a full card, and converts to numbers), mutate data, or expose raw document/transfer payloads.

- Directory cursor is `(created_at DESC, id DESC)`, 50 rows, opaque validated cursor; no OFFSET.
- Wallet shows stored balance, last-four card, and stored entries with decimal strings; no `ensureWallet()`.
- Loans/group/savings tabs show stored summaries only, not P1 timelines, arrears, flags, or engine-derived amounts.
- Evidence shows filenames, kinds, hashes, sizes, and timestamps only. No content endpoints are created in P0.
- Notifications are visible only to SA/SUPPORT.
- PII is masked in SQL shaping/serialization, not merely hidden with CSS. Reveal returns one field after its audit insert and re-masks in the client after 60 seconds.

The overview uses parallel counts and exact decimal SQL aggregates:

- Shop/document/loan status counts, pending age, overdue/grace counts, pending reschedule count.
- “Original principal of currently DISBURSED loans” from stored disbursement principal — explicitly not outstanding debt.
- Stored group-fund balances and counts of open advances; no amount-minus-repaid formula.
- Needs-attention items limited to waiting shops, expiring votes, and loans in grace; no incorrect ten-minute stuck detector.
- Recent actions scoped by audit permission.
- Database `SELECT 1` latency and a signed existing `/api/kendra/suppliers` GET using `AbortSignal.timeout(5000)`. HTTP 401 maps to `hmac_mismatch`; timeout/network failure maps to `unreachable`; other upstream failures remain unhealthy. Cron is labelled “not instrumented in P0,” never fake-green.

ADR-0010 explicitly allows read-only SQL sums/counts of stored reporting values. Engine-derived outstanding, arrears, rates, splits, fines, and ceilings remain forbidden in TypeScript.

## 12. Audit and privacy behavior

- Business mutations write changed fields, reason, actor, request metadata, and notifications in the same transaction. Audit failure rolls back the mutation.
- `DOC_VIEW` and `PII_REVEAL` insert before content is returned; failure means no content.
- Audit diffs never include document bytes, full PII, full card numbers, environment values, or access tokens.
- Action codes for P0: `ADMIN_BOOTSTRAP`, `ADMIN_DISABLE`, `ADMIN_ACCESS_DENIED`, `DOC_VIEW`, `DOC_REVIEW`, `PII_REVEAL`, `KYB_CHANGES_REQUESTED`, `SHOP_APPROVE`, `SHOP_REJECT`, `SHOP_SUSPEND`, `SHOP_REINSTATE`.
- The existing `scripts/review-shop.mjs` direct-document/decision workflow and its runbook references are retired at launch. It is not left as an unaudited bypass.
- No `merchant_private_cashflows`, parsed sales transfers, unmasked exports, or raw env values are exposed.

## 13. UI and accessibility

- `AdminShell` uses a nested `data-theme="paper"` and `lang="en"` region with current tokens, not the obsolete hardcoded palette. Bangla spans use `lang="bn"` and existing Hind Siliguri styles.
- Reuse existing icons, cards, table styles, focus tokens, and notification presentation. Extract only the notification item needed for preview/reuse; do not reuse the entire account popover.
- Shared components are limited to `AdminShell`, `AdminStatusChip`, `MoneyCell`, `MaskedField`, `ConfirmActionDialog`, `DocumentViewer`, `FilterBar`, `KpiTile`, and `HealthCard`. Tables remain semantic page tables until repetition justifies abstraction.
- `takaDecimal()` is added beside the existing `taka()` without changing current callers. It accepts exact decimal strings, preserves two decimals, supports English/Bangla digits and Bangladesh grouping, and labels test-ledger amounts. Dates use one Asia/Dhaka helper.
- Status foreground/tint pairs are adjusted and measured to WCAG 2.1 AA for 12–14px text; status always has text, not color alone.
- Native `<dialog>` supplies modal semantics, focus containment, Escape, and trigger-focus return. Shortcuts ignore editable controls, modifiers, and open dialogs. `/` is not installed because global search is P1.
- PDF uses a titled same-origin iframe with an explicit `X-Frame-Options: SAMEORIGIN` and CSP `frame-ancestors 'self'` on the admin document response, plus a download/open fallback. Actual Chromium rendering is tested. Images support CSS zoom/rotation and accessible alternatives.
- Below 768px, read-only content reflows/scrolls accessibly and mutation controls are replaced by the larger-screen notice. Include skip link, landmarks, real links, sortable-button semantics where used, and visible focus for all form controls.
- Loading, empty, error, stale, 401/403/404/409/429, engine-down, and success states are explicit. Audit access is available persistently, not only in a four-second toast.

## 14. Implementation sequence

1. **ADR and prerequisites:** ADR-0010, live baseline/RLS inspection, migration-runner decision, clean Prisma generation, baseline evidence.
2. **Data/auth foundation:** admin models/triggers/RLS, RBAC/tab matrix, guard/session/MFA, provisioning, HTTP protections, audit/validation/masking/notices.
3. **Safe KYB domain:** re-upload state policy, locking/hash protocol, current/legacy decisions, bilingual notifications, real race tests.
4. **Verification UI:** shell, queue/workspace, document stream/review, decisions, audit page.
5. **Shop oversight:** directory/detail tabs, masking/reveal, valid dashboard, suspension/reinstatement and all domain guards.
6. **Launch:** real-auth E2E/accessibility/PDF checks, shop status copy/tests, retire CLI, enable email confirmation, flip `NEW_SHOP_STATUS`, update `docs/RUNNING_LOCALLY.md`, `docs/permissions.md`, `architecture/13-admin.md`, and root current-phase documentation.

No stage flips the launch switch before its own tests and all earlier stages pass.

## 15. Verification and done criteria

### Unit/route tests

Add mocked admin tests under `tests/part4/admin/` to the explicit include list in `tests/part4/vitest.unit.config.ts`. Cover full role×action/tab matrices, unknown permissions, validation, masking, exact money/date formatting, 401/404/403/409/429 mappings, origin checks, first-seen/idle sessions, MFA guard, and notification copy.

### Real PostgreSQL tests

Place migration/race tests under `tests/part4/admin-db/`; the Docker-backed `tests/part4/vitest.config.ts` already discovers them. Apply both migration copies independently to clean databases and prove:

- Audit UPDATE/DELETE/TRUNCATE rejection and rollback after audit failure.
- RLS/grants with real test roles.
- Stale hash, concurrent re-upload/review, re-upload/approval, double decision, and legacy-backlog races.
- Review/approval rejected without a matching current-hash `DOC_VIEW`, and accepted after one.
- Suspended repayment allowed; request/bid/auto-bid/consent/group acceptance/disbursement blocked, including the transactional disbursement race.
- Suspended/non-approved reschedule request or vote and fund-cover creation blocked; repayment of an existing advance remains allowed.
- Provision/disable success, duplicate refusal, last-SUPER_ADMIN refusal, emergency override audit, and bootstrap audit evidence.

### Real browser E2E

Use a dedicated admin Playwright configuration against a disposable Supabase/GoTrue or staging project and migrated test database. Seed confirmed staff/shop identities and actual documents. Do not use `fakeSignIn()`, placeholder service keys, or the existing browser-only mocks.

Cover reviewer MFA sign-in, three document views/reviews, approval, bilingual shop inbox/status, non-admin 404, suspension/new-commitment rejection, repayment allowed, PII never present before reveal, real PDF rendering, keyboard/focus behavior, and 1280/1024/768/375px layouts. `test:e2e:admin` fails loudly when its required environment is absent; it is not silently skipped.

### Commands and evidence

Run lint, typecheck, existing unit tests, Docker-backed auth/admin tests, UI/AA/API tests, build, existing E2E, real admin E2E, and `forge test` from `contracts/`. Show outputs and list changed files, mocks, assumptions, and omissions in the PR.

Baseline in the clean worktree after Prisma generation: lint PASS, typecheck PASS, 17 files/304 unit tests PASS. A targeted pre-existing suite also has four unrelated red release gates: zero usability sessions, missing public testnet receipt, and two unrecorded lead PRs. They remain visible baseline blockers, not skipped or mislabeled admin failures. An admin branch can be prepared with this evidence, but neither P0 nor repository release is declared fully done while any required test is failing or skipped.

## 16. Explicitly deferred existing defects

These are recorded so they are not accidentally “fixed” as untested side effects of P0:

- Wallet DB CHECK rejects current default/savings entry kinds — prerequisite for the P1 ledger/default plan.
- `defaultLoan()` computes paid state before its row lock — P1 correctness blocker requiring a concurrent repayment/default test.
- `settleIfDue()` cannot provide one outer admin transaction/audit row — P1 needs an explicit attempt/outcome or per-transition audit design.
- Daily cron makes ten-minute stuck detection invalid; held reschedules also need separate treatment.
- Supplier payouts use the static Python whitelist, not `kyb_supplier_registry`; P1 must display the actual authority and P3 must unify it before mutation.
- Ledger deletion/ordering gaps and same-timestamp insertion order need a separate durable-sequence/reconciliation design.

## 17. File responsibility map

### New

- `src/lib/admin/{rbac,guard,http,audit,validate,mask,notices}.ts`
- `src/lib/admin/actions/{kyb,shops}.ts`
- `src/lib/admin/queries/{dashboard,shops,audit}.ts`
- `src/components/admin/` only for components listed in §13
- `src/app/admin/` and `src/app/api/admin/` only for routes listed in §5
- `scripts/admin-provision.mjs`
- `tests/part4/admin/`, `tests/part4/admin-db/`, dedicated admin Playwright config/spec
- `docs/decisions/ADR-0010-admin-panel.md`, `architecture/13-admin.md`

### Modified integration points

- `prisma/schema.prisma` and both migration trees
- `src/app/api/profile/documents/route.ts`, `src/lib/shop-create.ts`, `src/lib/shop-onboarding.ts` only if shared copy/validation requires it
- `src/lib/{loan-requests,loan-settlement,kendra-groups}.ts` and existing bid/auto-bid/guarantee/group callers for status/locking rules
- `src/components/{AccountMenu,ProfileClient,CommandCenterScreen}.tsx` for status copy
- `src/lib/format.ts`, `src/lib/notifications.ts` (the existing `notify()` helper moved unchanged from `kendra-groups.ts` with imports updated)
- `docs/permissions.md`, `.env.example`, `package.json`, `tests/part4/vitest.unit.config.ts`, `docs/RUNNING_LOCALLY.md`, `architecture/README.md`, `CLAUDE.md` current phase after launch
- Existing tests/fixtures whose auto-approved expectations or shop-status guards change

## 18. Builder discretion

The builder may choose ordinary implementation details that do not alter behavior: exact Prisma query syntax, cursor encoding, native HTML structure, small helper names within the listed files, and how to share test fixtures. The builder may not weaken locking, permissions, MFA/idle behavior, decimal handling, evidence labels, or the real-infrastructure test requirements. Any scope expansion or policy change returns to the owner and ADR-0010.

## 19. Approval requested

Approval of this document confirms the chosen P0 scope and, specifically: dedicated staff accounts; per-session idle plus production MFA; an audited disable/offboarding command with last-SUPER_ADMIN protection; metadata-only Evidence; no review claims; the re-upload and legacy-backlog policies; document review/approval only after matching current-hash views; suspension of already-locked signatures, reschedule creation/votes, and new fund-cover advances; current-only KYB byte retention with hash audits; accurately named stored dashboard metrics; and the real Supabase/PostgreSQL verification gates.
