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

## Default: guarantee call and fine

Runs once, inside one transaction, when the engine says DEFAULT (cron, any read, or the demo button). Rules are in
`rate-table-v1.2.json → default`. Every figure comes from `risk_engine.peer_default_settlement` (`POST /api/kendra/peer-default`).

- **Guarantee call:** each guarantor owes their `at_risk_bdt` (unpaid principal × accepted share). It is debited from
  their wallet (`GUARANTEE_CALL`) up to the balance; any remainder is recorded as `shortfall_bdt`.
- **Fine:** the borrower is fined `fine_bps` (200 = 2%) of everything still owed. It is debited (`FINE_OUT`) up to the
  balance, and what is collected goes to the guarantors (`FINE_IN`) by what they were called for.
- **Record:** the engine's decision is stored in the `DEFAULTED` bid event (`payload.settlement`).
- **Notifications:** every party gets a bilingual row in `notifications`, shown in the header bell.
- **Defaults page:** the new nav page, `GET /api/loan-requests/defaults`, shows each default with every guarantor's part.

```mermaid
sequenceDiagram
    participant T as settleIfDue / demo button
    participant DB as Postgres
    participant PY as /api/kendra/peer-default
    T->>PY: plan at asOf → standing DEFAULT?
    T->>DB: tx: lock loan, DISBURSED → DEFAULTED, lock wallets (id order)
    T->>PY: accepted, paid, wallet balances
    PY-->>T: called / collected / shortfall per guarantor, fine split
    T->>DB: GUARANTEE_CALL, FINE_OUT, FINE_IN wallet rows
    T->>DB: bid_events DEFAULTED {settlement}, notifications × parties
```

**Demo (only with `DEMO_AUTOPILOT=true`):** on Repayment, the borrower can *Auto-pay every instalment* (a real
repayment for each instalment) or *Miss payments → default*, which runs the real default and asks the engine about
the moment after grace ends. That event is marked `demo: true` with `evaluated_as_of`, and the UI labels it as a demo.
