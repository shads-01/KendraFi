# Admin Panel P0 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the approved P0 KendraFi admin panel: dedicated platform-admin auth, hash-safe KYB review, shop oversight/suspension, scoped audit evidence, and the final launch switch from automatic shop approval.

**Architecture:** Extend the existing Next.js 15 modular monolith with server-rendered `/admin` pages, thin `/api/admin/*` routes, and a separate `src/lib/admin` authorization/read/action layer. Reuse Supabase Auth, Prisma 7, existing Tailwind tokens, notifications, and the HMAC FastAPI bridge. Every mutation is guarded, rate-limited, confirmed, and audited.

**Tech Stack:** Next.js 15 App Router, TypeScript, Tailwind 3, Prisma 7 + Supabase Postgres, Supabase Auth/MFA, Vitest + Docker PostgreSQL, Playwright against real Supabase, no new runtime dependencies.

**Spec:** `docs/superpowers/specs/2026-12-15-admin-panel-p0-design.md`

## Global Constraints

- Work only in `feat/admin-panel`; base is `origin/main` commit `2a40cfa`.
- The approved design is authoritative where it changes `admin/`. Do not implement P1/P2/P3 features.
- Every schema change has byte-identical SQL in both `prisma/migrations/<ts>_name/migration.sql` and `supabase/migrations/<ts>_name.sql`.
- No new runtime dependencies. Existing `pg`, `@supabase/supabase-js`, Prisma, Tailwind, Vitest, and Playwright are sufficient.
- Do not edit the frozen contract pack or compute financial decisions in TypeScript. Read-only stored sums/counts are allowed and must be accurately named.
- Platform roles are separate from shop-team roles. Unknown roles/actions fail closed.
- Every admin page and API repeats server-side authorization; middleware is unchanged except test coverage.
- Mutations require same-origin JSON, a 5–500 character reason/note, guarded current-state update, notification where applicable, and audit in the same domain transaction. PII/document reads audit before content is returned.
- Browser responses are `Cache-Control: no-store`; admin pages are dynamic. Money crosses API boundaries as exact two-decimal strings.
- Never use the browser-only `fakeSignIn()` for admin E2E. Real Supabase/GoTrue plus a migrated test database is required.
- Do not silently fix deferred defects listed in design §16. Record them if encountered.
- Preserve all unrelated user work; do not commit generated lockfile churn.

## Review Focus

1. **Unseen/stale document bytes** — a review or approval must fail unless the approving admin has a matching current-hash view and the row still has that hash. Test: `review_without_matching_current_hash_view_is_rejected`, `approval_rejects_document_replaced_after_review`.
2. **Suspension leakage** — repayment is allowed, but request/bid/auto-bid/consent/group acceptance/reschedule/fund-cover/disbursement are not. Test each action separately against real PostgreSQL.
3. **Permission/tab leakage** — wallet, notification, document bytes, and audit activity obey the tab matrix, not merely page access. Test masked/forbidden responses for every role.
4. **Audit bypass** — UPDATE, DELETE, and TRUNCATE on `admin_audit_log` must fail; audit failure must roll back the mutation. Real DB tests only.
5. **Money/PII precision** — exact decimal strings and server-side masking; no Prisma Decimal converted to `number` in admin APIs. Test partial repayment values, Bangla/English formatting, and raw PII absence in HTML/JSON.
6. **Real authentication** — non-admin pages/APIs return 404, signed-out returns 401, wrong role returns 403, production AAL1 is redirected to MFA. Real-auth Playwright must cover this; mocks only prove unit logic.

---

### Task 1: Admin decision record and authorization matrix

**Files:**
- Create: `docs/decisions/ADR-0010-admin-panel.md`
- Create: `src/lib/admin/rbac.ts`
- Modify: `docs/permissions.md`
- Modify: `.env.example`
- Modify: `tests/part4/vitest.unit.config.ts`
- Test: `tests/part4/admin/admin-rbac.test.ts`

**Interfaces:**
- Consumes: none.
- Produces:
  - `ADMIN_ROLES = ["SUPER_ADMIN", "REVIEWER", "SUPPORT", "AUDITOR"] as const`
  - `type AdminRole = (typeof ADMIN_ROLES)[number]`
  - `ADMIN_ACTIONS` containing exactly: `dashboard:read`, `shop:read`, `pii:reveal`, `kyb:read`, `kyb:read_document`, `kyb:review`, `kyb:decide`, `shop:suspend`, `shop:reinstate`, `loan:read`, `kendra:read`, `ledger:read`, `notice:read`, `audit:read`, `audit:read_own`, `system:read`, `mfa:manage`.
  - `ADMIN_PERMISSIONS_MATRIX: Record<AdminAction, readonly AdminRole[]>`
  - `ADMIN_TAB_PERMISSIONS: Record<"profile" | "documents" | "team" | "wallet" | "loans" | "group" | "evidence" | "notifications" | "activity", AdminAction>`
  - `canAdmin(role: string, action: AdminAction): boolean`

- [ ] **Step 1: Write the failing authorization tests**

Create `tests/part4/admin/admin-rbac.test.ts` asserting:

- Every role/action pair in the design §8 table; `AUDITOR` cannot reveal PII or review documents; `REVIEWER` cannot read wallets/notifications; `SUPPORT` can suspend but not reinstate; only `SUPER_ADMIN` reinstates.
- Every tab maps to the expected action; document metadata is readable by queue readers, bytes only by document reviewers; activity is `audit:read` for SA/AUDITOR and `audit:read_own` otherwise.
- Unknown role/action return false.

- [ ] **Step 2: Add admin unit tests to the unit config**

Add `"tests/part4/admin/**/*.test.ts"` to `include` in `tests/part4/vitest.unit.config.ts`.

- [ ] **Step 3: Run the test to verify it fails**

Run: `npx vitest run --config tests/part4/vitest.unit.config.ts tests/part4/admin/admin-rbac.test.ts`  
Expected: FAIL because `src/lib/admin/rbac.ts` does not exist.

- [ ] **Step 4: Implement the matrix**

Create `src/lib/admin/rbac.ts` with the exact constants and `canAdmin` above. Do not add resource-aware special cases in P0.

- [ ] **Step 5: Mirror the matrix in docs and env**

Update `docs/permissions.md` with the platform-admin section and tab map. Add `ADMIN_REQUIRE_MFA` with the approved dev/production defaults to `.env.example`.

- [ ] **Step 6: Write ADR-0010**

