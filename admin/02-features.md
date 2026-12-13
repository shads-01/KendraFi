# 02 · Admin panel features

Every feature the admin panel needs. Each one has an ID (`F-xx`) used in the other files, a priority (P0–P3, see
[01-overview.md](01-overview.md) §5), the roles allowed, the data it reads, the actions it takes, and acceptance
criteria.

Roles: **SA** = SUPER_ADMIN, **RV** = REVIEWER, **SP** = SUPPORT, **AU** = AUDITOR. "Read" means the screen can be
opened. Actions list who may press the button.

Every action, without exception:
- requires a **reason** (free text, 5–500 chars),
- runs in **one database transaction** together with its audit-log row,
- is **status-guarded** (`updateMany … where status = <expected>`), so a double click or a race does nothing the second time,
- sends the affected shop(s) a **bilingual notification** (`notifications` table) unless stated otherwise.

## Summary table

| ID | Feature | Priority | Read | Actions |
| --- | --- | --- | --- | --- |
| F-01 | Admin sign-in, session and access control | P0 | all | — |
| F-02 | Audit log | P0 | SA, AU (SP, RV: own actions) | none (append-only) |
| F-03 | Overview dashboard | P0 | all | — |
| F-04 | KYB verification queue | P0 | SA, RV, AU | SA, RV |
| F-05 | Document viewer and per-document review | P0 | SA, RV | SA, RV |
| F-06 | Shop directory and shop detail | P0 | all | — |
| F-07 | Suspend / reinstate a shop | P0 | all | SA, SP (suspend), SA (reinstate) |
| F-08 | Loans monitor | P1 | all | — |
| F-09 | Loan detail and timeline | P1 | all | SA, SP |
| F-10 | Stuck-request tools (settle now, cancel pre-disbursement) | P1 | SA, SP | SA, SP |
| F-11 | Defaults and recovery | P1 | all | — |
| F-12 | Reschedule oversight | P1 | all | — |
| F-13 | Kendra centres and groups | P1 | all | SA, SP |
| F-14 | Savings and group fund oversight | P1 | all | — |
| F-15 | Wallet ledger viewer and reconciliation | P1 | SA, SP, AU | SA (run check) |
| F-16 | System health and scheduled jobs | P1 | all | SA (run cron now) |
| F-17 | Supplier registry viewer | P1 | all | — (P3: SA add/verify) |
| F-18 | Notifications: per-shop history and broadcast | P2 | SA, SP | SA, SP |
| F-19 | CSV exports and reports | P2 | SA, AU | SA, AU |
| F-20 | Security intercepts, rate limits and appeals | P2 | SA, AU | — |
| F-21 | Rule tables viewer (rate table, Grameen PROPOSED flags) | P2 | all | — |
| F-22 | Admin user management | P2 | SA | SA |
| F-23 | Global search | P1 | all | — |
| F-24 | Manual wallet adjustment (two-person) | P3 | SA | SA ×2 |
| F-25 | Default write-off | P3 | SA | SA ×2 |
| F-26 | Supplier add / verify / unverify | P3 | SA | SA |
| F-27 | Multi-community management | P3 | SA | SA |

---

## F-01 · Admin sign-in, session and access control — P0

**What:** Admins sign in with the same Supabase Auth as shops (`/login`), but only users listed in the new
`platform_admins` table can use `/admin` and `/api/admin/*`.

- Admin check runs on the **server** for every admin page and route (`requireAdmin(action)`), never only in the UI.
- A non-admin who opens `/admin` gets **404** (not 403), so the panel's existence is not confirmed.
- A disabled admin (`platform_admins.disabled_at` set) is treated as non-admin immediately.
- Session: Supabase session cookie. Admin pages add an **idle timeout of 30 minutes** (client-side sign-out + server
  check of `last_seen_at`; see 07).
- Strongly recommended: Supabase MFA (TOTP) required for admins (`aal2` check). Needs a decision — see 08 §6.
- Header shows the admin's name, role and a red **"Admin mode"** badge so screenshots can't be confused with the shop app.

