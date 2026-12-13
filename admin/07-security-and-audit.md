# 07 · Security, permissions and audit

The admin panel is the most powerful surface in KendraFi: it can see every shop's identity documents and change who
may borrow. Treat every rule here as a requirement, not a suggestion. The project's four-tier zero-trust posture and
the root `CLAUDE.md` rules still apply.

## 1. Threat model

| # | Threat | Example | Control |
| --- | --- | --- | --- |
| T1 | A shop user reaches admin data | Shop OWNER/ADMIN guesses `/api/admin/shops` | Server-side `requireAdmin` on every page and route; separate `platform_admins` table; 404 for non-admins; tests for every route |
| T2 | Privilege escalation inside admin | SUPPORT calls an SA-only route; an admin promotes themself | `canAdmin()` matrix checked server-side; `cannot_change_self`; `last_super_admin` guard; audit |
| T3 | Stolen admin session | Laptop left open, cookie theft | 30-min idle timeout (server-checked), MFA (`aal2`) for admins in production, sign-out-everywhere on disable, `Cache-Control: no-store` |
| T4 | CSRF | Malicious page posts to `/api/admin/.../approve` | Origin check on POST/PATCH; `SameSite=Lax` cookie; JSON-only bodies (reject form posts) |
| T5 | Insider misuse / snooping | Reviewer browses NIDs for no reason | PII masked by default; reveal requires reason and is audited; document views audited; AUDITOR can't reveal; periodic review of `PII_REVEAL`/`DOC_VIEW` counts per admin |
| T6 | Tampering with history | Admin deletes the audit row of a bad action | DB trigger blocks UPDATE/DELETE on `admin_audit_log`; audit written in same tx as the action |
| T7 | Malicious uploaded document | A "PDF" with script, or HTML disguised as image | Serve with stored `mime_type` from an allow-list, `X-Content-Type-Options: nosniff`, `Content-Disposition: inline; filename="<kind>.<ext>"`, CSP `sandbox` on the document response; never render as HTML |
| T8 | Injection via admin input | Reason text with `<script>` shown in shop bell | All text rendered as plain text by React (no `dangerouslySetInnerHTML`); length limits; strip control characters |
| T9 | Race / double action | Two reviewers approve at once; double-click | Status-guarded `updateMany`; review claims; `FOR UPDATE` on group/centre changes; idempotent `settleIfDue` |
| T10 | Mass data exfiltration | Export everything with PII | Exports mask PII; row cap; 5/min rate limit; `EXPORT_RUN` audited with filters and count |
| T11 | Secrets leak via System page | Showing env values | System page shows booleans only; never echo `ZEROTRUST_INTERNAL_HMAC_SECRET`, `CRON_SECRET`, `DATABASE_URL`, Supabase keys |
| T12 | Enumeration | Probing ids to learn which shops exist | 404 for both "not found" and "not allowed"; UUIDs only; rate limits |
| T13 | Money manipulation | Admin "fixes" a balance | No route edits balances or ledger rows (P0–P2). P3 adjustments only via new entries, two-person rule, ADR |

## 2. Permissions matrix

Defined once in `src/lib/admin/rbac.ts` (`ADMIN_MATRIX`) and mirrored as a table in `docs/permissions.md` (keep both
in sync — add a test that compares them, like the existing RBAC test does).