Create `docs/decisions/ADR-0010-admin-panel.md` from the approved design: P0 scope, platform-role separation, immutable audit, document-view proof, re-upload/backlog policy, suspension policy, staff identity/MFA/idle decisions, metadata-only Evidence, stored-metric reporting boundary, and deferred defects.

- [ ] **Step 7: Run tests and commit**

Run: `npx vitest run --config tests/part4/vitest.unit.config.ts tests/part4/admin/admin-rbac.test.ts`  
Expected: PASS.

```bash
git add docs/decisions/ADR-0010-admin-panel.md src/lib/admin/rbac.ts docs/permissions.md .env.example tests/part4/vitest.unit.config.ts tests/part4/admin/admin-rbac.test.ts
git commit -m "feat(admin): add P0 admin decision and platform RBAC"
```

---

### Task 2: P0 database models and hardening migrations

**Files:**
- Modify: `prisma/schema.prisma`
- Create: `prisma/migrations/<ts>_admin_identity_hardening/migration.sql`
- Create: `supabase/migrations/<ts>_admin_identity_hardening.sql`
- Create: `prisma/migrations/<ts>_admin_panel_p0/migration.sql`
- Create: `supabase/migrations/<ts>_admin_panel_p0.sql`
- Test: `tests/part4/admin-db/admin-migrations.test.ts`

**Interfaces:**
- Consumes: `ADMIN_ROLES` from Task 1.
- Produces Prisma models and columns used by later tasks:
  - `PlatformAdmin`: `id`, unique `userId`, `role`, nullable `addedById`, `disabledAt`, timestamps; relations to `User`, self-relation, and sessions.
  - `AdminSessionActivity`: `sessionId` UUID PK, `adminId`, `lastSeenAt`, `createdAt`.
  - `AdminAuditLog`: nullable `adminId`/`userId`, `adminRole`, `action`, `targetType`, `targetId`, `before`, `after`, `reason`, `meta`, `requestId`, `ip`, `userAgent`, `createdAt`; relations to admin/actor.
  - `KybDocument.reuploadedAt`.
  - `User.platformAdmin` back-relation and audit relation.

- [ ] **Step 1: Write the failing migration tests**

Create `tests/part4/admin-db/admin-migrations.test.ts` using the Docker-backed suite. Assert on clean databases:

- Both migration trees apply independently and are byte-identical for each new migration.
- `platform_admins.role_check` accepts the four roles and rejects `ADMIN`, `OWNER`, and unknown values.
- `shop_profiles_status_check` accepts `SUSPENDED`.
- `kyb_documents.reuploaded_at` exists and is nullable.
- Audit `UPDATE`, `DELETE`, and `TRUNCATE` all raise `admin_audit_log is append-only`.
- `admin_session_activity` updates are allowed and maintain one row per session ID.
- New admin tables have RLS enabled with no anon/authenticated policies and service-role select/insert for the audit table.
- A non-owner/non-service test role cannot read or write admin tables.

- [ ] **Step 2: Run the test to verify it fails**

Run: `npm run test:auth -- tests/part4/admin-db/admin-migrations.test.ts`  
Expected: FAIL because the migrations/models do not exist.

- [ ] **Step 3: Add Prisma models**

Update `prisma/schema.prisma` with the exact models/columns above and `reuploadedAt`. Keep names snake_cased in SQL through `@map`.

- [ ] **Step 4: Add identity-hardening migration**

Inspect the target migration baseline before writing. If repository/live inspection confirms missing protections, add only additive SQL to enable RLS and revoke direct anon/authenticated access for `organizations`, `users`, and `invites`. Do not force RLS in a way that breaks the existing privileged Prisma connection; verify with the actual test database roles. Mirror the file exactly.

- [ ] **Step 5: Add admin-panel migration**

Create `<ts>_admin_panel_p0` in both trees with:

- `platform_admins`, `admin_session_activity`, `admin_audit_log`.
- Role/status CHECKs and indexes.
- `ALTER TABLE shop_profiles` status CHECK including `SUSPENDED`.
- `ALTER TABLE kyb_documents ADD COLUMN reuploaded_at timestamptz`.
- Audit row triggers for UPDATE/DELETE and a statement trigger for TRUNCATE.
- RLS plus least-privilege service-role policies; no public/anon/authenticated policies.
- No `admin_review_claims` or `job_runs` table.

- [ ] **Step 6: Generate and run tests**

Run: `npx prisma generate`  
Run: `npm run test:auth -- tests/part4/admin-db/admin-migrations.test.ts`  
Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add prisma/schema.prisma prisma/migrations supabase/migrations tests/part4/admin-db/admin-migrations.test.ts
git commit -m "feat(db): add P0 admin identity, audit, and shop suspension schema"
```

---

### Task 3: Admin session guard, MFA gate, and route errors

**Files:**
- Create: `src/lib/admin/guard.ts`
- Create: `src/app/api/admin/mfa/route.ts`
- Modify: `src/lib/auth-context.ts` only if a narrowly typed export is required; do not change shop behavior
- Test: `tests/part4/admin/admin-guard.test.ts`
- Test: `tests/part4/admin/admin-mfa.test.ts`

**Interfaces:**
- Consumes: `getAuthContext`, `createAuthServerClient`, `supabaseServer`, `isSupabaseAdminConfigured`, `canAdmin`, Prisma models from Task 2.
- Produces:
  - `type AdminContext = { auth: AuthContext; adminId: string; role: AdminRole; sessionId: string }`
  - `class AdminError extends Error` with `status: 401 | 403 | 404 | 429`, `code`, optional `retryAfterSeconds`.
  - `getAdminContext(): Promise<AdminContext | null>`
  - `requireAdmin(action: AdminAction, options?: { allowAal1?: boolean }): Promise<AdminContext>`
  - `requireAdminPage(action: AdminAction): Promise<AdminContext>` (redirects 401 to `/login?next=…`, 404 to `notFound()`, AAL1 to `/admin/mfa`)
  - `adminErrorResponse(error: unknown, requestId?: string): NextResponse`
  - `disableAdminSessions(authUserId: string): Promise<void>`

- [ ] **Step 1: Write failing guard tests**

Create `tests/part4/admin/admin-guard.test.ts` with mocked Supabase/Prisma where appropriate. Assert:

- Signed out/unresolvable user → `401 unauthenticated`.
- No active grant, disabled grant, or shop-only account → `404 not_found`.
- Wrong role/action → `403 forbidden`.
- Valid admin returns full context including `authUserId`, `organizationId`, platform role, and admin ID.
- Missing/invalid JWT `session_id` or mismatched JWT `sub` → 401.
- New session creates activity; activity under 30 minutes is accepted; activity older than 30 minutes returns `401 session_idle`; the other session is unaffected.
- Repeated touches within one minute do not write every request.
- Disabling a grant immediately denies access and calls Supabase Admin global sign-out with `authUserId`, not the public user ID.

- [ ] **Step 2: Write failing MFA tests**

Create `tests/part4/admin/admin-mfa.test.ts` asserting:

- `ADMIN_REQUIRE_MFA=false` accepts AAL1 outside production.
- Production/AAL2-required mode redirects or returns `403 mfa_required` for non-MFA admin surfaces.
- `/api/admin/mfa` allows an active AAL1 admin to enroll/challenge/verify through the server Supabase client, limits attempts to 5/minute, never logs or returns the TOTP secret, and permits other admin actions only after AAL2.
- Unauthenticated/non-admin access to MFA routes returns 401/404.

- [ ] **Step 3: Run tests to verify they fail**

Run: `npx vitest run --config tests/part4/vitest.unit.config.ts tests/part4/admin/admin-guard.test.ts tests/part4/admin/admin-mfa.test.ts`  
Expected: FAIL.

- [ ] **Step 4: Implement guard**

Create `src/lib/admin/guard.ts`. Resolve `getAuthContext()` once; derive the cookie session after `getUser()` validation; verify `sub`, extract UUID `session_id`, load the active grant, enforce AAL/MFA, and upsert/read `admin_session_activity`. Map errors exactly through `adminErrorResponse`.

Implement `/api/admin/mfa/route.ts` with actions `enroll`, `challenge`, and `verify`; JSON body, origin check, 5/minute rate limit, and no secret persistence/logging.

- [ ] **Step 5: Run tests**

Run both test files.  
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add src/lib/admin/guard.ts src/app/api/admin/mfa/route.ts src/lib/auth-context.ts tests/part4/admin/admin-guard.test.ts tests/part4/admin/admin-mfa.test.ts
git commit -m "feat(admin): add platform session guard and MFA gate"
```

