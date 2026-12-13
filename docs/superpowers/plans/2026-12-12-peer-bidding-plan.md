# Plan: Human peer bidding (Group map · Bidding log · Privacy check)

Source prompt: `docs/prompts/2026-12-12-peer-bidding-prompt.md`. Status: **proposed, awaiting approval**.

## Decisions taken (2026-12-12)

| # | Decision | Answer |
|---|---|---|
| 1 | What a rate bid means | Each guarantor earns their own bid rate on their own share; the borrower pays the weighted average, which must be ≤ the engine's total rate |
| 2 | Bid visibility | Open: the borrower and every group member see each bid live |
| 3 | Frozen pack conflict (40% cap, 12.50% APR) | Write a new ADR plus contract pack v1.2 (`ADR-0008`; ADR-0007 is taken by shop-owned evidence) |
| 4 | AI agent seats | Signed-in shops see only real neighbours. AI seats stay in the signed-out guided demo and as an opt-in, always-labelled auto-bid helper |
| 5 | Single bid above the total rate (Z at 8%) | Allowed, if the weighted average stays ≤ the total *(default)* |
| 6 | Who supplies the money | Guarantors guarantee (stake), the escrow funds the loan, as today *(default)* |
| 7 | Round length and group size | 24 h per round, 3 rounds, 2–4 guarantors *(default)* |

## Blockers found in the code (need your call before Phase 3)

1. **The 40% cap is on-chain.** `contracts/src/AgentSessionAccount.sol` has
   `MAX_STAKE_CAP_BPS = 4000` and rejects session keys above it. `api/agents/policy.py` has
   `PROTOCOL_MAX_ALPHA_BPS = 4000`. Raising the cap to allow 60% means a **contract change plus a
   redeploy to Base Sepolia**, which invalidates the current public testnet evidence.
2. **Settlement needs agent signatures.** `executeSyndicateEscrow` takes `bytes[4] quorumSignatures`
   from the agent session accounts (exactly 4 signers). Real shops have **no wallets or session keys**,
   so a human-bid group cannot be settled on-chain today.
   - **Option A (recommended for 2026-12-26):** the human bidding locks terms off-chain in Postgres
     with consent records. The on-chain receipt shows `NOT_PRODUCED` for these requests. Nothing
     claims they settled on-chain.
   - **Option B:** provision a smart account and session key per shop, plus a variable signer count in
     the contract. This is a large change: contract, relayer, tests and redeploy.
3. **Changing the rate constants.** `api/core/risk_engine.py` hard-codes `borrower_apr 0.1250` and
   `micro_guarantee_yield_apr 0.010`. The guided demo and `tests/test_contract_pack_v1.py` depend on
   them. Plan: leave v1.1 untouched for the demo and add the v1.2 rate table *alongside* it, used only
   by human-bid requests.

## Phases (one branch, small commits; lint, tsc and tests after each)

### Phase 0: ADR-0008 + contract pack v1.2 (docs only, needs coordinator approval)
- `docs/decisions/ADR-0008-human-peer-bidding.md`: the human bidding model, the clearing rule, the
  rate table, the cap for human groups, and why v1.1 stays for the demo.
- `docs/superpowers/contracts/rate-table-v1.2.json`: DSCR band × CV band × tenor band → `total_rate_bps`,
  with `version`.
- `docs/superpowers/contracts/clearing-reference-v1.2.py`: a reference clearing function plus the
  worked-example fixture (10k; 60/25/15 at 3.5/6/8 → 4.80%).
- The human-group cap is a pack value (proposed: 6000 bps). It applies only off-chain (Option A).

### Phase 1: Engine (Python, `api/core/risk_engine.py`)
- `compute_request_rate(statement, amount_bdt, tenor_days, table)` returns
  `{total_rate_bps, band, reasons[], inputs_hash, version}`. Integer bps, deterministic.
- `clear_bids(bids, total_rate_bps, cap_bps, round, max_rounds)` returns
  `{status: LOCKED|DEFICIT|OVER_RATE|NO_DEAL, covered_bps, weighted_rate_bps, accepted[], earnings[], next_round_hint}`:
  - Cheapest rates win; ties go to the earliest bid, then the smaller share.
  - When bids exceed 100%, the last share is trimmed.
  - Rounding: floor bps, with the remainder written down.
  - `earnings` gives each guarantor's ৳ fee from the engine, so there is no browser maths.
- FastAPI (HMAC gateway): `POST /api/kendra/rate-quote`, `POST /api/kendra/clear-bids`
  (`dry_run` flag for the bid preview).
- pytest: the worked example, exactly 100%, exactly the total rate, over-subscription, ties, deficit,
  over-rate, NO_DEAL after round 3, a pack table hash check.

### Phase 2: Database (one migration, both folders; applied only after you approve)
- `loan_requests` with statuses `DRAFT, INVITING, BIDDING, LOCKED, SIGNING, FUNDED, NO_DEAL, CANCELLED, EXPIRED`
  (CHECK), `total_rate_bps`, `rate_engine_version`, `rate_inputs_hash`, `round`, `round_deadline`,
  `cleared_rate_bps`, `facility_id`.
