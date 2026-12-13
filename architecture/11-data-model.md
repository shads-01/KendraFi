# 11 · Data model

All tables are in Supabase Postgres with deny-all RLS plus a `service_role` policy. Only the BFF (Prisma, service role)
reads or writes them. Each change is a migration in `supabase/migrations/` (mirrored in `prisma/migrations/`).

```mermaid
erDiagram
    organizations ||--o{ memberships : has
    organizations ||--|| shop_profiles : "is a shop"
    shop_profiles ||--o{ kyb_documents : "TRADE_LICENCE, NID_FRONT, NID_BACK"
    shop_profiles ||--o{ shop_sales_histories : uploads
    shop_profiles ||--o{ invoice_documents : uploads
    shop_profiles ||--o{ request_documents : uploads
    shop_profiles ||--|| wallets : owns
    wallets ||--o{ wallet_entries : "append-only"

    shop_profiles ||--o{ loan_requests : borrows
    invoice_documents ||--o{ loan_requests : "financed once"
    loan_requests ||--o{ guarantee_requests : invites
    shop_profiles ||--o{ guarantee_requests : "is asked"
    loan_requests ||--o{ guarantee_bids : "per round"
    loan_requests ||--o{ bid_events : "append-only log"
    loan_requests ||--o{ loan_consents : "one per party"
    loan_requests ||--o{ loan_auto_bids : rules
    loan_requests ||--o| loan_disbursements : "one payout"
    loan_requests ||--o{ loan_repayments : "append-only"
    loan_requests ||--o| loan_requests : "appeal_of_id"
    shop_profiles ||--o{ negotiation_logs : "AI CNP runs"

    loan_requests {
        uuid id
        text status "INVITING..DEFAULTED"
        decimal amount_bdt
        int tenor_days
        int total_rate_bps
        int round
        timestamptz round_deadline
        text terms_hash
        jsonb clearing
        timestamptz grace_ends_at
    }
    guarantee_bids {
        uuid guarantor_profile_id
        int round
        int share_bps
        int rate_bps
        text status "ACTIVE / SUPERSEDED / WITHDRAWN"
        text source "MANUAL / AUTO"
    }
    loan_disbursements {
        decimal amount_bdt
        text payee_wallet "0x… EIP-55"
        jsonb gates
        text receipt_hash
        text mode "SANDBOX_LEDGER"
    }
    wallet_entries {
        text kind "TOPUP, CASHOUT, TRANSFER_IN/OUT, LOAN_IN, SUPPLIER_OUT, REPAY_OUT, FEE_IN"
        text direction "IN / OUT"
        decimal amount_bdt
        decimal balance_after_bdt
        text idempotency_key
    }
```

## Migrations (feature branch `feat/user-page-real`)

| Migration | Adds |
| --- | --- |
| `20261211000000_shop_onboarding` | `shop_profiles`, `kyb_documents` |
| `20261212000000_shop_loan_evidence` | `shop_sales_histories`, `invoice_documents` |
| `20261212100000_request_documents` | `request_documents` |
| `20261212200000_guarantee_requests` | `guarantee_requests` |
| `20261212300000_negotiation_logs` | `negotiation_logs` |
| `20261212400000_peer_bidding` | `loan_requests`, `guarantee_bids`, `bid_events`, `loan_consents`, `loan_request_views` |
| `20261213100000_peer_settlement` | `loan_disbursements`, `loan_repayments`, `loan_auto_bids`, financed-once index |
| `20261213200000_wallets` | `wallets`, `wallet_entries`, KYB document status (Prisma migration) |