---

### Task 4: Shared admin HTTP, audit, validation, masking, formatting, and notices

**Files:**
- Create: `src/lib/admin/http.ts`
- Create: `src/lib/admin/audit.ts`
- Create: `src/lib/admin/validate.ts`
- Create: `src/lib/admin/mask.ts`
- Create: `src/lib/admin/notices.ts`
- Create: `src/lib/notifications.ts`
- Modify: `src/lib/kendra-groups.ts` (import `notify` from the new module)
- Modify: `src/lib/format.ts`
- Test: `tests/part4/admin/admin-http.test.ts`
- Test: `tests/part4/admin/admin-audit.test.ts`
- Test: `tests/part4/admin/admin-format.test.ts`
- Test: `tests/part4/admin/admin-notices.test.ts`

**Interfaces:**
- Consumes: `requireAdmin`, `AdminError`, `endUserIp`, `supabaseServer.rpc("check_rate_limit_atomic", …)`, Prisma models.
- Produces:
  - `type RequestMeta = { requestId: string; ip: string | null; userAgent: string | null }`
  - `type AuditEntry = { action: string; targetType?: string; targetId?: string; before?: Record<string, unknown>; after?: Record<string, unknown>; reason?: string; meta?: Record<string, unknown> }`
  - `withAdminRoute<T>(req: Request, action: AdminAction, handler: (ctx: AdminContext, requestId: string) => Promise<T | NextResponse>): Promise<NextResponse>`
  - `writeAudit(tx: Prisma.TransactionClient, actor: AdminContext | { kind: "SYSTEM" }, entry: AuditEntry): Promise<void>`
  - `hasDocumentView(tx: Prisma.TransactionClient, adminId: string, documentId: string, sha256: string): Promise<boolean>`
  - `parseUuid`, `parseReason`, `parseDocumentKind`, `parseDecision`, `parseOptionalBangla`, `parseCursor`, `maskNid`, `maskMfs`, `maskDob`, `maskCard`
  - `takaDecimal(value: string, lang: "en" | "bn", decimals?: number): string`
  - `formatDhakaDateTime(value: Date | string, lang: "en" | "bn"): string`
  - `NOTICES.SHOP_APPROVED(reasonEn, reasonBn?)`, `SHOP_REJECTED`, `KYB_CHANGES_REQUESTED`, `SHOP_SUSPENDED`, `SHOP_REINSTATED`.

- [ ] **Step 1: Write failing shared-layer tests**

Cover:

