# 08 · Wallet (test ledger)

Each shop has one wallet (`wallets`) and an append-only entry log (`wallet_entries`). bKash, Nagad, Rocket and Upay
movements are **simulated** (`SBX-` references): no payment API is called and no real money moves.

## Money paths

```mermaid
flowchart LR
    mfs(["bKash / Nagad / Rocket / Upay<br/>(simulated)"])
    bw["Borrower wallet"]
    sup(["Invoice supplier"])
    gw["Backer wallets"]
    other["Another shop's wallet"]

    mfs -- "TOPUP (IN)" --> bw
    bw -- "CASHOUT (OUT)" --> mfs
    bw -- "TRANSFER_OUT / TRANSFER_IN" --> other
    loan(["Agreed neighbour loan"]) -- "LOAN_IN" --> bw
    bw -- "SUPPLIER_OUT (same tx)" --> sup
    bw -- "REPAY_OUT per instalment" --> pool(["repayments"])
    pool -- "FEE_IN on REPAID" --> gw
```

## Safety

| Risk | Guard |
| --- | --- |
| Overdraft | conditional `UPDATE … WHERE balance_bdt >= amount` + `CHECK (balance_bdt >= 0)` |
| Double submit | unique `(profile_id, idempotency_key)`; `replayed()` returns the first result |
| Self-transfer | `CHECK (counterparty_profile_id <> profile_id)` |
| Limits | `min_tx_bdt` 10, `max_tx_bdt` 50,000 (`rate-table-v1.2.json` `wallet`) |
| Privacy | recipient search returns masked MSISDN `01•••••••123` |

## Endpoints

`GET /api/wallet` (balance + entries, cursor) · `POST /api/wallet/topup` · `POST /api/wallet/cashout` ·
`POST /api/wallet/transfer` · `GET /api/wallet/recipient?q=`
