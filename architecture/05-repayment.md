# 05 · Repayment (কিস্তি)

DISBURSED → REPAID, or DEFAULTED. All of the maths comes from `risk_engine.peer_repayment_plan`.

## Rules

- **Instalments:** equal daily payments of `principal + Σ fees`, paisa half-up; the last one absorbs rounding.
- **Split of each payment:** principal and interest in the gross ratio; interest goes to each backer in proportion to
  their fee.
- **Risk:** unpaid principal is carried by each backer in proportion to their accepted share (the default preview).
- **Grace:** 3 days after the final due date (`settlement.grace_days`).
- **Wallet:** each payment is a `REPAY_OUT` debit (refused if the balance is short). Backer fees are credited (`FEE_IN`)
  when the loan becomes REPAID.

## Flow

```mermaid
sequenceDiagram
    actor B as Borrower
    participant R as POST /api/loan-requests/[id]/repayments
    participant PY as /api/kendra/peer-repayment-plan
    participant DB as Postgres

    B->>R: { amount_bdt } (idempotency key)
    R->>R: parseAmount, caller = borrower, status = DISBURSED
    R->>PY: plan(amount, accepted, tenor, paid + amount)
    PY-->>R: payment split, standing, outstanding
    R->>DB: tx: wallet REPAY_OUT + loan_repayments (receipt hash) + bid_events(REPAYMENT)
    alt outstanding = 0
        R->>DB: status → REPAID, FEE_IN to each backer wallet
    end
    R-->>B: updated schedule + per-backer earned / pending / at-risk
```

## Standing over time

```mermaid
stateDiagram-v2
    [*] --> CURRENT
    CURRENT --> LATE: paid < expected by today
    LATE --> CURRENT: catches up
    LATE --> DEFAULT: past due date + 3-day grace, money still owed
    CURRENT --> REPAID: outstanding = 0
    LATE --> REPAID: outstanding = 0
    DEFAULT --> [*]: loan → DEFAULTED (cron or next read)
    REPAID --> [*]: loan → REPAID, FEE_IN to backers
```

## Worked example (engine fixture: ৳10,000 / 30 days / 4.80%)

| | Value |
| --- | --- |
| Gross | ৳10,480.00 |
| Daily instalment | ৳349.33 (principal ৳333.33 + fees ৳7.00 / ৳5.00 / ৳4.00) |
| After instalment 1: outstanding | ৳10,130.67 |
| At-risk after instalment 1 (X / Y / Z) | ৳5,800.00 / ৳2,416.67 / ৳1,450.00 |

Default does **not** yet debit backer wallets (ADR-0008 wallet amendment). The at-risk figures are a preview only.