- `withAdminRoute`: 401, 404, 403, 429, invalid/missing origin for every state-changing method, JSON-only mutation bodies, request-ID generation/safe reuse, `Cache-Control: no-store`, and JSON error shape.
- Rate-limit keys and limits: reads 120/min, mutations 30/min, reveals 5/min, MFA 5/min.
- `writeAudit`: changed-fields-only before/after, actor metadata, and failure propagation.
- `hasDocumentView`: true only for same admin, document ID, action, and current hash.
- Validators reject short/long reasons, control characters, bad UUIDs/kinds/decisions/cursors; valid input is trimmed.
- Masks never contain the full NID/MFS/DOB/card; card shows last four only.
- `takaDecimal` preserves `0.00`, exact cents, Bangladesh grouping, English and Bangla digits, and never routes through `Number`.
- `formatDhakaDateTime` is stable in `Asia/Dhaka`, not browser-local.
- Bilingual notice text uses required EN/BN fields and does not inject HTML.

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run --config tests/part4/vitest.unit.config.ts tests/part4/admin/admin-http.test.ts tests/part4/admin/admin-audit.test.ts tests/part4/admin/admin-format.test.ts tests/part4/admin/admin-notices.test.ts`  
Expected: FAIL.

- [ ] **Step 3: Implement shared helpers**

Create the files with the signatures above. Reuse `KENDRA_ALLOWED_ORIGINS` for origins and `check_rate_limit_atomic` for limits. Move the existing `Note`/`notify` definitions from `kendra-groups.ts` unchanged into `src/lib/notifications.ts`; update its import only. Add `takaDecimal`/`formatDhakaDateTime` beside existing formatters without changing existing callers.

- [ ] **Step 4: Run shared and existing tests**

Run the four new test files, then: `npx vitest run --config tests/part4/vitest.unit.config.ts`  
Expected: all PASS, proving no shop-notification regression.

- [ ] **Step 5: Commit**

```bash
git add src/lib/admin src/lib/notifications.ts src/lib/kendra-groups.ts src/lib/format.ts tests/part4/admin
git commit -m "feat(admin): add shared request, audit, masking, and formatting layer"
```

---

### Task 5: Admin provisioning and audited disable command

**Files:**
- Create: `scripts/admin-provision.mjs`
- Modify: `package.json`
- Modify: `docs/RUNNING_LOCALLY.md`
- Test: `tests/part4/admin-db/admin-provision.test.ts`

**Interfaces:**
- Consumes: `pg`, `@supabase/supabase-js`, service-role env, Task 2 schema, Task 4 audit conventions.
- Produces CLI commands:
  - `npm run admin:provision -- --email <email> --role <ADMIN_ROLE> --name <name>`
  - `npm run admin:disable -- --email <email> --reason <reason> [--force-last-super-admin]`

- [ ] **Step 1: Write failing database tests**

Create `tests/part4/admin-db/admin-provision.test.ts` against Docker PostgreSQL with a mocked/fake Supabase Admin seam. Assert:

- Provision creates an operations organization with no shop, a public user with `authUserId`, a platform grant, and `ADMIN_BOOTSTRAP` audit.
- Provision refuses an email already attached to a shop user, a duplicate active grant, an unknown role, and a second initial SUPER_ADMIN when one is active.
- Non-first staff provision requires an active SUPER_ADMIN.
- Disable sets `disabled_at`, writes `ADMIN_DISABLE` with reason, and requests global sign-out for `authUserId`.
- Disable refuses the last active SUPER_ADMIN without the emergency flag; with it, audit metadata contains `emergency: true`.
- The script never prints secrets or tokens.

- [ ] **Step 2: Add npm scripts**

Add `"admin:provision"` and `"admin:disable"` commands using `node --env-file=.env.local scripts/admin-provision.mjs`. Do not add a TS runner.

- [ ] **Step 3: Run tests to verify they fail**

Run: `npm run test:auth -- tests/part4/admin-db/admin-provision.test.ts`  
Expected: FAIL.

- [ ] **Step 4: Implement the script**

Create `scripts/admin-provision.mjs` following existing standalone `pg` SSL conventions. Find or invite the Supabase identity by email; reject shop-linked identities; create the operations org/user/grant transactionally; audit provision/disable; revoke sessions on disable. Keep all SQL and Supabase operations explicit and exit nonzero on failure.

- [ ] **Step 5: Update the local runbook**

Document provisioning, first SUPER_ADMIN behavior, disable/offboarding, emergency last-admin behavior, and the requirement never to reuse a shop email.

- [ ] **Step 6: Run tests and commit**

Run the provision test.  
Expected: PASS.

```bash
git add scripts/admin-provision.mjs package.json docs/RUNNING_LOCALLY.md tests/part4/admin-db/admin-provision.test.ts
git commit -m "feat(admin): add audited staff provisioning and offboarding"
```

---

### Task 6: Race-safe KYB upload, review, and shop decisions

**Files:**
- Create: `src/lib/kyb-documents.ts`
- Create: `src/lib/admin/actions/kyb.ts`
- Modify: `src/app/api/profile/documents/route.ts`
- Modify: `src/lib/shop-onboarding.ts` only if shared validation requires it
- Test: `tests/part4/admin-db/admin-kyb-races.test.ts`
- Test: `tests/part4/admin/admin-kyb-actions.test.ts`

**Interfaces:**
- Consumes: `DOCUMENT_KINDS`, `checkDocument`, Prisma models, `writeAudit`, `hasDocumentView`, `notify`, `NOTICES`.
- Produces:
  - `type DocumentKind = (typeof DOCUMENT_KINDS)[number]`
  - `type CheckedDocument = { mimeType: string; sizeBytes: number; sha256: string; data: Buffer; fileName: string }`
  - `replaceKybDocument(profileId: string, kind: DocumentKind, file: CheckedDocument, now?: Date): Promise<void>`
  - `reviewKybDocument(admin: AdminContext, profileId: string, kind: DocumentKind, input: { decision: "VERIFIED" | "REJECTED"; note: string; expectedSha256: string }, meta: RequestMeta): Promise<{ kind: string; status: string }>`
  - `decideShop(admin: AdminContext, profileId: string, decision: "APPROVE" | "REJECT" | "CONFIRM_REVIEW", reasonEn: string, reasonBn: string | null, meta: RequestMeta): Promise<{ status: string }>`
  - `requestShopChanges(admin: AdminContext, profileId: string, reasonEn: string, reasonBn: string | null, meta: RequestMeta): Promise<{ rejectedKinds: string[] }>`

- [ ] **Step 1: Write failing concurrency tests**

Create real-PostgreSQL tests proving:

- Upload locks the profile and applies the exact status policy: pending stays pending; rejected → pending; approved → pending; suspended stays suspended.
- Upload sets new bytes/hash, clears review fields, and sets `reuploaded_at`.
- Review without a matching same-admin/current-hash `DOC_VIEW` fails `409 document_changed`.
- Review with a stale `expectedSha256` after concurrent re-upload fails and does not mutate.
- Concurrent upload and review serialize; exactly one wins and the loser sees the current state.
- Approval requires all three documents `VERIFIED`, all current hashes viewed by the approving admin, and no document replaced under the profile lock.
- Double approve/reject returns `409 already_decided` with one audit row.
- Request changes requires at least one currently rejected document and lists only current rejected kinds.
- Rejected-shop re-upload returns it to pending; suspended re-upload does not reinstate.
- Audit failure rolls back document/shop changes and notification.

- [ ] **Step 2: Write failing action unit tests**

Create mocked action tests for validation and error shapes: bad UUID/kind/decision/hash/note length, `409 document_changed`, `409 documents_not_verified`, `409 already_decided`, `409 no_rejected_documents`, and bilingual notification payloads.

- [ ] **Step 3: Run tests to verify they fail**

Run: `npm run test:auth -- tests/part4/admin-db/admin-kyb-races.test.ts tests/part4/admin/admin-kyb-actions.test.ts`  
Expected: FAIL.

- [ ] **Step 4: Implement upload/status policy**

Create `src/lib/kyb-documents.ts`. Replace the current upsert in the shop route with `replaceKybDocument` inside a transaction that locks the profile first. Keep shop upload authorization unchanged.

- [ ] **Step 5: Implement review and decisions**

Create `src/lib/admin/actions/kyb.ts`. Lock profile, then documents in `DOCUMENT_KINDS` order. Enforce current hash plus matching `DOC_VIEW` for review and final approval. Record accepted hashes in safe approval metadata. Write audit and notifications in the same transaction. Support pending, rejected reapplication, legacy approved backlog confirmation/rejection, and suspension-safe transitions.

- [ ] **Step 6: Run tests**

Run the real-DB and action tests.  
Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add src/lib/kyb-documents.ts src/lib/admin/actions/kyb.ts src/app/api/profile/documents/route.ts src/lib/shop-onboarding.ts tests/part4/admin-db/admin-kyb-races.test.ts tests/part4/admin/admin-kyb-actions.test.ts
git commit -m "feat(kyb): make document review hash-bound and race-safe"
```

