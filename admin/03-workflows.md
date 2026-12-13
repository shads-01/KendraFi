# 03 · Feature workflows

How each admin feature works step by step: who does what, which server function runs, which rows change, what the
shop sees. Feature IDs (`F-xx`) refer to [02-features.md](02-features.md).

Every write workflow below has the same server skeleton:

```text
route handler
  1. requireAdmin(action)            → 401 signed out · 404 not an admin · 403 role lacks the action
  2. validate input (ids are UUIDs, reason 5–500 chars, enums, lengths) → 400 on bad input
  3. prisma.$transaction(async tx => {
       a. load the target row (FOR UPDATE where the state matters)
       b. status-guarded update: updateMany({ where: { id, status: <expected> } }) → count 0 ⇒ 409
       c. side effects (notification rows, bid_events row …)
       d. admin_audit_log insert (before, after, reason)   ← same tx: no audit, no change
     })
  4. return the fresh view of the target
```

---

## W-01 · Admin sign-in and access (F-01)

```mermaid
sequenceDiagram
    actor A as Admin
    participant B as Browser
    participant MW as middleware.ts
    participant P as /admin page (server)
    participant G as requireAdmin()
    participant DB as Postgres

    A->>B: open /admin
    B->>MW: GET /admin
    MW-->>B: no session → 302 /login?next=/admin
    A->>B: sign in (Supabase email + password, MFA if enabled)
    B->>P: GET /admin (session cookie)
    P->>G: requireAdmin("dashboard:read")
    G->>DB: users by auth_user_id → platform_admins where user_id and disabled_at is null
    alt not an admin / disabled
        G-->>P: AdminError 404
        P-->>B: notFound() — same page as any missing URL
    else admin
        G->>DB: update last_seen_at
        G-->>P: { user, adminRole }
        P-->>B: render dashboard
    end
```

Notes:
- `middleware.ts` only checks "signed in". The **admin** check is always in the server page/route (`requireAdmin`).
- Idle 30 min → the client signs out and redirects to `/login?next=/admin`; the server also refuses if
  `last_seen_at` is older than 30 min (see 07 §4).
- A failed admin check is logged to `admin_access_denied` style audit rows (action `ADMIN_ACCESS_DENIED`, no target),
  rate-limited to one row per user per minute.

---

## W-02 · KYB review: from sign-up to approved shop (F-04, F-05)

Prerequisite: `NEW_SHOP_STATUS` in `src/lib/shop-create.ts` is set back to `"PENDING_REVIEW"` (P0 launch step) and
Supabase "Confirm email" is turned back on.

```mermaid
stateDiagram-v2
    [*] --> PENDING_REVIEW: shop signs up + uploads 3 docs
    PENDING_REVIEW --> PENDING_REVIEW: reviewer rejects a document (changes requested)<br/>shop re-uploads → doc back to PENDING_REVIEW
    PENDING_REVIEW --> APPROVED: all 3 docs VERIFIED + reviewer approves
    PENDING_REVIEW --> REJECTED: reviewer rejects shop (reason shown to shop)
    REJECTED --> PENDING_REVIEW: shop re-uploads a document (re-review)
    APPROVED --> SUSPENDED: admin suspends (W-04)
    SUSPENDED --> APPROVED: super admin reinstates
```

```mermaid
sequenceDiagram
    actor R as Reviewer
    participant UI as /admin/kyb/[shopId]
    participant API as /api/admin/shops/[id]/...
    participant DB as Postgres
    actor S as Shop

    R->>UI: open the oldest waiting shop
    UI->>API: POST /claim
    API->>DB: insert admin_review_claims (expires in 30 min) — 409 if someone else holds it
    loop each of TRADE_LICENCE, NID_FRONT, NID_BACK
        UI->>API: GET /documents/[kind] (stream bytes)
        API->>DB: audit DOC_VIEW
        R->>UI: Verify or Reject (+ note)
        UI->>API: POST /documents/[kind]/review {decision, note}
        API->>DB: kyb_documents.status = VERIFIED|REJECTED where status = PENDING_REVIEW · audit DOC_REVIEW
    end
    alt any document REJECTED
        R->>UI: "Request changes"
        UI->>API: POST /request-changes {reason}
        API->>DB: notification KYB_CHANGES_REQUESTED (lists the rejected docs + notes) · audit
        DB-->>S: bell shows "Please re-upload your NID back"
    else all VERIFIED
        R->>UI: "Approve shop"
        UI->>API: POST /approve {reason}
        API->>DB: check all 3 docs VERIFIED (else 409 documents_not_verified)
        API->>DB: shop_profiles.status = APPROVED where status = PENDING_REVIEW · reviewed_at · review_note
        API->>DB: notification SHOP_APPROVED · audit SHOP_APPROVE · release claim
        DB-->>S: can now request money, join groups, guarantee
    end
```