**Acceptance:** shop OWNER/ADMIN users get 404 on every admin URL; admin routes return 401 when signed out, 404 when
not an admin, 403 when the admin's role lacks the action. Covered by tests.

## F-02 · Audit log — P0

**What:** An append-only table `admin_audit_log` recording every admin action and every sensitive read.

Fields: who (admin user id + role at the time), action code (e.g. `SHOP_APPROVE`), target type + id, `before` and
`after` JSON (only the fields that changed), reason, request id, IP, user agent, time.

- Written **in the same transaction** as the change it records. If the audit insert fails, the action fails.
- Sensitive reads are logged too: opening a KYB document, viewing a shop's sales history / private cash flow,
  running an export (`DOC_VIEW`, `SALES_HISTORY_VIEW`, `EXPORT_RUN`).
- No UPDATE or DELETE is ever allowed on this table (DB trigger rejects them, see 06).
- Screen: filterable list (admin, action, target, date range), click a row to see the before/after diff.

**Acceptance:** every action route in this file has a test proving an audit row is written with the right fields,
and a test proving the action rolls back if the audit insert throws.

## F-03 · Overview dashboard — P0

**What:** The landing page at `/admin`. Read-only tiles and short lists, refreshed on load (no realtime needed).

Tiles (each links to the filtered list behind it):
| Tile | Source |
| --- | --- |
| Shops waiting for review | `shop_profiles where status = 'PENDING_REVIEW'` + oldest waiting age |
| Documents waiting | `kyb_documents where status = 'PENDING_REVIEW'` |
| Shops by status | APPROVED / REJECTED / SUSPENDED counts |
| Loans by status | `loan_requests` grouped by status |
| Money out on loan (test ledger) | sum of `loan_disbursements.amount_bdt` for DISBURSED loans minus repaid; label "Test ledger" |
| Overdue / in grace | DISBURSED loans past due date; past `grace_ends_at` |
| Defaults this month | `loan_requests where status = 'DEFAULTED'` + shortfall total from the DEFAULTED event payload |
| Open reschedule votes | `loan_reschedules where status = 'PENDING'` |
| Group fund total / advances outstanding | `group_funds.balance_bdt`, `group_fund_advances` (amount − repaid) |
| System health | risk engine reachable, last cron run, DB reachable (from F-16) |

Plus: "Needs attention" list (oldest 10 items across: waiting shops, stuck requests, expiring reschedule votes,
loans in grace) and "Recent admin actions" (last 10 audit rows).

**Acceptance:** every number matches a direct SQL count in a test fixture; money is shown with `taka()` from `src/lib/format.ts` and the
"Test ledger" tag; nothing on this page can change data.

## F-04 · KYB verification queue — P0

**What:** The list of shops waiting for review, oldest first. This is the feature that lets auto-approval be turned off.

Columns: shop name, owner name, community, signed-up date, waiting time, documents (3 chips: TRADE_LICENCE,
NID_FRONT, NID_BACK with their status), re-upload flag (a document changed after a previous rejection).

Filters: status (PENDING_REVIEW default, REJECTED, APPROVED), community, "has all 3 documents", date range.

Actions (SA, RV), on the shop detail review screen:
- **Approve shop** — allowed only when all three documents are VERIFIED. Sets `shop_profiles.status = 'APPROVED'`,
  `reviewed_at`, `review_note`. Notification `SHOP_APPROVED`.
- **Reject shop** — reason required and shown to the shop. Sets `REJECTED`. Notification `SHOP_REJECTED` with the reason.
- **Request changes** — keeps `PENDING_REVIEW`, rejects one or more documents with notes, notification
  `KYB_CHANGES_REQUESTED`. When the shop re-uploads, the document goes back to PENDING_REVIEW (existing behaviour in
  `src/app/api/profile/documents/route.ts`) and the shop rises in the queue again.
- **Claim** (optional, recommended): the reviewer claims a shop so two reviewers don't work on it at once
  (`shop_profiles` gets no new column; use `admin_review_claims` with a 30-minute expiry, see 06).

