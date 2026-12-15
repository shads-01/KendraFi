# ADR-0010: Admin panel P0 — KYB verification, shop oversight, and audited platform administration

- **Status:** Accepted (owner approved the P0 design 2026-12-15; `docs/superpowers/specs/2026-12-15-admin-panel-p0-design.md`)
- **Date:** 2026-12-15

## Context

Shop onboarding currently auto-approves, so nobody reviews the uploaded KYB
documents and operators have no trustworthy view of shops. There is also no
platform-admin role: staff would have to reuse shop-team accounts or raw SQL.
The owner chose **Option A — P0 only**: the smallest safe admin surface that
replaces automatic shop approval with real KYB review, gives operators a
read-only view of shops, and records every privileged action and sensitive
read. The panel lives inside the existing Next.js modular monolith (ADR-0002) —
no new app or deployment.

## Decision

### P0 scope

Only these pages and their APIs: `/admin` (overview), `/admin/kyb` (queue +
legacy-backlog filter), `/admin/kyb/[shopId]` (review workspace),
`/admin/shops` (directory), `/admin/shops/[id]?tab=…` (nine read tabs +
suspension actions), `/admin/audit`, and `/admin/mfa`. Mutations: KYB document
review, approve / reject / request-changes, suspend, reinstate, PII reveal.
Everything else (loan timelines, defaults, reschedules, Kendra/savings
administration, exports, broadcasts, admin management, global search, all
two-person actions) is P1–P3. New shops flip to `PENDING_REVIEW` only after the
whole flow passes real database, real-auth browser, and accessibility tests.

### Platform-role separation

Authority comes only from a new `platform_admins` table with roles
`SUPER_ADMIN | REVIEWER | SUPPORT | AUDITOR` on dedicated staff accounts (never
a shop account). `src/lib/admin/rbac.ts` is the only role/action matrix
(`canAdmin()`); unknown roles/actions fail closed; resource and tab rules use
the same matrix. Shop-team RBAC (`src/lib/rbac.ts`) is untouched and neither
system grants the other's actions. Every admin page and API re-resolves exact
server-side authorization; middleware stays coarse. Self-grant of a target shop
is rejected defensively.

### Immutable audit

`admin_audit_log` is append-only (row trigger rejects `UPDATE`/`DELETE`,
statement trigger rejects `TRUNCATE`), with before/after diffs, reason, request
metadata, and deny rows for non-admin access. Mutations and their audit row
commit in one transaction; `DOC_VIEW` and `PII_REVEAL` rows are written
**before** content is returned. The direct-SQL `scripts/review-shop.mjs`
workflow is retired at launch so no unaudited bypass remains.

### Document-view proof

Reviewing or approving requires a prior `DOC_VIEW` by the same admin against
the **current SHA-256** of each document. Profile and document rows are locked
together (fixed `DOCUMENT_KINDS` order) so bytes cannot be replaced between
proof and decision; hash mismatch → `409 document_changed`. The final approver
must personally have viewed all three current documents (no view pooling).

### Re-upload and legacy-backlog policy

A valid re-upload sets `reuploaded_at`, clears review fields, and applies the
status policy: `REJECTED`/`APPROVED` → `PENDING_REVIEW` (pausing new
commitments while existing obligations continue), `PENDING_REVIEW` stays,
`SUSPENDED` stays (re-upload never reinstates). Existing APPROVED shops stay
APPROVED at migration (no destructive backfill); missing-evidence shops appear
as backlog rows, reviewable under the same rules, with `409` on stale or double
decisions.

### Suspension policy

Suspension blocks new commitments (requests, bids, guarantees, groups,
reschedules, new fund advances, disbursement of undisbursed loans) and never
blocks fulfilment of existing obligations (repayment, existing-advance
repayment, savings withdrawal). Reinstatement is `SUSPENDED → APPROVED` by
`SUPER_ADMIN` only, requires all three current documents `VERIFIED`, and is
guard-locked. The escrow/relayer path is unaffected; `SUSPENDED` is added to
the status CHECK without rewriting history.