---

### Task 7: Admin KYB queue, workspace, document stream, and decision APIs

**Files:**
- Create: `src/lib/admin/queries/shops.ts` (KYB portions first)
- Create: `src/app/api/admin/dashboard/route.ts` (queue counts may arrive here in Task 9; do not create twice)
- Create: `src/app/api/admin/shops/route.ts`
- Create: `src/app/api/admin/shops/[id]/reveal/route.ts`
- Create: `src/app/api/admin/shops/[id]/documents/[kind]/route.ts`
- Create: `src/app/api/admin/shops/[id]/documents/[kind]/review/route.ts`
- Create: `src/app/api/admin/shops/[id]/approve/route.ts`
- Create: `src/app/api/admin/shops/[id]/reject/route.ts`
- Create: `src/app/api/admin/shops/[id]/request-changes/route.ts`
- Create: `src/app/admin/layout.tsx`
- Create: `src/app/admin/page.tsx` (minimal until Task 9)
- Create: `src/app/admin/kyb/page.tsx`
- Create: `src/app/admin/kyb/[shopId]/page.tsx`
- Create: `src/components/admin/{AdminShell,AdminStatusChip,MoneyCell,MaskedField,ConfirmActionDialog,DocumentViewer,FilterBar,KpiTile,HealthCard}.tsx`
- Test: `tests/part4/admin/admin-kyb-routes.test.ts`
- Test: `tests/part4/admin/admin-kyb-queries.test.ts`
- Test: `tests/e2e/admin-kyb.spec.ts` (real-auth; may be marked pending until Task 12 wires the environment)

**Interfaces:**
- Consumes: Task 3 guard/MFA, Task 4 shared layer, Task 6 actions.
- Produces read shapes consumed by pages:
  - `kybQueue(filters, cursor): Promise<{ items: KybQueueItem[]; nextCursor: string | null }>`
  - `kybWorkspace(profileId: string, admin: AdminContext): Promise<KybWorkspace>`
  - `revealPii(admin, profileId, field): Promise<string>`

- [ ] **Step 1: Write failing route/query tests**

Cover:

- Every KYB route requires its exact action; signed-out 401, non-admin 404, wrong role 403, bad UUID 404.
- Queue/workspace metadata omits document bytes and unmasked PII from HTML/JSON.
- Auditor sees queue/workspace metadata but document bytes return 403.
- Reveal works for SA/REVIEWER/SUPPORT, rejects AUDITOR, requires reason, writes `PII_REVEAL` before returning the value, returns decimal-safe plain values only, and rate-limits 5/min.
- Document stream requires `kyb:read_document`, audits `DOC_VIEW` before bytes, accepts only JPEG/PNG/PDF, sets inline disposition with safe filename, `no-store`, `nosniff`, same-origin frame policy, and returns 404 for another shop.
- Review/approve/reject/request-changes call the Task 6 actions and map 400/409/502 errors.
- Every page uses `force-dynamic`; shell hides inaccessible controls but server checks remain authoritative.

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run --config tests/part4/vitest.unit.config.ts tests/part4/admin/admin-kyb-routes.test.ts tests/part4/admin/admin-kyb-queries.test.ts`  
Expected: FAIL.

- [ ] **Step 3: Implement read models and routes**

Create the listed files. Use explicit Prisma selects; cursor `(createdAt, id)`; server-side masking; `withAdminRoute`; and `requireAdminPage` for server pages. Keep P0 navigation limited to the five approved pages.

- [ ] **Step 4: Implement review UI**

Build the two-pane workspace with document tabs, zoom/rotate, required note, confirm dialog, keyboard `1/2/3` and `V/R/A` shortcuts scoped away from inputs/dialogs, and disabled-state explanation. PDF uses a titled same-origin iframe plus download/open fallback.

- [ ] **Step 5: Run route/query tests and build**

Run: `npx vitest run --config tests/part4/vitest.unit.config.ts tests/part4/admin/admin-kyb-routes.test.ts tests/part4/admin/admin-kyb-queries.test.ts`  
Run: `npm run build`  
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add src/app/admin src/app/api/admin src/components/admin src/lib/admin/queries/shops.ts tests/part4/admin tests/e2e/admin-kyb.spec.ts
git commit -m "feat(admin): add hash-safe KYB queue and review workspace"
```

---

### Task 8: Shop directory/detail, masking, reveal, and wallet read models

**Files:**
- Modify: `src/lib/admin/queries/shops.ts`
- Modify: `src/app/api/admin/shops/route.ts`
- Modify: `src/app/api/admin/shops/[id]/route.ts`
- Modify: `src/app/api/admin/shops/[id]/reveal/route.ts` only if Task 7 stubbed it
- Modify: `src/app/admin/shops/page.tsx`
- Create: `src/app/admin/shops/[id]/page.tsx`
- Create: `src/components/admin/ShopDetailTabs.tsx`
- Test: `tests/part4/admin/admin-shop-queries.test.ts`
- Test: `tests/part4/admin/admin-shop-routes.test.ts`

**Interfaces:**
- Consumes: Task 3 authorization/tab matrix, Task 4 masking/format helpers.
- Produces:
  - `shopList(filters: ShopFilters, cursor?: string): Promise<{ items: ShopListItem[]; nextCursor: string | null }>`
  - `shopDetail(profileId: string, tab: ShopTab, admin: AdminContext): Promise<ShopDetailTabData>`

- [ ] **Step 1: Write failing query/route tests**

Cover:

