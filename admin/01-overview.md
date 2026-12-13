# 01 · Admin panel overview

## 1. Why the panel is needed

KendraFi lets small shops in a market (today only Karwan Bazar) borrow money backed by their neighbours. Shops sign
up, upload KYB documents, form Grameen-style groups, request loans, bid as guarantors, get paid to a supplier, repay,
save, and sometimes default. All of that runs on its own, but several things need a human operator:

1. **Nobody verifies shops today.** Because there is no reviewer, every new shop is approved the moment it signs up
   (`NEW_SHOP_STATUS = "APPROVED"` in `src/lib/shop-create.ts`, marked as a `shortcut:`). Supabase "Confirm email"
   is also meant to be off. KYB documents (trade licence, NID front and back) are stored with status
   `PENDING_REVIEW`, and the code comments say "only an admin review marks it VERIFIED" — but no admin exists.
   **The panel's first job is to make real verification possible**, so the shortcut can be turned off.
2. **Nobody can see the whole system.** Each shop sees only its own loans. No screen shows all loans, all defaults,
   stuck requests, total money on the test ledger, or whether the risk engine and the cron job are healthy.
3. **Nobody can fix a stuck case.** If a request hangs (an engine outage, a missed cron run), there is no safe,
   logged way to nudge it along.
4. **Grameen roles need an operator.** The Kendra centre chief is set automatically, and there is no way to change
   it, suspend a group, or follow up on unpaid fund advances.
5. **Judges and auditors need evidence.** An append-only record of who did what, and exports, help prove the system
   behaves as claimed.

## 2. Who uses it

| Persona | Platform role (new) | What they do daily |
| --- | --- | --- |
| Operations lead / founder | `SUPER_ADMIN` | Everything, plus managing other admins and system settings |
| KYB reviewer (field officer) | `REVIEWER` | Works the verification queue: opens documents, approves or rejects shops |
| Support / loan officer | `SUPPORT` | Looks up a shop or a loan, reads timelines, nudges stuck requests, sends notices |
| Auditor / judge (read-only) | `AUDITOR` | Reads dashboards, ledgers and the audit log, exports CSV; changes nothing |

These are **platform** roles. They are not the same thing as the existing `OWNER / ADMIN / MEMBER / VIEWER` roles in
`src/lib/rbac.ts` — those control what a person can do *inside their own shop's team*. A shop's "ADMIN" must never
get into the admin panel. See [05-architecture.md](05-architecture.md) §3.

## 3. Goals

- Turn on real shop verification (PENDING_REVIEW → APPROVED / REJECTED) with per-document review.
- Give one place to see every shop, loan, default, group, wallet and system health signal.
- Let operators take a **small, fixed set of safe actions**, each needing a written reason and each recorded in an
  append-only audit log.
- Keep shops informed: every admin action that affects a shop sends it a bilingual notification.
- Read-only by default. Most screens only show data.

## 4. Non-goals (what the panel must never do)

| Never | Why |
| --- | --- |
| Edit a wallet balance or a ledger row directly | Wallet entries are append-only; balances come from them. Corrections, if ever needed, are new entries (phase 3, two-person rule). |
| Compute or override money (rates, splits, fines, ceilings) | Zero-LLM-math / single maths source rule: `api/core/risk_engine.py` only. |
| Edit the rate tables or contract pack | They are frozen; only the integration coordinator changes them, in git. The panel shows them read-only. |
| Move a loan backwards (e.g. DEFAULTED → DISBURSED) or mark it repaid | Breaks the event log and the guarantors' settlement. |
| Bid, sign or consent on a shop's behalf | Consent must come from the shop itself. |
| See or export private cash-flow data beyond what review needs | `merchant_private_cashflows` and sales histories are private; access is logged and limited (see 07). |
| Present test-ledger money as real money | Every money figure carries the "Test ledger" tag. |
| Delete shops, loans or documents | Use status changes (REJECTED, SUSPENDED). Deletion destroys evidence. |

## 5. Scope by phase

| Phase | Contents | Unblocks |
| --- | --- | --- |
| **P0 — must have** | Admin sign-in and roles, audit log, overview dashboard, KYB verification queue, shop directory and detail, shop suspend/reinstate, notification to shop on every decision | Turning off auto-approval |
| **P1 — should have** | Loans monitor and timeline, defaults and recovery view, reschedules, Kendra groups and centres (change chief), savings and fund advances, wallet ledger viewer and reconciliation, system health and the "run cron now" button, supplier registry viewer | Day-to-day operations |
| **P2 — nice to have** | Broadcast notices, CSV exports, security intercepts and appeals viewer, rate-table viewer, admin user management UI, reports | Audits, judges |
| **P3 — later, needs an ADR** | Manual wallet adjustment with two-person approval, writing off a default, supplier add/verify, multi-community support | Real money pilots |

Full detail per feature: [02-features.md](02-features.md).

## 6. What "done" looks like for P0

1. A `SUPER_ADMIN` signs in and lands on `/admin`. A normal shop user who opens `/admin` gets a 404.
2. `NEW_SHOP_STATUS` is changed back to `"PENDING_REVIEW"`, and new shops wait in the queue.
3. A reviewer opens a waiting shop, views the three documents, marks each VERIFIED or REJECTED with a note, then
   approves or rejects the shop.
4. The shop gets a bilingual notification and its status changes on its profile page.
5. The decision appears in the audit log with who, when, what changed and why.
6. Lint, typecheck and all tests pass.

## 7. Glossary

| Term | Meaning |
| --- | --- |
| Shop / shop profile | One business on KendraFi (`shop_profiles`). Belongs to one organization (`organizations`). |
| KYB | Know Your Business: trade licence + NID front + NID back (`kyb_documents`). |
| Kendra / centre | The market's weekly-meeting centre (`kendra_centres`), one per community. |
| Group | 3–5 shops who guarantee each other (`kendra_groups`, `group_members`), led by a chair. |
| Loan request | A shop asking for money (`loan_requests`). Status: INVITING → BIDDING → LOCKED → AGREED → DISBURSED → REPAID / DEFAULTED, or NO_DEAL / CANCELLED / EXPIRED. |
| Clearing | The engine's result of the guarantor bidding (who covers what share at what rate). |
| Test ledger | `SANDBOX_LEDGER`: valueless test money held in `wallets` / `wallet_entries`. |
| Risk engine | The FastAPI service (`api/`) that does all maths; called over HMAC-signed requests. |
