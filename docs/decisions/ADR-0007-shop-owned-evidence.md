# ADR-0007: Signed-in shops borrow on their own statement and invoice

- **Status:** Accepted
- **Date:** 2026-12-12

## Context

Signed-in shop owners saw the public demo on Request money: a sample voice note, a sandbox persona picker and
example inputs. The risk engine only had the five sandbox agents' synthetic 90-day cash flows, so a real shop had
no evidence of its own, and nothing read a real supplier invoice.

## Decision

A signed-in, approved shop borrows on evidence it uploads: its MFS statement (CSV, 30–180 days, counterparties
hashed in the BFF) and a supplier invoice read by Gemini 2.5 Flash vision (Tier 0, transcription only), which the
owner confirms. The BFF attaches the shop's latest statement from Postgres to `/quote` and `/execute`; anything the
browser sends in that field is dropped. FastAPI turns it into cash-flow and transfer evidence
(`risk_engine.evidence_from_statement`) and pins only its evidence root in the quote, so the rows never reach the
browser. The shop's AI agent takes borrower seat AGT-01; peers stay the sandbox agents. Signed-out visitors keep
the public sandbox demo unchanged.

## Alternatives

- Link each shop to a sandbox persona's data: fast, but the numbers would still be made up (rejected by the owner).
- Owner types invoice fields with no AI: kept as the fallback when `GEMINI_API_KEY` is unset or the reader fails.

## Consequences

- Statements and invoices live in `shop_sales_histories` / `invoice_documents` (RLS: service role only).
  shortcut: invoice bytes are in Postgres until the Supabase service key works; then move them to private Storage.
- A new statement upload changes the evidence root, so an outstanding quote stops verifying (QUOTE_TERMS_CHANGED).
- Real statements can fail the entropy or DSCR gates; that is the engine's verdict, shown as a hold.
- The borrower seat is shared: one signed-in shop at a time is fine for the demo; per-shop agent keys are future work.
