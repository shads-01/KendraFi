# 04 · Safety & payment (নিরাপত্তা ও পেমেন্ট)

AGREED → DISBURSED. The borrower presses **Release** and the server re-runs ten gates. If all pass, the loan is
recorded as paid to the invoice supplier in the **test ledger** (`SANDBOX_LEDGER`). No real money moves, and nothing goes
on-chain; the screen says so.

## The ten gates (`safetyGates`, src/lib/loan-settlement.ts)

```mermaid
flowchart LR
    start([Release pressed]) --> g1
    g1["1 SIGNED<br/>all parties signed the same terms hash"] --> g2
    g2["2 TERMS_INTACT<br/>stored terms still hash to it"] --> g3
    g3["3 ENGINE_REPLAY<br/>clear_bids on the same bids gives the same result"] --> g4
    g4["4 CAP<br/>no backer > 60%, cover = 100%"] --> g5
    g5["5 RATE<br/>weighted rate ≤ total rate"] --> g6
    g6["6 INVOICE<br/>borrower's invoice, covers amount, same supplier"] --> g7
    g7["7 NOT_FINANCED_TWICE<br/>+ partial unique index"] --> g8
    g8["8 SUPPLIER_KYB<br/>KYB supplier, EIP-55 checksummed wallet"] --> g9
    g9["9 PARTIES_APPROVED<br/>every shop still APPROVED"] --> g10
    g10["10 NO_DEFAULTS<br/>nobody in the group has a defaulted loan"] --> pay([payout])
```

Every gate is computed from stored facts or a fresh engine run; none is a score. Any failure → `409 SAFETY_GATE_FAILED`
with the gate list, and nothing is written.

## Payout transaction

```mermaid
sequenceDiagram
    actor B as Borrower
    participant R as POST /api/loan-requests/[id]/disburse
    participant L as disburse()
    participant W as wallet.post()
    participant DB as Postgres (one transaction)

    B->>R: { terms_hash }
    R->>L: auth: caller is the borrower
    L->>L: safetyGates(row) — all ok?
    L->>DB: loan_requests AGREED → DISBURSED (conditional update)
    L->>DB: loan_disbursements (gates snapshot, receipt_hash = sha256)
    L->>W: LOAN_IN to borrower wallet
    L->>W: SUPPLIER_OUT to the supplier (same amount)
    L->>DB: bid_events(DISBURSED), due_at, grace_ends_at
    R-->>B: settlement view (gatesFrom = AT_PAYOUT)
```

The money never stays with the borrower: `LOAN_IN` and `SUPPLIER_OUT` are written in the same transaction, and the
invoice can be financed only once (`loan_requests_invoice_financed_once` unique index).