- Cursor pagination is stable under inserts; max limit is 200; bad cursor is 400.
- Filters: status, community, group membership, active loan, default, backlog, search by shop/owner only. No NID/MFS search in P0.
- Every tab returns only its authorized fields; forbidden tabs return 403 even if the URL is guessed.
- Wallet uses explicit selects, no `ensureWallet()`, returns balance/entries as decimal strings and card last-four only.
- Loans/group/savings show stored summaries only; no engine calls, arrears derivation, or historical reconstructed group obligations.
- Evidence returns filename/kind/hash/size/time metadata only; no parsed transfers, invoice bytes, or request-document bytes.
- Notifications require `notice:read`; activity returns all rows only for `audit:read`, otherwise only the caller's rows.
- PII fields are masked in every response; reveal returns one field after audit and does not leak into other tabs.

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run --config tests/part4/vitest.unit.config.ts tests/part4/admin/admin-shop-queries.test.ts tests/part4/admin/admin-shop-routes.test.ts`  
Expected: FAIL.

- [ ] **Step 3: Implement shop queries/routes**

Complete the query/route files. Serialize all money and dates at the boundary. Do not call `walletView()` or introduce a global search.

- [ ] **Step 4: Implement directory/detail UI**

Render accessible, URL-driven tabs; hide inaccessible tabs; show suspended/rejected/pending states distinctly; use `MoneyCell`, `MaskedField`, and confirm dialog for reveal. Include loading/empty/error/stale states and responsive read-only behavior below 768px.

- [ ] **Step 5: Run tests and build**

Run the shop tests, full unit suite, and `npm run build`.  
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add src/lib/admin/queries/shops.ts src/app/api/admin/shops src/app/admin/shops src/components/admin/ShopDetailTabs.tsx tests/part4/admin
git commit -m "feat(admin): add scoped shop directory and detail views"
```

---

### Task 9: Overview dashboard, health, and scoped audit viewer

**Files:**
- Create: `src/lib/admin/queries/dashboard.ts`
- Create: `src/lib/admin/queries/audit.ts`
- Modify: `src/app/api/admin/dashboard/route.ts`
- Create: `src/app/api/admin/audit/route.ts`
- Modify: `src/app/admin/page.tsx`
- Create: `src/app/admin/audit/page.tsx`
- Test: `tests/part4/admin/admin-dashboard.test.ts`
- Test: `tests/part4/admin/admin-audit.test.ts`

**Interfaces:**
- Consumes: Task 3 guard, Task 4 audit helpers, `callPythonBackend`, Prisma aggregates.
- Produces:
  - `dashboardSummary(): Promise<DashboardSummary>`
  - `engineHealth(): Promise<{ ok: boolean; ms: number | null; error: "hmac_mismatch" | "unreachable" | "engine_error" | null }>`
  - `databaseHealth(): Promise<{ ok: true; ms: number }>`
  - `auditList(filters: AuditFilters, admin: AdminContext, cursor?: string): Promise<{ items: AuditItem[]; nextCursor: string | null }>`

- [ ] **Step 1: Write failing dashboard/audit tests**

Cover:

- Shop/document/loan status counts, pending age, overdue/grace counts, pending reschedule count, and needs-attention list match fixtures.
- “Original principal of currently DISBURSED loans” sums stored disbursement principal only; no subtraction of gross repayments.
- Stored group-fund balances and open-advance counts are returned; no amount-minus-repaid arithmetic.
- All money is decimal strings and labelled Test ledger; demo defaults are excluded from report totals and badged where shown.
- Engine health calls signed `/api/kendra/suppliers` with `AbortSignal.timeout(5000)`; 401 → `hmac_mismatch`, timeout/network → `unreachable`, other HTTP error → `engine_error`; DB check times `SELECT 1`; cron is labelled not instrumented.
- Audit list enforces `audit:read` versus `audit:read_own`, filters admin/action/target/date, paginates by time/id, and renders changed-field diffs without bytes or full PII.

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run --config tests/part4/vitest.unit.config.ts tests/part4/admin/admin-dashboard.test.ts tests/part4/admin/admin-audit.test.ts`  
Expected: FAIL.

- [ ] **Step 3: Implement dashboard/audit queries and pages**

Create the files. Use `Promise.all`, exact Prisma Decimal aggregates, explicit selects, and no engine-derived outstanding/arrears figures. Add recent-actions and needs-attention scopes by permission.

- [ ] **Step 4: Run tests and build**

Run dashboard/audit tests, full unit suite, and `npm run build`.  
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/lib/admin/queries src/app/api/admin/dashboard src/app/api/admin/audit src/app/admin tests/part4/admin
git commit -m "feat(admin): add honest dashboard and scoped audit viewer"
```

---

### Task 10: Suspension guards across existing commitments

**Files:**
- Create: `src/lib/shop-status.ts`
- Modify: `src/lib/loan-requests.ts`
- Modify: `src/app/api/loan-requests/[id]/bids/route.ts`
- Modify: `src/app/api/loan-requests/[id]/auto-bid/route.ts`
- Modify: `src/app/api/loan-requests/[id]/route.ts`
- Modify: `src/app/api/guarantees/[id]/route.ts`
- Modify: `src/lib/loan-settlement.ts`
- Modify: `src/lib/kendra-groups.ts`
- Modify: `src/lib/loan-reschedule.ts`
- Modify: `src/lib/loan-autopilot.ts` only through shared guards
- Test: `tests/part4/admin-db/admin-suspension.test.ts`
- Test: `tests/part4/admin/admin-shop-actions.test.ts`

**Interfaces:**
- Consumes: existing `Fail`/error conventions.
- Produces:
  - `class ShopStatusError extends Error` with `code: "SHOP_SUSPENDED" | "SHOP_VERIFICATION_PENDING"` and HTTP status 403.
  - `assertShopApproved(shop: { status: string }): void`
  - Existing domain functions retain their signatures; no admin API is exposed in this task.

- [ ] **Step 1: Write failing real-database suspension tests**

Prove with concurrent PostgreSQL cases:

- Suspended borrower can repay an existing DISBURSED loan and repay an existing fund advance.
- Suspended borrower cannot create a request, cancel is allowed, and savings withdrawal remains allowed under existing rules.
- Suspended guarantor cannot place a manual bid, create/change an auto-bid rule, have an auto-bid executed, accept a guarantee invite, or sign already-locked terms.
- A bid cannot be inserted after concurrent cancellation; consent cannot be inserted after cancellation; auto-bid cannot insert after the request leaves BIDDING.
- Suspended shop cannot accept a group invitation, create a group, issue a new invitation, or record a new meeting.
- Suspended borrower/guarantor cannot start a reschedule or vote; an existing vote may expire and default under existing rules.
- Suspended borrower or acting chair cannot create a new fund-cover advance; repayment of an existing advance is allowed.
- Disbursement’s pre-transaction gates may pass, but a suspension committed before the transaction fails inside the locked transaction; all parties remain APPROVED for the successful path.
- Existing shop behaviors and notification expectations that remain valid do not regress.

- [ ] **Step 2: Write failing unit tests for error codes**

Assert non-approved request/bid/consent/group/reschedule paths return distinct `SHOP_SUSPENDED` versus `SHOP_VERIFICATION_PENDING` codes and status 403, without changing unrelated validation order.

- [ ] **Step 3: Run tests to verify they fail**