Reject the whole shop (fraud, wrong person, out of area): `POST /reject {reason}` → `REJECTED`, notification
`SHOP_REJECTED` with the reason, audit `SHOP_REJECT`. A rejected shop that re-uploads goes back to PENDING_REVIEW
**only** if product decides so (open question 08 §6); the default proposal is yes, so honest mistakes can be fixed.

Bilingual notification texts (put them in one constants file, `src/lib/admin/notices.ts`):

| Kind | English | Bangla |
| --- | --- | --- |
| SHOP_APPROVED | Your shop is verified. You can now request money and back your neighbours. | আপনার দোকান যাচাই হয়েছে। এখন আপনি টাকা চাইতে ও প্রতিবেশীদের জামিন দিতে পারবেন। |
| KYB_CHANGES_REQUESTED | Please re-upload: {docs}. Note: {note} | অনুগ্রহ করে আবার আপলোড করুন: {docs}। মন্তব্য: {note} |
| SHOP_REJECTED | Your shop could not be verified. Reason: {reason} | আপনার দোকান যাচাই করা যায়নি। কারণ: {reason} |
| SHOP_SUSPENDED | Your shop is paused. You can still repay loans. Reason: {reason} | আপনার দোকান সাময়িক বন্ধ। আপনি কিস্তি দিতে পারবেন। কারণ: {reason} |
| SHOP_REINSTATED | Your shop is active again. | আপনার দোকান আবার চালু হয়েছে। |

(Have a native Bangla speaker check every string before release.)

---

## W-03 · Shop lookup (F-06, F-23)

```mermaid
flowchart LR
    Q["Search box: name / MFS / NID / loan id / card last 4"] --> S["GET /api/admin/search?q="]
    S --> R{"Result type"}
    R -->|shop| D["/admin/shops/id"]
    R -->|loan| L["/admin/loans/id"]
    R -->|supplier| SU["/admin/suppliers"]
    D --> T["Tabs: Profile · Documents · Team · Wallet · Loans · Group & savings · Evidence · Notifications · Activity"]
    T -->|click Reveal on NID / MFS / DOB| PR["POST /api/admin/shops/id/reveal → audit PII_REVEAL → returns the one field"]
```

- An exact NID or MFS search writes audit `PII_SEARCH` (the query text is stored hashed, not in plain text).
- Wallet, loans and savings tabs reuse existing view functions where possible (e.g. wallet list from
  `src/lib/wallet.ts`, loan views from `src/lib/loan-settlement.ts`) called with the **target** shop id, not the
  admin's — see 05 §5 on how to call shop-scoped libs safely.

---

## W-04 · Suspend and reinstate (F-07)

```mermaid
sequenceDiagram
    actor A as Support / Super admin
    participant API as POST /api/admin/shops/[id]/suspend
    participant DB as Postgres
    actor S as Shop

    A->>API: {reason}
    API->>DB: shop_profiles.status = SUSPENDED where status = APPROVED (else 409)
    API->>DB: notification SHOP_SUSPENDED · audit SHOP_SUSPEND (before: APPROVED, after: SUSPENDED)
    Note over S: existing guards now block: new loan request,<br/>create/join group, bids, disbursement gate 9.<br/>Repayment, savings withdrawal rules unchanged.
    A->>API: later, super admin: POST /reinstate {reason}
    API->>DB: status = APPROVED where status = SUSPENDED · notification SHOP_REINSTATED · audit
```

What happens to a suspended shop's live items (no automatic changes — the panel shows a warning list instead):

