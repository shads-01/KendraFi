# Admin panel (P0) — operations console

Staff console for KYB review, shop suspension and reinstatement, and an audit viewer. Design:
`docs/superpowers/specs/2026-12-15-admin-panel-p0-design.md`. Decision record: `docs/decisions/ADR-0010-admin-panel.md`.

> **Test ledger only.** Every money figure on these pages is a test-ledger value. Nothing here moves real money,
> and no figure here is an empirical or live-market result.

## Pages (five, in P0)

| Page | EN / বাংলা | Gate | Code |
| --- | --- | --- | --- |
| `/admin` | Overview / সারসংক্ষেপ | `dashboard:read` | `src/app/admin/page.tsx`, `src/lib/admin/queries/dashboard.ts` |
| `/admin/kyb`, `/admin/kyb/[shopId]` | KYB review / KYB পর্যালোচনা | `kyb:read` (bytes: `kyb:read_document`) | `src/components/admin/KybWorkspaceClient.tsx` |
| `/admin/shops`, `/admin/shops/[id]` | Shops / দোকান | `shop:read`, one permission per tab | `src/lib/admin/queries/shops.ts` |
| `/admin/audit` | Audit log / অডিট লগ | `audit:read_own` (all rows: `audit:read`) | `src/lib/admin/queries/audit.ts` |
| `/admin/mfa` | Security / নিরাপত্তা | `mfa:manage` (AAL1 allowed) | `src/components/admin/MfaClient.tsx` |

Every page calls `requireAdminPage` on the server. Middleware and the layout are never the gate; the layout only
chooses which links to show.

## Access and sessions

- Platform authority comes only from `platform_admins`, provisioned by `npm run admin:provision` and removed by
  `npm run admin:disable`. Shop and team accounts never gain admin rights.
- Every admin route calls `requireAdmin`. It checks the Supabase JWT subject, the grant, a session row in
  `admin_session_activity`, a 30-minute idle timeout (touched at most once a minute), and AAL2 (enforced unless
  `ADMIN_REQUIRE_MFA=false` in development or test).
- Disabling an admin revokes that user's Supabase sessions (`DELETE FROM auth.sessions`). This needs real-environment
  proof (see Known limits).
- Rate limits (fail closed): reads 120/min, mutations 30/min, reveal 5/min, MFA verify 5/min.

## KYB review (hash-bound)

A decision is bound to the exact bytes the reviewer saw:

1. Opening a document streams it through `/api/admin/shops/:id/documents/:kind`. The `DOC_VIEW` audit row, with the
   document id and SHA-256, is committed **before** the bytes are returned.
2. Verify or reject must send the SHA-256 the reviewer was shown. The server checks it against the current row and
   a matching `DOC_VIEW` row by the same admin, under the profile lock.
3. Approve needs all three documents `VERIFIED` and a `DOC_VIEW` for each current hash.
4. Re-uploading a document resets it to `PENDING_REVIEW` (an approved shop returns to pending; a suspended shop stays
   suspended).

Locks are taken in a fixed order: the profile row first, then documents in kind order. Each write is guarded by
`updateMany`. The notice and the audit row commit in the same transaction as the change.

## Suspension

- `SUSPENDED` blocks new commitments only: new loan requests, bids, auto-bid execution, signatures, guarantee
  acceptance, group creation and invitations, reschedule requests and votes, new fund-cover advances, and disbursement.
- Repayment, repayment of an existing fund advance, cancellation of a pre-disbursement request, savings withdrawal
  under existing rules, and read-only views stay allowed.
- Commitment paths lock the shop profile(s) in id order and recheck `APPROVED` inside the transaction
  (`src/lib/shop-status.ts`), so a suspension committed first is always seen.
- Suspension is `SUPER_ADMIN` or `SUPPORT`. Reinstatement is `SUPER_ADMIN` only and needs all three documents
  `VERIFIED` and a `DOC_VIEW` by the reinstating admin for each current hash.

## Read models

- Money is exact two-decimal text from stored columns or SQL aggregates. The engine is never asked for outstanding,
  arrears, rates or splits. Loan detail shows stored values only.
- Wallet tab: card last four and balance only. Documents and evidence: metadata only, never bytes or parsed content.
- PII (NID, MFS number, date of birth) is masked server-side. Reveal returns one field, after a `PII_REVEAL` row
  (with the reason, not the value) is committed.

## Audit

`admin_audit_log` is append-only (update, delete and truncate are blocked by triggers). Admin rows require request
metadata (request id, IP, user agent). The IP is advisory when the app is not behind Vercel.

## Health

The dashboard checks the risk engine with a signed `/api/kendra/suppliers` call (5 s bound) and the database with
`SELECT 1`. Scheduled jobs are labelled **not instrumented**: there is no job-run table in P0.

## Known limits (P0)

- Some staff-only labels on the shop detail page are English-only. The judge-facing and KYB screens are bilingual.
- Bangla copy in admin notices needs native-speaker review.
- Real-environment proofs still required: Supabase session revocation, real-auth sign-in (E2E), and the migrated
  PostgreSQL suites run against the Docker test database.
- Re-provisioning a disabled staff email is refused (the UNIQUE constraints on `users.email` and
  `platform_admins.user_id`). It needs an owner decision.
- Not in P0: job runs, review-claim locks, global search, NID/MFS search, the wallet CHECK change.