Run: `npm run test:auth -- tests/part4/admin-db/admin-suspension.test.ts tests/part4/admin/admin-shop-actions.test.ts`  
Expected: FAIL.

- [ ] **Step 4: Implement the shared status guard**

Create `src/lib/shop-status.ts` with the error class and assertion. Replace broad “not approved” checks only where the design requires distinct behavior.

- [ ] **Step 5: Add locks and transactional revalidation**

- `saveBid`: lock/re-read request and shop; require expected `BIDDING` round and APPROVED shop before supersede/insert.
- `signTerms`: lock/re-read request and shop before inserting consent; preserve terms/party checks.
- Auto-bid execution: filter current APPROVED profiles and revalidate inside its transaction.
- Group invite acceptance/creation/invite-more/meeting: enforce approved actor and target shop policy.
- Reschedule request/vote and new fund cover: lock/re-read required participant profiles and require APPROVED.
- Disbursement: lock request and all party profiles in deterministic ID order inside the existing transaction, then recheck every party APPROVED before status/wallet mutations.

Do not add a status check to repayment or existing-advance repayment.

- [ ] **Step 6: Run full affected suites**

Run suspension tests plus existing loan, settlement, guarantee, Grameen, autopilot, and wallet unit suites.  
Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add src/lib/shop-status.ts src/lib/loan-requests.ts src/lib/loan-settlement.ts src/lib/kendra-groups.ts src/lib/loan-reschedule.ts src/lib/loan-autopilot.ts src/app/api/loan-requests src/app/api/guarantees tests/part4/admin-db/admin-suspension.test.ts tests/part4/admin/admin-shop-actions.test.ts
git commit -m "feat(loans): stop suspended shops from making new commitments"
```

---

### Task 11: Admin suspend/reinstate API and shop status UX

**Files:**
- Create: `src/lib/admin/actions/shops.ts`
- Create: `src/app/api/admin/shops/[id]/suspend/route.ts`
- Create: `src/app/api/admin/shops/[id]/reinstate/route.ts`
- Modify: `src/app/admin/shops/[id]/page.tsx`
- Create: `src/components/admin/ShopSuspensionActions.tsx`
- Modify: `src/components/AccountMenu.tsx`
- Modify: `src/components/ProfileClient.tsx`
- Modify: `src/components/CommandCenterScreen.tsx`
- Test: `tests/part4/admin/admin-shop-suspension.test.ts`
- Test: `tests/part4/admin/admin-shop-status-ui.test.ts`

**Interfaces:**
- Consumes: Task 3 guard, Task 4 audit/notices, Task 10 status semantics.
- Produces:
  - `suspendShop(admin: AdminContext, profileId: string, reasonEn: string, reasonBn: string | null, meta: RequestMeta): Promise<{ status: "SUSPENDED" }>`
  - `reinstateShop(admin: AdminContext, profileId: string, reason: string, meta: RequestMeta): Promise<{ status: "APPROVED" }>`

- [ ] **Step 1: Write failing action/route tests**

Cover:

- Suspend allowed for SA/SUPPORT from APPROVED only; reject non-approved with `409 not_approved`; second call 409 and one audit row.
- Reinstate allowed for SA only from SUSPENDED; requires all three current documents VERIFIED; otherwise `409 documents_not_verified`; second call 409.
- Both write changed-fields audit and bilingual notifications in the same transaction; audit failure rolls back.
- SUPPORT cannot access reinstate; AUDITOR cannot access either; 401/404 mappings hold.
- UI maps APPROVED, PENDING_REVIEW, REJECTED, and SUSPENDED distinctly; AccountMenu does not show “No shop profile” for suspended; ProfileClient and CommandCenter use correct bilingual copy.

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run --config tests/part4/vitest.unit.config.ts tests/part4/admin/admin-shop-suspension.test.ts tests/part4/admin/admin-shop-status-ui.test.ts`  
Expected: FAIL.

- [ ] **Step 3: Implement actions/routes/UI**

Create the action/route files with profile locking and guarded `updateMany`. Add distinct status copy and suspension banner to shop-facing components. Keep admin buttons hidden for unauthorized roles but enforce on the server.

- [ ] **Step 4: Run tests and build**