- `guarantee_requests.loan_request_id` (FK, nullable).
- `guarantee_bids`: append-only, with a partial unique index (one ACTIVE bid per request, guarantor and
  round), CHECKs on share and rate.
- `bid_events`: append-only timeline with a jsonb payload.
- `negotiation_logs.loan_request_id` (nullable).
- RLS deny-all plus a service_role policy on each table.

### Phase 3: BFF API (`src/app/api/loan-requests/…`)
- **RBAC:** `loan:request`, `bid:read`, `bid:place` in `src/lib/rbac.ts` and `docs/permissions.md`.
- **Endpoints:**
  - `POST /api/loan-requests`: validate, quote the rate, create the request, invite guarantors
    (reuses the guarantees logic).
  - `GET /api/loan-requests` and `GET /api/loan-requests/:id`: borrower or group member only;
    anyone else gets 404.
  - `POST /api/loan-requests/:id/bids` (place or edit; the server calls `clear-bids` with `dry_run`
    for the preview) and `DELETE …/bids/mine`.
  - `POST …/cancel` (borrower).
  - `POST …/consent` (borrower and each accepted guarantor, after LOCKED).
  - `POST /api/cron/close-rounds`: secret-protected and idempotent. It runs clearing, advances the
    round, or locks / NO_DEAL / EXPIRED.
- **Guarantee answers:** accepting a guarantee that is linked to a loan request adds the shop to the
  group and logs an ACCEPTED event. Declining or cancelling mid-round drops that shop's bid and logs
  DEFICIT.
- **Atomic status changes** (`updateMany where status`) and a rate limit on bid writes.

### Phase 4: UI
- **Request money:** submitting creates a `loan_request` (amount, tenor, purpose, documents, chosen
  neighbours). The form shows the engine's total rate and its reasons.
- **Group map** (signed-in):
  - Nodes are the request's real borrower (full name, ellipsis plus tooltip) and its invited
    neighbours, with states Invited, Accepted, Bid placed, Locked, Declined, Withdrew.
  - Edge width shows the share; edge labels read "60% · 3.50%".
  - The hub shows amount, total rate, covered % ring, weighted rate against the total, round and a
    countdown.
  - Clicking a node shows its bid history, ৳ at risk and fee (from the engine) and its proof status.
  - Polls every 5 s. Empty states for no request yet and for nobody accepted.
  - Fixes the stale "Blocked 0.0%" hub: the map now follows the current request.
- **Bidding log:**
  - A timeline from `bid_events`, and a per-round bid table with a totals row (covered %, weighted
    rate against the total, ✓/✗).
  - A bid form for guarantors (share and rate sliders; preview from the server dry-run), plus edit
    and withdraw.
  - The borrower sees everything and can cancel. Filters and CSV/JSON export reuse `BiddingLog.tsx`.
- **Bidding history page:** requests where the shop was the borrower **or** a guarantor, with role,
  outcome and cleared rate.
- **Guarantees page:** each request shows "Bid now" when its round is open.
- **Nav badges and notifications:** "Your bid is needed", "X bid 60% at 3.5%", "Locked at 4.80%",
  "Round closes in 1 h".
- **Privacy check:**
  - A who-sees-what matrix, per request.
  - Per-guarantor solvency proof status, reusing the ZK commitment flow. `NOT_PRODUCED` when none
    exists.
  - The borrower's DSCR band is shown to guarantors without the raw statement.
  - An access log of who viewed the request.
- **Signed-out guided demo:** unchanged (AI seats).
- EN + Bangla strings throughout; keyboard-navigable nodes; on mobile the map becomes a list.

### Phase 5: Extras — built 2026-12-12 (see ADR-0008 addendum), plus Step 3 payout and Step 4 repayment in the test ledger
- **Auto-bid helper:** "bid up to X% at no less than Y%", always labelled.
- **Exposure dashboard:** a shop's total open guarantees against its proven solvency.
- **Reputation counts** on each node.
- **Repayment split view and default-risk preview:** each guarantor's fee per instalment once funded,
  and how much of each stake is at risk if payments are missed. Both from the engine.
- **Appeal on NO_DEAL:** reuse the existing appeal flow when a request ends with no deal.

### Phase 6: Verification
- pytest (engine), vitest (every new route: validation, 401/403/404, roles, round closed, cap, ceiling,
  concurrent edits), Playwright (the 10k worked example end to end, up to LOCKED and consent).
- `npm run lint`, `npx tsc --noEmit`, `npm run test:api`, vitest unit config, `npm run test:e2e`, with
  the output shown. Restore `api/data/mfs_lifecycle_demo.db` and `mfs_lifecycle_results.json` after
  test runs.
- Record the outcome in `CLAUDE.md` (Current phase) and in ADR-0008.

## Not in this plan unless you say so
- Contract change and redeploy for a cap above 40% on-chain (blocker 1).
- On-chain settlement for human groups (blocker 2, Option B).
- Supabase Realtime (polling is enough for the demo).