| Item | What happens |
| --- | --- |
| Its own request in INVITING/BIDDING/LOCKED | Continues; disbursement will fail gate 9. Admin may cancel it (W-06). |
| Its own DISBURSED loan | Keeps running; it can and should repay. |
| Its bids as a guarantor on others' requests | Stay; the other loan's disbursement fails gate 9 while it is suspended. Shown on the warning list so support can contact the borrower. |
| Its group | Stays a member. Chair role stays unless changed (W-07). |

---

## W-05 · Loan monitoring (F-08, F-09, F-11, F-12)

```mermaid
flowchart TD
    M["/admin/loans list"] -->|filter chips| F{"Status"}
    F --> B["Live bidding: INVITING · BIDDING · LOCKED"]
    F --> AG["AGREED, not paid out"]
    F --> RP["Repaying: DISBURSED"]
    F --> OD["Overdue / in grace"]
    F --> DF["DEFAULTED"]
    F --> ST["Stuck: dueWhere() rows older than 10 min"]
    M --> D["/admin/loans/id"]
    D --> TL["Timeline from bid_events"]
    D --> CL["Clearing table"]
    D --> DS["Disbursement + 10 gates"]
    D --> RE["Repayments + plan"]
    D --> RS["Reschedule votes"]
    D --> DE["Default settlement: called / collected / shortfall / fine · demo badge"]
```