### Staff identity, MFA, and idle sessions

Provisioning and offboarding run through a self-contained
`scripts/admin-provision.mjs` (existing `pg` + `@supabase/supabase-js` only)
writing `ADMIN_BOOTSTRAP`/`ADMIN_DISABLE` audit rows; the first `SUPER_ADMIN`
is created only when none is active, and the last active one cannot be
disabled without an explicit break-glass flag. Admin identity is a dedicated
email with an operations-only organization; shop-team role `VIEWER` exists only
to satisfy the auth context. Sessions: activity tracked per Auth `session_id`
(at most once/minute), 30 minutes idle → `401 session_idle`; production
requires MFA (Supabase AAL2, `ADMIN_REQUIRE_MFA` defaults true there, dev/test
may be false) with enroll/challenge/verify on `/admin/mfa`, TOTP secrets never
stored or logged; MFA and admin routes are rate-limited.

### Metadata-only Evidence

The P0 Evidence tab shows filenames, kinds, sizes, hashes, and timestamps —
never bytes, parsed sales transfers, or PII. No evidence content endpoint
exists in P0. Document bytes stream only through the authorized
`/api/admin/shops/:id/documents/:kind` route to `kyb:read_document` holders,
after a `DOC_VIEW` insert. Admin retains document hashes, not historical files
(no byte versioning, no Storage migration in P0).

### Stored-metric reporting boundary

Dashboard aggregates are read-only SQL counts/sums of **stored** reporting
values (status counts, pending age, stored disbursement principal, stored group
fund balances, `SELECT 1` latency, signed supplier GET). Engine-derived
outstanding, arrears, rates, splits, fines, and ceilings are never computed in
TypeScript; "principal of DISBURSED loans" is labelled as exactly that, never
outstanding debt. Admin reads use explicit Prisma selects — no `walletView()`,
no money as floats (two-decimal strings across boundaries), no env or raw
payload exposure.

### Deferred defects

Recorded so P0 does not "fix" them as side effects: wallet CHECK rejects
current default/savings entry kinds; `defaultLoan()` computes paid state before
its row lock; `settleIfDue()` cannot share one outer admin transaction/audit
row; the daily cron invalidates ten-minute stuck detection (and held
reschedules need separate treatment); supplier payouts use the static Python
whitelist instead of `kyb_supplier_registry`; ledger deletion/ordering and
same-timestamp sequencing need a durable-sequence design.

## Alternatives

- **P0 plus selected P1 judge-demo operations** — rejected: drags in stale
  default settlement, an invalid wallet CHECK, cron cadence, and duplicate
  supplier authorities; separate plans with their own ADRs.
- **Separate admin app or a generic shared UI framework** — rejected:
  duplicates Supabase auth, Prisma, deployment, and design tokens, and adds
  components before the small P0 screen set proves the need.

## Consequences

- Two additive migration pieces in both trees: the admin models
  (`platform_admins`, `admin_session_activity`, `admin_audit_log`, `SUSPENDED`
  status, `kyb_documents.reuploaded_at`) and, only where live inspection shows
  gaps, identity-table hardening for `organizations`/`users`/`invites` — never
  a blind replay of initial migrations over a Supabase baseline.
- Auto-approval flips to `PENDING_REVIEW` only at the final launch stage, after
  real PostgreSQL race tests, real-auth Playwright E2E, and AA-verified status
  copy all pass; no stage declares done while a required test is red or
  skipped.
- `docs/permissions.md` gains the platform-admin matrix and tab map, mirrored
  by a drift test against `ADMIN_PERMISSIONS_MATRIX`.
- Later phases inherit a fail-closed matrix, an append-only evidence trail,
  and a provenance rule (every displayed claim maps to current evidence) that
  P1+ admin surfaces must extend rather than bypass.
