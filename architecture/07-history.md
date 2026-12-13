# 07 · Bidding history (দর কষাকষি) and History (ইতিহাস)

## Bidding history

Every round of every request this shop took part in, replayed from the append-only `bid_events` table.

```mermaid
flowchart LR
    ev[("bid_events<br/>INVITED · INVITE_CANCELLED · BIDDING_OPENED · BID_PLACED · AUTO_BID · BID_WITHDRAWN<br/>ROUND_CLOSED · LOCKED · SIGNED · AGREED · DISBURSED<br/>REPAYMENT · REPAID · DEFAULTED · EXPIRED · NO_DEAL · CANCELLED · APPEALED")]
    ev --> ledger["GET /api/loan-requests/ledger<br/>(borrower or member only)"]
    ledger --> screen["BiddingHistoryScreen"]
    screen --> log["BiddingLog<br/>timeline per round"]
    neg[("negotiation_logs<br/>AI-agent CNP runs")] --> nr["GET /api/kendra/negotiations[/id]"] --> screen
```

Two sources appear side by side, each labelled: human peer rounds (`bid_events`) and AI-agent CNP transcripts saved
from the instant AI quote (`negotiation_logs`, one per facility).

## History

```mermaid
flowchart LR
    led["ledgerFor(shopId)<br/>loan_disbursements + loan_repayments"] --> hs["HistoryScreen"]
    fac["GET /api/kendra/ledger<br/>facility_ledger (AI demo)"] --> hs
    hs -- "open" --> nav{status}
    nav -- AGREED --> safety["Safety & payment"]
    nav -- DISBURSED+ --> rep["Repayment"]
```

Each row shows the receipt hash and `SANDBOX_LEDGER` mode. Nothing is presented as on-chain evidence.