Loan lifecycle the admin is watching (existing, from ADR-0008/0009 — admins don't change it):

```mermaid
stateDiagram-v2
    [*] --> INVITING
    INVITING --> BIDDING: guarantors accept / borrower opens
    INVITING --> EXPIRED: invite window ends
    BIDDING --> LOCKED: clearing succeeds
    BIDDING --> NO_DEAL: not enough cover after 3 rounds
    LOCKED --> AGREED: everyone signs
    LOCKED --> EXPIRED: consent window ends
    AGREED --> DISBURSED: 10 gates pass, supplier paid (test ledger)
    DISBURSED --> REPAID: fully repaid
    DISBURSED --> DEFAULTED: past grace, no reschedule vote open
    INVITING --> CANCELLED: borrower or admin cancels
    BIDDING --> CANCELLED
    LOCKED --> CANCELLED
```

---

## W-06 · Fixing a stuck request (F-10)

```mermaid
sequenceDiagram
    actor A as Support
    participant UI as Loan detail
    participant API as /api/admin/loans/[id]
    participant L as src/lib/loan-requests.ts
    participant DB as Postgres

    UI-->>A: banner "Clock ran out 2 h ago, status still BIDDING"
    alt Settle now
        A->>API: POST {action:"settle", reason}
        API->>L: settleIfDue(id)  (idempotent, status-guarded)
        L->>DB: closes the round / expires / defaults as the rules say
        API->>DB: audit LOAN_SETTLE_NOW (before status, after status)
    else Cancel (INVITING/BIDDING/LOCKED only)
        A->>API: POST {action:"cancel", reason}
        API->>L: cancelRequest(id, {actor:"ADMIN"})  (shared with borrower cancel)
        L->>DB: status CANCELLED where status in (...) · pending invites CANCELLED · bid_events CANCELLED (actor_kind ADMIN)
        API->>DB: notifications to borrower + invited guarantors · audit LOAN_CANCEL
    end
```

If **Settle now** keeps failing, the panel shows the engine error. The usual cause is the risk engine being down or the
HMAC secret mismatch (W-09 shows it).

---

## W-07 · Kendra centre and group changes (F-13)

```mermaid
flowchart TD
    C["/admin/kendra"] --> CE["Centre: chief, groups, meetings"]
    CE -->|Change chief| CC{"New chief is an ACTIVE chair<br/>of a group in this centre?"}
    CC -->|no| E1["400 not_a_chair"]
    CC -->|yes| U1["kendra_centres.chief_profile_id = new · notify old + new chief · audit CENTRE_CHIEF_CHANGE"]
    CE --> G["Group detail: members, fund, advances"]
    G -->|Change chair| GC{"New chair is ACTIVE member of this group?"}
    GC -->|no| E2["400 not_a_member"]
    GC -->|yes| U2["swap roles CHAIR↔MEMBER in one tx · notify group · audit GROUP_CHAIR_CHANGE"]
    G -->|Remove member| RM{"Member on a DISBURSED loan of the group<br/>or has unpaid fund advance?"}
    RM -->|yes| E3["409 member_has_obligations"]
    RM -->|no| U3["group_members.status = LEFT · if member was chair → must pick new chair first: 409 chair_must_change_first · notify · audit GROUP_MEMBER_REMOVE"]
```

If the removed member was the centre chief, the panel asks for a new chief in the same dialog.

---

## W-08 · Ledger reconciliation (F-15)

```mermaid
flowchart LR
    B["Run check"] --> W["For each wallet:<br/>last entry balance_after = wallets.balance_bdt<br/>ΣIN − ΣOUT = balance"]
    B --> S["For each savings account + group fund:<br/>same checks on savings_entries"]
    B --> L["For each loan:<br/>Σ loan_repayments = repaid in settlementView"]
    B --> D["For each disbursement:<br/>one SUPPLIER_OUT + one LOAN_IN pair"]
    W & S & L & D --> R["Mismatch list only + summary counts"]
    R --> AU["audit RECONCILE_RUN with summary"]
```

Use SQL aggregates (one query per check, `GROUP BY`), not a loop over rows in TypeScript. Comparisons are exact
decimal comparisons (`Prisma.Decimal.equals`), never floats. The check is read-only; a mismatch is a bug report, not
something the panel fixes.

---

## W-09 · Health and cron (F-16)

```mermaid
sequenceDiagram
    participant UI as /admin/system
    participant API as GET /api/admin/system/health
    participant PY as FastAPI (signed)
    participant DB as Postgres

    UI->>API: load
    par
        API->>DB: select 1 (time it)
    and
        API->>PY: callPythonBackend health ping (time it)
        PY-->>API: 200 / 401 (secret mismatch) / timeout
    and
        API->>DB: job_runs latest for close-rounds
    end
    API-->>UI: {db, engine:{ok, ms, error:"hmac_mismatch"|"unreachable"|null}, cron:{lastRunAt, checked, failed}}
    UI->>API: super admin presses "Run cron now" {reason}
    API->>API: runCloseRounds() (the cron route's body, moved to a lib function)
    API->>DB: job_runs row (trigger MANUAL) · audit CRON_RUN_MANUAL
```

---

## W-10 · Broadcast notice (F-18)

```mermaid
sequenceDiagram
    actor A as Super admin
    participant UI as /admin/notices
    participant API as /api/admin/notices
    participant DB as Postgres

    A->>UI: audience (community / group / one shop), title EN+BN, body EN+BN
    UI->>API: POST {preview:true, audience}
    API-->>UI: {recipients: 37}
    A->>UI: Confirm "Send to 37 shops"
    UI->>API: POST {audience, title, body, reason}
    API->>DB: notification.createMany (chunks of 500) · audit NOTICE_BROADCAST {recipients, text}
```

---

## W-11 · Add an admin (F-22) and first-admin bootstrap

```mermaid
flowchart TD
    BS["First deploy"] --> SEED["npm run admin:seed -- --email ops@example.com<br/>(scripts/admin-seed.ts, service role, refuses if an active SUPER_ADMIN exists)"]
    SEED --> SA["platform_admins row SUPER_ADMIN"]
    SA --> UI["/admin/admins"]
    UI -->|Add by email of an existing user| ADD["insert platform_admins · audit ADMIN_ADD"]
    UI -->|Change role| CR{"Would leave 0 active SUPER_ADMIN?"}
    CR -->|yes| E["409 last_super_admin"]
    CR -->|no| OK["update role · audit ADMIN_ROLE_CHANGE"]
    UI -->|Disable| DIS["disabled_at = now · audit ADMIN_DISABLE · can't disable self"]
```

The admin's login account must exist first (a normal Supabase user). An admin account should **not** also own a shop:
`requireAdmin` doesn't forbid it, but the add-admin route warns, and the decision is in 08 §6.

---

## W-12 · Two-person actions (F-24, F-25 — P3)

```mermaid
stateDiagram-v2
    [*] --> PROPOSED: SA #1 proposes (amount, reason, evidence)
    PROPOSED --> APPROVED: SA #2 (different user) approves within 24 h
    PROPOSED --> REJECTED: SA #2 rejects
    PROPOSED --> EXPIRED: 24 h pass
    APPROVED --> POSTED: server posts the entry through wallet.post() in the same tx
```

Table `admin_approvals` (P3). Do not build before an ADR approves it.