Checks shown next to the documents (read-only helpers for the reviewer, no automatic decisions):
- NID number is unique (already enforced by DB `@unique`).
- Owner's age from `date_of_birth` (must be 18+).
- MFS number format (Bangladesh 01XXXXXXXXX).
- Duplicate signals: same MFS number or same trade licence number on another shop.

**Acceptance:** a shop can't be approved with any document not VERIFIED (server check, 409 `documents_not_verified`);
reject without reason → 400; double approve → second call returns 409 `already_decided`, one audit row only.

## F-05 · Document viewer and per-document review — P0

**What:** Shows a KYB document (image or PDF) from `kyb_documents.data` (bytes in Postgres today), with its file
name, size, SHA-256 and upload time.

- Served by an admin-only route that streams the bytes with the stored `mime_type`, `Content-Disposition: inline`,
  `Cache-Control: no-store`, and `X-Content-Type-Options: nosniff`. Never a public URL.
- Every open writes an audit row `DOC_VIEW`.
- Zoom, rotate (client-side CSS transform only), side-by-side NID front and back.
- Per document: **Verify** or **Reject** with a note. Sets `kyb_documents.status`, `review_note`, `reviewed_at`.
- Only image/png, image/jpeg, image/webp and application/pdf are rendered; anything else is offered as a download
  with a warning (upload validation already restricts types; this is defence in depth).

**Acceptance:** documents from another shop can't be fetched by guessing ids without admin rights (404); the
response headers above are set (test).

## F-06 · Shop directory and shop detail — P0

**Directory:** searchable, paginated (50 per page, cursor-based) list of all shops. Columns: shop name, owner,
community, status, signed up, wallet balance (test ledger), active loans count, group name, last activity.
Filters: status, community, in a group / not, has an active loan, has a default.

**Detail page** (`/admin/shops/[id]`), tabs:
| Tab | Content | Source |
| --- | --- | --- |
| Profile | All profile fields, status history (from audit log), review notes | `shop_profiles`, `admin_audit_log` |
| Documents | The 3 KYB docs with review (F-05) | `kyb_documents` |
| Team | Users of the organization and their shop-team roles | `users`, `organizations` |
| Wallet | Balance, card number (masked: last 4), entries list | `wallets`, `wallet_entries` |
| Loans | As borrower and as guarantor, with status | `loan_requests`, `guarantee_bids`, `loan_consents` |
| Group & savings | Group, role, savings balance, fund advances | `group_members`, `savings_accounts`, `group_fund_advances` |
| Evidence | Sales history files (metadata only by default; opening the parsed transfers is logged), invoices, request documents | `shop_sales_histories`, `invoice_documents`, `request_documents` |
| Notifications | What the shop has been told, read/unread | `notifications` |
| Activity | Audit rows targeting this shop | `admin_audit_log` |

Sensitive fields (NID number, MFS number, date of birth) are **masked** by default (`•••••1234`); "Reveal" is a
click that writes an audit row `PII_REVEAL`. AUDITOR can't reveal.

**Acceptance:** list paging is stable under inserts (cursor on `created_at, id`); masked fields never appear unmasked
in the HTML/JSON unless revealed.

## F-07 · Suspend / reinstate a shop — P0

**What:** Stops a shop from starting new activity without destroying anything.

