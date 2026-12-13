# 02 · Request money (টাকা চাই)

A signed-in, **APPROVED** shop asks its neighbours to back a loan that pays one supplier invoice.

## Flow

```mermaid
sequenceDiagram
    actor S as Borrower shop
    participant UI as ShopLoanRequest.tsx
    participant BFF as BFF routes
    participant PY as FastAPI
    participant DB as Postgres

    S->>UI: upload sales history (CSV)
    UI->>BFF: POST /api/shop/sales-history
    BFF->>DB: shop_sales_histories
    S->>UI: upload invoice (jpg/png/pdf ≤ 4 MB)
    UI->>BFF: POST /api/shop/invoice
    BFF->>PY: /api/kendra/invoice/read (Gemini 2.5 Flash, firewall)
    PY-->>BFF: supplier, amount, lines (or MANUAL)
    BFF->>DB: invoice_documents
    S->>UI: amount, tenor, supplier, note, pick 2–4 neighbours
    UI->>BFF: POST /api/loan-requests
    BFF->>BFF: parseLoanFields + parseGuarantorIds
    BFF->>DB: checks (see below)
    BFF->>PY: /api/kendra/rate-quote (statement, amount, tenor)
    PY-->>BFF: eligible?, total_rate_bps, dscr, cv, bands
    BFF->>DB: tx: loan_requests (INVITING) + guarantee_requests (PENDING) + bid_events(INVITED)
    BFF-->>UI: { id } → go to Peer backing
```

## Checks in `createLoanRequest` (src/lib/loan-requests.ts)

```mermaid
flowchart TD
    a[shop APPROVED?] -- no --> e1[403 SHOP_VERIFICATION_PENDING]
    a -- yes --> b[not guaranteeing self?]
    b -- no --> e2[400 cannot_guarantee_self]
    b -- yes --> c[no open / AGREED / DISBURSED request?]
    c -- no --> e3[409 open_request_exists]
    c -- yes --> d[invoice is this shop's?]
    d -- no --> e4[404 INVOICE_NOT_FOUND]
    d -- yes --> f[invoice never financed?]
    f -- no --> e5[409 INVOICE_ALREADY_FINANCED]
    f -- yes --> g[guarantors APPROVED + same community?]
    g -- no --> e6[400 guarantor_not_available]
    g -- yes --> h[sales history on file?]
    h -- no --> e7[409 SALES_HISTORY_REQUIRED]
    h -- yes --> i[rate engine: eligible?]
    i -- no --> e8[422 NOT_ELIGIBLE + reasons]
    i -- yes --> ok[create INVITING request]
```

## Rate engine (`risk_engine.compute_request_rate`)

The total rate is **flat for the whole tenor**, in basis points of the principal:

```
total_rate = base(DSCR band) + add(CV band) + add(tenor band)
```

| DSCR band | min DSCR | base | | CV band | max CV | add | | Tenor | max days | add |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| A | 2.00 | 4.00% | | LOW | 0.25 | +0 | | ≤ 30 | 30 | +0 |
| B | 1.60 | 5.00% | | MEDIUM | 0.40 | +1.00% | | ≤ 60 | 60 | +0.50% |
| C | 1.25 | 6.50% | | HIGH | 0.55 | +2.00% | | ≤ 90 | 90 | +1.00% |

DSCR < 1.25 or CV > 0.55 → not eligible. DSCR comes from `build_risk_report` on the shop's own statement; CV is the
coefficient of variation of daily inflow. Values are from `rate-table-v1.2.json`.

## Ask again

After `NO_DEAL` or `EXPIRED`, the borrower can file a new request on the same invoice with an appeal note
(10–500 chars). It is re-priced from scratch and linked by `appeal_of_id`.
