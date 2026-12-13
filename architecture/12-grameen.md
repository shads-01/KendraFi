# 12 · Grameen features (কেন্দ্র)

Groups, the Kendra centre and its weekly meeting, savings and the group fund, loans that grow by cycle, and the
flexible loan. Decision: [ADR-0009](../docs/decisions/ADR-0009-grameen-features.md). Rules:
`rate-table-v1.2.json → grameen` (PROPOSED). Test ledger only.

| Piece | Code |
| --- | --- |
| Kendra page | `src/components/KendraScreen.tsx` |
| Groups, meetings, savings, fund | `src/lib/kendra-groups.ts` · `/api/groups`, `/api/groups/[id]`, `/api/centre/meetings`, `/api/savings` |
| Fund pays arrears | `loan-settlement.coverArrears` → `repay(…, fromFund)` |
| Loan ceiling | `loan-requests.ceilingFor` → `risk_engine.loan_ceiling` |
| Flexible loan | `src/lib/loan-reschedule.ts` · `/api/loan-requests/[id]/reschedule` · Repayment panel |
| Engine | `savings_deposit_split`, `loan_ceiling`, `group_fund_cover` (`/api/kendra/savings-split`, `loan-ceiling`, `group-fund-cover`) |

## Group life

```mermaid
stateDiagram-v2
    [*] --> FORMING: chair creates, invites 1–4 neighbours
    FORMING --> FORMING: invitee accepts (below 3)
    FORMING --> ACTIVE: 3rd member accepts
    ACTIVE --> ACTIVE: chair invites more (max 5)
    note right of ACTIVE
      members save weekly
      borrow with group guarantors
      centre meets weekly
    end note
```

## Savings and the group fund

```mermaid
flowchart LR
    W[Member wallet] -- SAVINGS_OUT ৳50+ --> S{{engine split}}
    S -- 80% --> P[Personal savings]
    S -- 20% --> F[Group fund]
    P -- withdraw (not while repaying) --> W
    F -- chair pays arrears --> L[Loan repayment]
    L -. advance owed .-> A[Member owes fund]
    A -- FUND_REPAY_OUT --> F
```

## Loan ceiling by cycle

```mermaid
flowchart LR
    C1["Cycle 1<br/>৳50,000"] -- on time ×1.5 --> C2["৳75,000"] -- on time ×1.5 --> C3["৳112,500"]
    C2 -- late ×1.0 --> C2b["৳75,000"]
    C3 -- default --> B["৳50,000 · blocked"]
```

## Flexible loan

```mermaid
sequenceDiagram
    actor B as Borrower
    participant R as /reschedule
    actor G as Each guarantor
    participant D as settleIfDue
    B->>R: request {extra_days 7–60, reason} (before grace ends, once)
    R-->>G: notification: vote within 48 h
    D->>D: grace over but vote open → hold the default
    G->>R: vote yes / no
    alt any "no"
        R-->>B: REJECTED, schedule unchanged
    else all "yes"
        R->>R: tenor += extra, grace moves, rescheduled_count + 1
        R-->>B: APPROVED (same amount over more days)
    end
    Note over D: vote window ends without a decision → EXPIRED, default goes ahead
```