Run the new tests, full unit suite, and `npm run build`.  
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/lib/admin/actions/shops.ts src/app/api/admin/shops src/app/admin/shops src/components tests/part4/admin
git commit -m "feat(admin): add guarded shop suspension and status UX"
```

---

### Task 12: Real-auth admin E2E environment and browser verification

**Files:**
- Create: `tests/e2e/admin.config.ts`
- Create: `tests/e2e/admin.spec.ts`
- Create: `tests/e2e/admin-setup.ts`
- Modify: `playwright.config.ts` so default runs ignore `tests/e2e/admin*.spec.ts`
- Modify: `package.json`
- Modify: `.env.example`
- Modify: `docs/RUNNING_LOCALLY.md`

**Interfaces:**
- Consumes: real Supabase/GoTrue staging or disposable project, migrated PostgreSQL, Task 5 provisioning, seeded confirmed shop/user identities.
- Produces npm commands:
  - `npm run test:e2e:admin`
  - Required env prefix: `E2E_ADMIN_*`; missing required values fail the command loudly rather than skipping.

- [ ] **Step 1: Add the failing E2E scaffolding**

Create `tests/e2e/admin.config.ts` and `admin-setup.ts` requiring:

- `E2E_ADMIN_BASE_URL`
- `E2E_ADMIN_SUPABASE_URL`
- `E2E_ADMIN_SUPABASE_ANON_KEY`
- `E2E_ADMIN_SUPABASE_SERVICE_ROLE_KEY`
- `E2E_ADMIN_DATABASE_URL`
- `E2E_ADMIN_SUPER_ADMIN_EMAIL`
- `E2E_ADMIN_REVIEWER_EMAIL`
- `E2E_ADMIN_SHOP_OWNER_EMAIL`
- `E2E_ADMIN_PASSWORD`
- `E2E_ADMIN_MFA_SECRET` (only when production-MFA mode is enabled)

Ensure default Playwright does not run admin specs with placeholder servers.

- [ ] **Step 2: Write the browser assertions**

`admin.spec.ts` must cover, with real sessions:

1. Shop-only user opening `/admin` receives 404 and `/api/admin/shops` receives 404.
2. Reviewer signs in with MFA when enabled.
3. Reviewer opens the pending shop, views each document, verifies each with the viewed hash, and approves with a reason.
4. The shop reloads and sees APPROVED plus correct bilingual notification text.
5. PII remains masked in initial HTML/network responses; reveal requires reason and re-masks.
6. Suspended shop can open repayment but receives `SHOP_SUSPENDED` for a new request/bid/consent.
7. PDF renders in Chromium through the same-origin iframe; download fallback works.
8. Dialog focus is trapped and returned; keyboard shortcuts do not fire in inputs; status is not color-only.
9. Layouts are usable at 1280/1024/768/375px and reduced motion is respected.

- [ ] **Step 3: Add script and environment documentation**

Add `test:e2e:admin` to `package.json`, document required `E2E_ADMIN_*` variables in `.env.example`, and add a runbook for disposable Supabase/DB creation, migrations, provisioning, seeding, and cleanup.

- [ ] **Step 4: Run the suite against a provisioned environment**

Run: `npm run test:e2e:admin`  
Expected: PASS with real browser evidence. If infrastructure is unavailable, stop and request it; do not substitute mocks or mark the suite skipped.

- [ ] **Step 5: Commit**

```bash
git add tests/e2e/admin.config.ts tests/e2e/admin.spec.ts tests/e2e/admin-setup.ts playwright.config.ts package.json .env.example docs/RUNNING_LOCALLY.md
git commit -m "test(admin): add real-auth KYB and suspension E2E"
```

---

### Task 13: Launch switch, shop copy, legacy runbook, and docs

**Files:**
- Modify: `src/lib/shop-create.ts`
- Modify: `src/app/api/auth/signup/route.ts`
- Modify: `src/app/api/shop/profile/route.ts`
- Modify: `src/components/ProfileClient.tsx`
- Modify: `src/components/AccountMenu.tsx`
- Modify: `src/components/CommandCenterScreen.tsx`
- Delete: `scripts/review-shop.mjs`
- Modify: `docs/RUNNING_LOCALLY.md`
- Modify: `architecture/README.md`
- Create: `architecture/13-admin.md`
- Modify: `CLAUDE.md` current phase
- Modify affected tests/fixtures:
  - `tests/part4/shop-onboarding.test.ts`
  - `tests/part4/team-flows.test.ts`
  - `tests/part4/profile.test.ts`
  - `tests/e2e/shop-request.spec.ts`
- Test: `tests/part4/admin/admin-launch.test.ts`

**Interfaces:**
- Consumes: completed KYB/suspension flow.
- Produces:
  - `NEW_SHOP_STATUS = "PENDING_REVIEW"`
  - Shop-facing pending/rejected/suspended/approved copy.

- [ ] **Step 1: Write the failing launch tests**

Assert:

- New signup creates shop status `PENDING_REVIEW`, all three documents pending, and profile copy says review is pending.
- Signup separates Supabase email confirmation from KYB review in copy/tests.
- Existing approved/seeded shops remain APPROVED and appear in the legacy backlog only by the approved predicate.
- An approved shop re-uploading a document returns to pending and loses new-commitment permission while retaining repayment.
- The old direct review CLI is absent and runbook references point to the admin panel/provisioning commands.
- Architecture and current-phase docs describe P0 accurately without claiming real money or empirical validation.

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run --config tests/part4/vitest.unit.config.ts tests/part4/admin/admin-launch.test.ts`  
Expected: FAIL.

- [ ] **Step 3: Flip status and update copy**

Set `NEW_SHOP_STATUS = "PENDING_REVIEW"` and remove its `shortcut:` comment. Update signup/profile/menu/command-center copy for pending, rejected, suspended, and approved states. Ensure no status falls back incorrectly.

- [ ] **Step 4: Retire the unsafe CLI**

Delete `scripts/review-shop.mjs` and replace its runbook section with the audited admin workflow and provisioning/disable commands. Do not leave a direct SQL review bypass.

- [ ] **Step 5: Update architecture and current-phase docs**

Create `architecture/13-admin.md`, add the architecture README row, and update `CLAUDE.md` current phase only after tests pass. State test-ledger boundaries and P0 limitations.

- [ ] **Step 6: Run affected/full unit tests and build**

Run: `npx vitest run --config tests/part4/vitest.unit.config.ts`  
Run: `npm run build`  
Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add -A
git commit -m "feat(admin): launch reviewed shop onboarding and retire direct CLI"
```

---

### Task 14: Full verification, security review, and PR evidence

**Files:**
- Modify only if a verified finding requires it.
- Create: `docs/superpowers/plans/2026-12-15-admin-panel-p0-evidence.md`

**Interfaces:**
- Consumes: all previous tasks.
- Produces: PR-ready evidence and review verdict.

- [ ] **Step 1: Run the full feature gate**

Run and record raw output:

```bash
npm run lint
npm run typecheck
npx vitest run --config tests/part4/vitest.unit.config.ts
npm run test:auth
npm run test:ui
npm run test:aa
npm run test:api
npm run build
npm run test:e2e
npm run test:e2e:admin
```

From `contracts/`, also run:

```bash
forge test
```

- [ ] **Step 2: Classify every non-passing result**

The four known pre-existing release gates may still fail: zero usability sessions, missing public testnet receipt, and unrecorded Lead 1/Lead 2 PRs. List each separately with its exact output. Do not skip, xfail, delete, or weaken them. If any new admin/web test fails, fix it before proceeding.

- [ ] **Step 3: Perform scoped security review**

Spawn a fresh reviewer (not the implementer) over the complete branch diff. It must check every admin route/page for authn/authz, tab leakage, CSRF/origin, rate limits, session/MFA/idle handling, immutable audit, RLS, PII masking, document response headers, money precision, and honest test-ledger labeling. Severity-labeled findings must be fixed before PR.

- [ ] **Step 4: Perform test review**

Spawn a fresh reviewer over tests and command output. Verify mocked tests are not used to prove locking/RLS/audit immutability; real DB tests exist; real-auth E2E ran; no required test is skipped; and baseline failures are correctly attributed.

- [ ] **Step 5: Write PR evidence**

Create the evidence document with:

- Every command and concise output summary.
- Every changed file and reason.
- Every mock/stub/fixture and why it is safe.
- Assumptions requiring owner confirmation.
- Known pre-existing failures and why they are out of P0 scope.
- Explicit statement that P0 is not “repository release done” while any required gate remains red.

- [ ] **Step 6: Final review and handoff**

Use `superpowers:finishing-a-development-branch` after reviews pass. Do not merge, push shared branches, deploy, or flip production settings without explicit owner approval.

- [ ] **Step 7: Commit evidence**

```bash
git add docs/superpowers/plans/2026-12-15-admin-panel-p0-evidence.md
git commit -m "docs: record admin P0 verification evidence"
```