- Needs a new status value `SUSPENDED` in the `shop_profiles_status_check` constraint (migration, see 06).
- Effect: every existing guard that checks `shop.status !== "APPROVED"` already blocks a non-approved shop from
  creating loan requests (`src/lib/loan-requests.ts`), creating groups (`src/lib/kendra-groups.ts`) and passing
  disbursement gate 9 "All shops still approved" (`src/lib/loan-settlement.ts`). So suspension works with no change
  to those libs. **Repayment must still work** for a suspended borrower — verify `repay()` does not check status
  (it doesn't today) and add a test.
- Suspend: SA or SP, reason required, notification `SHOP_SUSPENDED`.
- Reinstate: SA only, back to `APPROVED`, notification `SHOP_REINSTATED`.
- Shown as a warning banner on the shop detail page, and the shop sees its status on its profile page
  (`src/lib/shop-gate.ts` → `ownShopStatus()` already returns `status` and `reviewNote`).

**Acceptance:** suspended shop can still repay; can't request, bid or be disbursed to; the guards return their
existing `SHOP_VERIFICATION_PENDING` error (consider a clearer `SHOP_SUSPENDED` code — open question in 08).

## F-08 · Loans monitor — P1

**What:** Table of all `loan_requests`. Columns: short id, borrower, amount, tenor, status, round, round deadline,
guarantors (count accepted), total rate, disbursed date, due date, paid so far, days overdue.

Filters: status (multi), community, borrower, date range, "overdue", "in grace", "stuck" (see F-10 definition),
amount range. Sort by any column. Saved filter chips for: Live bidding, Agreed not paid out, Repaying, Overdue, Defaulted.

**Acceptance:** all values come from the stored rows and the engine's stored results (`clearing`, event payloads);
the panel never recalculates interest, splits or arrears itself. Where a live figure is needed (arrears today), call
the existing lib function that already asks the engine (e.g. `settlementView` in `src/lib/loan-settlement.ts`).

## F-09 · Loan detail and timeline — P1

**What:** One loan, everything about it, read-only:
- Header: borrower, amount, status chip, terms hash, test-ledger tag.
- **Timeline** from `bid_events` (append-only): invites, bids per round, clearing, consents, disbursement, every
  repayment, reschedule events, default — with actor and time.
- Guarantors: invited / accepted share and rate, consent time, auto-bid rule if any.
- Clearing result (`loan_requests.clearing` JSON) rendered as a table.
- Disbursement: supplier, payee wallet (EIP-55), the 10 gates and their results (`loan_disbursements.gates`), receipt hash.
- Repayment plan and repayments (`loan_repayments`), who paid (borrower or group fund).
- Default settlement (from the DEFAULTED event `payload.settlement`): each guarantor's call, collected, shortfall,
  fine. Mark `demo: true` events clearly as **"Demo default (simulated)"**.
- Reschedule requests and votes.
- Raw JSON toggle for engineers.

## F-10 · Stuck-request tools — P1

A request is **stuck** when its clock has run out but its status hasn't moved: exactly the rows `dueWhere()` in
`src/lib/loan-requests.ts` returns, older than 10 minutes (the cron should have handled them).

Actions (SA, SP), each with a reason and an audit row:
- **Settle now** — calls the existing idempotent `settleIfDue(id)`. Safe to press any number of times.
- **Cancel request** — only for INVITING / BIDDING / LOCKED, the same states the borrower can cancel from (never
  AGREED or later: by then every party has signed, and cancelling would need its own ADR). The borrower's cancel is
  inline in `src/app/api/loan-requests/[id]/route.ts` (`action: "cancel"`); **move it into a shared
  `cancelRequest(id, actor)` in `src/lib/loan-requests.ts`** and call it from both routes, so the logic exists once:
  status-guarded update to CANCELLED, pending guarantee requests → CANCELLED, event `CANCELLED` with actor `ADMIN`.
  Notifies the borrower and every invited guarantor.

Never offered: un-cancel, re-open, change amount, change terms, force DISBURSED/REPAID/DEFAULTED.

## F-11 · Defaults and recovery — P1

**What:** List of DEFAULTED loans with: borrower, amount, date, total called from guarantors, collected, shortfall,
fine, whether it was a demo default. Totals at the top. Detail links to F-09.

Per guarantor view: how much each shop has paid for others' defaults (from `wallet_entries` kind `GUARANTEE_CALL`)
— useful to spot shops at risk. Borrowers blocked from new loans after default (`loan_ceiling.blocked`) are listed.

Read-only in P1. Write-off is F-25 (P3).

## F-12 · Reschedule oversight — P1

**What:** `loan_reschedules` list: loan, borrower, extra days, reason, status (PENDING / APPROVED / REJECTED /
EXPIRED), vote deadline, votes so far (yes / no / waiting per guarantor). Filter "expiring in 12 hours".

Read-only: the decision belongs to the guarantors. Support may **send a reminder** notification to guarantors who
haven't voted (uses F-18 single-shop notice; audit row `RESCHEDULE_REMIND`).

## F-13 · Kendra centres and groups — P1

**What:** Centres (one per community), their groups, members, chairs, status (FORMING / ACTIVE), meetings and
attendance rate.

Actions:
- **Change centre chief** (SA, SP) — pick an ACTIVE group chair in that centre. Updates `kendra_centres.chief_profile_id`.
  Notifies old and new chief. (Today the chief is set automatically to the first group's chair and can't be changed.)
- **Change group chair** (SA) — only to an ACTIVE member of the same group, and only if that member has no open
  invite elsewhere. Notifies the group.
- **Remove a member** (SA) — sets the membership to `LEFT`. **Refused** while the member is a borrower or guarantor on a
  DISBURSED loan of the group, or has an unpaid fund advance (409). If the group drops below the minimum active members
  it stays ACTIVE (existing loans keep their guarantors) but can't take new loans until refilled — show a warning.
  (Leaving a group is not built for shops yet; this admin path is the only way.)

Never: move fund money, change savings balances, add a member without that shop accepting an invite.

## F-14 · Savings and group fund oversight — P1

**What:** Per group: fund balance, deposits this month, advances (amount, repaid, outstanding, age). Per shop:
personal savings balance and entries (`savings_entries`). Flags: advance outstanding > 30 days; member with no
deposit in the last 4 weeks (Grameen weekly minimum from the rate table `grameen.savings.weekly_min_bdt`).

Read-only. Reminders go through F-18.

## F-15 · Wallet ledger viewer and reconciliation — P1

**What:**
- Search all `wallet_entries`: by shop, kind (TOPUP, CASHOUT, TRANSFER_IN/OUT, LOAN_IN, SUPPLIER_OUT, REPAY_OUT,
  FEE_IN, GUARANTEE_CALL, FINE_OUT, FINE_IN, SAVINGS_OUT, SAVINGS_IN, FUND_REPAY_OUT), direction, amount range,
  date, reference / idempotency key.
- **Reconciliation check** (SA presses "Run check"): for every wallet, the last entry's `balance_after_bdt` equals
  `wallets.balance_bdt`, and the IN − OUT sum equals the balance; for every group fund and savings account, same check
  on `savings_entries`; for every loan, sum of `loan_repayments` = repaid figure in the view. Results list mismatches
  only. Read-only: it reports, it doesn't fix. Audit row `RECONCILE_RUN` with the summary.
- Totals: all money in the test ledger, by kind, by day (simple table; chart optional).

Every amount carries the **Test ledger** tag. Card numbers show last 4 only.

## F-16 · System health and scheduled jobs — P1

**What:**
- Risk engine: calls the existing `/api/health` (Next) and a signed ping to FastAPI through `callPythonBackend`;
  shows reachable / unreachable and the round-trip time. An HMAC 401 is shown as **"Signing secret mismatch"** — this
  is a real, known failure mode (the FastAPI secret in `.env` differs from Next's in `.env.local` locally).
- Database: simple `select 1` time.
- Cron: last run time, rows checked, failures. Needs a small new table `job_runs` written by
  `src/app/api/cron/close-rounds/route.ts` (see 06).
- **Run cron now** (SA): runs the same code as the cron route in-process (not by calling the URL with the secret),
  audit row `CRON_RUN_MANUAL`.
- Feature flags shown read-only: `DEMO_AUTOPILOT`, invoice AI reader on/off, environment (development / production).
  Values are booleans only — **never display secrets or env values that hold keys**.

## F-17 · Supplier registry viewer — P1

**What:** The KYB-registered suppliers a loan can pay (`kyb_supplier_registry`, served by the Python backend at
`/api/kendra/suppliers`). Columns: supplier id, company name, category, wallet address (EIP-55), verified flag, and
how many loans paid them / total amount (test ledger).

Read-only in P1. Add / verify / unverify is F-26 (P3) because a supplier's wallet receives loan money.

## F-18 · Notifications: per-shop history and broadcast — P2

- Per shop: list of notifications (kind, title, read/unread, time) — already in F-06.
- **Send notice to one shop** (SA, SP): bilingual title + body, both languages required. Kind `ADMIN_NOTICE`.
- **Broadcast** (SA): to all APPROVED shops in a community, or to all members of a group. Preview with recipient count
  first; confirm step; batched `createMany`. Kind `ADMIN_BROADCAST`. One audit row with the recipient count and text.
- Limits: title ≤ 80 chars, body ≤ 600 chars, both languages; no HTML (rendered as plain text).

## F-19 · CSV exports and reports — P2

Exports (SA, AU): shops (masked PII), loans, defaults, wallet entries, audit log, reschedules, groups. Filtered by
date range. Streamed CSV, UTF-8 with BOM (so Bangla opens in Excel), header row, ISO dates, amounts as plain decimals.
Each export writes `EXPORT_RUN` with the filters and row count. Hard cap 50,000 rows per export.

Reports page (read-only): monthly summary — new shops, approval rate and median review time, loans requested /
agreed / disbursed / repaid / defaulted, repayment-on-time rate, default shortfall, savings growth. Every figure is a
count or a sum of stored values; ratios are shown with their numerator and denominator.

## F-20 · Security intercepts, rate limits and appeals — P2

Read-only views of existing tables:
- `zero_trust_security_intercepts` — blocked attempts (attack type, reason, organization, IP, time).
- `api_rate_limit_buckets` — who is being throttled.
- `merchant_appeals` + endorsements — the AI-agent demo's appeal flow (status, endorsements, reviewer notes).
- Admin sign-in history and failed admin access attempts (404s logged by `requireAdmin`, see 07).

## F-21 · Rule tables viewer — P2

Read-only render of `docs/superpowers/contracts/rate-table-v1.2.json` (and the contract pack version), section by
section, with each rule's `meaning` text. Sections marked `status: PROPOSED` (the whole `grameen` section today, and
the 2% default fine) get a **"Proposed — awaiting coordinator sign-off"** badge. No edit button. Show the git file
path so people know where changes happen.

## F-22 · Admin user management — P2

SA only: list admins, add an admin (by email of an existing user account), change role, disable (sets
`disabled_at`; never delete). Rules: can't disable or demote yourself; there must always be at least one active SA
(server check, 409 `last_super_admin`). Until this UI exists, the first SA is created by a seed script (see 08).

## F-23 · Global search — P1

One search box in the top bar: shop name, owner name, MFS number (exact), NID (exact, logged as PII search), loan id
prefix, card number last 4, supplier id. Results grouped by type, max 5 each, link to detail pages.

## F-24 · Manual wallet adjustment (two-person) — P3, needs an ADR

Corrects a wallet with a **new** entry (kinds `ADMIN_ADJUST_IN` / `ADMIN_ADJUST_OUT`, test ledger only). One SA
proposes (amount, reason, evidence), a **different** SA approves within 24 h; only then is the entry posted through
the existing `post()` in `src/lib/wallet.ts` (so the balance can't go negative). Never edits existing rows.

## F-25 · Default write-off — P3, needs an ADR

Marks a defaulted loan's shortfall as written off for reporting. Adds an event; does not change wallets, does not
unblock the borrower's loan ceiling. Two-person rule.

## F-26 · Supplier add / verify / unverify — P3

Manage `kyb_supplier_registry` through a new signed FastAPI endpoint. Wallet addresses must be EIP-55 checksummed
(CLAUDE.md rule). Unverifying a supplier blocks future disbursements to it (gate check), not past ones.

## F-27 · Multi-community management — P3

Today `shop_profiles.community` is limited to `KARWAN_BAZAR` by a DB CHECK. Adding communities needs a migration and
a product decision. The panel would list communities, their centre, and onboarding status.

---

## Features deliberately **not** in the panel

- Editing rates, fines, ceilings, group sizes or any rule value (frozen pack; change in git).
- Creating or editing loans, bids, consents or repayments for a shop.
- Real (non-test) money movement of any kind.
- Chat with shops (notifications are one-way; replies happen offline).
- Deleting anything.