| Action | SUPER_ADMIN | REVIEWER | SUPPORT | AUDITOR |
| --- | :-: | :-: | :-: | :-: |
| `dashboard:read` | ✓ | ✓ | ✓ | ✓ |
| `search:read` | ✓ | ✓ | ✓ | ✓ |
| `shop:read` | ✓ | ✓ | ✓ | ✓ |
| `pii:reveal` | ✓ | ✓ | ✓ | — |
| `kyb:read_document` | ✓ | ✓ | — | — |
| `kyb:review` (per-document, claim, request changes) | ✓ | ✓ | — | — |
| `kyb:decide` (approve / reject shop) | ✓ | ✓ | — | — |
| `shop:suspend` | ✓ | — | ✓ | — |
| `shop:reinstate` | ✓ | — | — | — |
| `loan:read` | ✓ | ✓ | ✓ | ✓ |
| `loan:settle` | ✓ | — | ✓ | — |
| `loan:cancel` | ✓ | — | ✓ | — |
| `kendra:read` | ✓ | ✓ | ✓ | ✓ |
| `kendra:manage` (change chief / chair) | ✓ | — | ✓ (chief only) | — |
| `kendra:remove_member` | ✓ | — | — | — |
| `ledger:read` | ✓ | — | ✓ | ✓ |
| `ledger:reconcile` | ✓ | — | — | — |
| `supplier:read` | ✓ | ✓ | ✓ | ✓ |
| `notice:send` (one shop, reminders) | ✓ | — | ✓ | — |
| `notice:broadcast` | ✓ | — | — | — |
| `export:run` | ✓ | — | — | ✓ |
| `system:read` | ✓ | ✓ | ✓ | ✓ |
| `system:run_job` | ✓ | — | — | — |
| `security:read` | ✓ | — | — | ✓ |
| `rules:read` | ✓ | ✓ | ✓ | ✓ |
| `audit:read` (everyone's) | ✓ | — | — | ✓ |
| `audit:read_own` | ✓ | ✓ | ✓ | ✓ |
| `admin:manage` | ✓ | — | — | — |

"SUPPORT (chief only)" is resource-aware: encode it in `canAdmin(role, action, resource)` the same way `can()`
handles ADMIN on `member:role` in `src/lib/rbac.ts`. Unknown roles and unknown actions fail closed.

Separation of duties: a REVIEWER approves shops but can't suspend them; SUPPORT can suspend but not approve; only
SUPER_ADMIN reinstates. This stops one person from both onboarding and protecting a fake shop.

## 3. Admin identity

- Admin = an existing Supabase user + a row in `platform_admins` with `disabled_at IS NULL`.
- First admin: `scripts/admin-seed.ts` (service role), run by a developer, refuses if an active SUPER_ADMIN exists.
- An admin account should be a dedicated account, not the person's shop account (decision in 08 §6). If they are the
  same, the admin **must not** act on their own shop: `requireAdmin` callers check
  `target shop's organization ≠ admin's organization` for every KYB, suspend, reveal and notice action
  (403 `own_shop`).
- Disabling an admin: set `disabled_at`, then call Supabase admin `signOut(userId, "global")` if the service key is
  available, so existing sessions end now.

## 4. Session rules

| Rule | Implementation |
| --- | --- |
| Idle timeout 30 min | Client timer signs out; server: `requireAdmin` rejects (401 `session_idle`) when `now − last_seen_at > ADMIN_IDLE_TIMEOUT_MINUTES`, and updates `last_seen_at` otherwise (at most once a minute to limit writes) |
| MFA | If adopted: `supabase.auth.mfa.getAuthenticatorAssuranceLevel()` must be `aal2`, else redirect to an MFA step page. Off in dev |
| Re-auth for high-risk actions (P2+) | Admin manage, broadcast, reinstate: require a fresh sign-in within 10 min (`auth.users.last_sign_in_at`) |
| No caching | `Cache-Control: no-store`, `dynamic = "force-dynamic"` |

## 5. Audit log

### 5.1 What is recorded

Every row: `admin_id`, `user_id`, `admin_role`, `action`, `target_type`, `target_id`, `before`, `after`, `reason`,
`meta`, `request_id`, `ip`, `user_agent`, `created_at`.

- `before` / `after` hold only the fields that changed (e.g. `{status: "PENDING_REVIEW"}` → `{status: "APPROVED"}`),
  never document bytes or full PII.
- IP: use the same source as the existing `endUserIp()` in `src/lib/zerotrust.ts`.
- Written in the same transaction as the action. For reads (DOC_VIEW, PII_REVEAL, EXPORT_RUN) the audit insert
  happens **before** the data is returned; if it fails, the data is not returned.

### 5.2 Action codes

| Code | When |
| --- | --- |
| `ADMIN_ACCESS_DENIED` | A signed-in non-admin hit an admin URL (throttled 1/min/user) |
| `DOC_VIEW` | KYB document opened |
| `DOC_REVIEW` | Document verified or rejected |
| `PII_REVEAL` | NID / MFS / DOB revealed |
| `PII_SEARCH` | Exact NID or MFS search (query stored as SHA-256) |
| `SALES_HISTORY_VIEW` | Parsed transfers of a sales history opened |
| `KYB_CLAIM` / `KYB_RELEASE` | Review claim taken / released |
| `KYB_CHANGES_REQUESTED` | Request changes sent |
| `SHOP_APPROVE` / `SHOP_REJECT` | Shop decision |
| `SHOP_SUSPEND` / `SHOP_REINSTATE` | Suspension |
| `LOAN_SETTLE_NOW` / `LOAN_CANCEL` | Stuck-request tools |
| `RESCHEDULE_REMIND` | Reminder to guarantors |
| `CENTRE_CHIEF_CHANGE` / `GROUP_CHAIR_CHANGE` / `GROUP_MEMBER_REMOVE` | Kendra changes |
| `RECONCILE_RUN` | Ledger check |
| `CRON_RUN_MANUAL` | Manual job run |
| `NOTICE_SEND` / `NOTICE_BROADCAST` | Notices |
| `EXPORT_RUN` | CSV export |
| `ADMIN_ADD` / `ADMIN_ROLE_CHANGE` / `ADMIN_DISABLE` / `ADMIN_ENABLE` | Admin management |

### 5.3 Retention

Keep forever during the competition and pilot. If a retention policy is needed later, archive (never delete) via a
migration-approved job.

## 6. Privacy rules (Bangladesh shop owners' personal data)

| Data | Default view | Who can see more |
| --- | --- | --- |
| NID number | `•••••••4321` | Reveal (SA, RV, SP), audited |
| MFS number | `01•••••789` | Reveal, audited |
| Date of birth | year only + age | Reveal, audited |
| Wallet card number | last 4 | Never full in the panel |
| KYB document images | not loaded until opened | SA, RV; each open audited |
| Sales history (parsed transfers) | file name, dates, row count, `c_sub_bdt` | SA, SP; opening transfers audited |
| `merchant_private_cashflows` | not shown | not exposed in the panel (service-role only by design) |
| Exports | PII masked | no unmasked export |

Don't copy PII into logs (`console.error`), error messages or analytics. When logging a failed admin action, log the
request id and error code only.

## 7. Secure coding checklist (per route)

- [ ] `requireAdmin(<exact action>)` is the first awaited call inside `try`.
- [ ] Every id is checked with `isUuid` (404 on bad id, not 400, to avoid enumeration hints).
- [ ] Body parsed with a schema-like validator in `src/lib/admin/validate.ts`; reason 5–500; bilingual fields where required.
- [ ] Origin check for POST/PATCH.
- [ ] Write in one `$transaction` with the audit row; status-guarded update; 409 on `count === 0`.
- [ ] Response uses explicit `select`; no bytes or unmasked PII unless this is the reveal/document route.
- [ ] `Cache-Control: no-store`.
- [ ] Tests: 401, 404 (non-admin), 403 (wrong role), 400 (bad input), 409 (race), happy path with audit row, rollback when audit insert fails.
- [ ] No money arithmetic in TypeScript beyond summing stored `Decimal`s for display.

## 8. Things that must be reviewed by a second person before merge

- The migration (constraints, trigger, RLS).
- `src/lib/admin/guard.ts` and `src/lib/admin/rbac.ts`.
- The document streaming route (headers).
- The `NEW_SHOP_STATUS` flip and the Supabase "Confirm email" switch.
- Run the repo's `/security-review` skill on the branch before the PR.
