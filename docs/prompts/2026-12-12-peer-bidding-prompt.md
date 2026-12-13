# Prompt: Human peer bidding for loan requests (Group map · Bidding log · Privacy check)

> Paste this prompt into a coding agent working in the KendraFi repo (branch from `feat/user-page-real`).
> Read `CLAUDE.md`, `CONTEXT.md`, ADR-0006 and contract pack v1.1 (`docs/superpowers/contracts/`) first.
> Plan first and show me the plan before you write code. Before you build anything, answer every item
> in "Open decisions" at the end, or ask me about it.

---

## 1. Goal

Today the Peer backing page shows five AI agent seats ("AI backer 2…5") that negotiate among themselves.
Change it so the **real neighbour shops who agreed to guarantee a loan request** run the negotiation:

1. A shop owner requests money (amount, tenor, purpose, documents) and picks neighbours to guarantee it.
2. Neighbours who **accept** join that request's group.
3. A **rule-based rate engine** (deterministic, not AI) sets the **total interest rate** for the request,
   for example 5%.
4. Each guarantor **bids twice in one offer**: the **share of the amount** they will guarantee (%) and
   the **interest rate** they want on that share (%).
5. A rule-based **clearing step** checks the bids. The shares must add up to 100% and the weighted rate
   must not exceed the engine's total rate. If the bids fail either check, there is another round.
6. The borrower and every guarantor in the group can see the bids. The **Group map** shows the group
   live, the **Bidding log** shows every bid, and the **Privacy check** shows what each person can and
   cannot see.

### Worked example (use it as a test fixture)

- Borrower requests **৳10,000** for 30 days. Guarantors X, Y and Z accepted.
- The rate engine says the **total interest rate is 5.00%**.
- Round 1 bids:

| Guarantor | Share | Amount guaranteed | Rate bid | Weighted rate (share × rate) |
|---|---|---|---|---|
| X | 60% | ৳6,000 | 3.50% | 2.10% |
| Y | 25% | ৳2,500 | 6.00% | 1.50% |
| Z | 15% | ৳1,500 | 8.00% | 1.20% |
| **Total** | **100%** | **৳10,000** | | **4.80% ≤ 5.00% ✓** |

- Shares total 100% and the weighted rate (4.80%) is at or below 5.00%, so the group **locks**.
- Each guarantor earns their own rate on their own share. The borrower pays 4.80%, not 5.00%:
  the bidding saves the borrower money.
- If the shares had totalled less than 100%, or the weighted rate had been above 5.00%, round 2 would
  open. See §4.

> ⚠ The worked example breaks today's frozen rules (see §9): X's 60% is above the 40% per-shop cap,
> and 5% is not the pack's 12.50% APR. Resolve this before building.

---

## 2. Data model (Prisma schema + migration in BOTH `supabase/migrations/` and `prisma/migrations/`)

Every table: RLS on, deny-all for anon/authenticated, one `service_role` policy. All access goes through
the BFF. Money is stored as `DECIMAL(12,2)`, rates and shares as basis points (`INTEGER`), never floats.

1. **`loan_requests`**: one row per money request.
   `id, borrower_profile_id, amount_bdt, tenor_days, purpose (5–300 chars), invoice_id?, document_ids[],
   status, total_rate_bps (from the rate engine), rate_engine_version, rate_inputs_hash, round (1..3),
   round_deadline, cleared_rate_bps?, facility_id? (after the escrow runs), created_at, updated_at`.
   Statuses: `DRAFT → INVITING → BIDDING → LOCKED → SIGNING → FUNDED`, with side exits
   `NO_DEAL | CANCELLED | EXPIRED`. A CHECK constraint restricts status to these values.
2. **`guarantee_requests`** (exists): add `loan_request_id` (FK, nullable for old rows). An accepted
   request makes that shop a **group member** of that loan request.
3. **`guarantee_bids`**: `id, loan_request_id, guarantor_profile_id, round, share_bps, rate_bps,
   status (ACTIVE | WITHDRAWN | SUPERSEDED | ACCEPTED | REJECTED), created_at`.
   - Unique: one ACTIVE bid per (loan_request, guarantor, round).
   - CHECKs: `share_bps` within 1..cap and `rate_bps` within 0..ceiling.
   - Editing a bid inserts a new row and marks the old one SUPERSEDED (full history, never an update in place).
4. **`bid_events`**: an append-only audit log for the Bidding log.
   `loan_request_id, round, actor_profile_id | "RATE_ENGINE" | "CLEARING", type
   (RATE_SET, INVITED, ACCEPTED, DECLINED, BID_PLACED, BID_EDITED, BID_WITHDRAWN, ROUND_CLOSED,
   DEFICIT, REPRICE, LOCKED, NO_DEAL, SIGNED), payload jsonb, created_at`.
   Engine outputs are copied into it exactly as the engine returned them.
5. **`negotiation_logs`** (exists): keep it for the agents' run logs and link it with `loan_request_id`.

---

## 3. Rule-based rate engine (Python, `api/core/risk_engine.py` only: zero LLM math)

- A new pure NumPy function, e.g. `compute_request_rate(statement, amount_bdt, tenor_days, rules) →
  {total_rate_bps, band, reasons[], inputs_hash, version}`.
- The inputs are already in the system: the borrower's DSCR and sales volatility (CV) from their
  uploaded statement, the amount compared with average daily sales, the tenor, and how many guarantors
  accepted.
- The rules are a **versioned table** (e.g. DSCR bands × CV bands × tenor bands → rate). The table
  lives in the contract pack, not in code. Every rate it returns comes with human-readable reasons
  ("DSCR 1.68 → band A", …) to show the borrower.
- It must be deterministic: the same inputs always give the same rate. Record `inputs_hash` and
  `version` with the result.
- **Clearing function** (also in `risk_engine.py`): `clear_bids(bids, total_rate_bps, caps) →
  {status: LOCKED | DEFICIT | OVER_RATE | NO_DEAL, covered_bps, weighted_rate_bps, accepted[], next_round_hint}`:
  - `covered = Σ share`. `weighted_rate = Σ(share × rate) / Σ share`.
  - LOCKED when `covered == 100%` and `weighted_rate ≤ total_rate`.
  - When bids add up to more than 100%: accept the cheapest rates first; ties go to the earlier bid,
    then to the smaller share; trim the last accepted share so the total is exactly 100%.
  - Integer basis-point arithmetic throughout. When a division leaves a remainder, the rounding rule is
    written down and tested; it is never ad hoc.
- FastAPI endpoints behind the HMAC Zero-Trust gateway: `POST /api/kendra/rate-quote` and
  `POST /api/kendra/clear-bids`. pytest covers the worked example, the boundaries (exactly 100%,
  exactly the total rate) and every failure path.

---

## 4. Bidding rounds (mirror the existing 3-round Contract Net Protocol)

| Round | What happens | Ends when |
|---|---|---|
| 1 · Sealed or open first bids | Every accepted guarantor bids share % + rate % | All members bid, or the deadline passes (e.g. 24 h) |
| 2 · Deficit / reprice | If cover < 100%: the gap is announced and members may raise their share. If weighted rate > total: members may lower their rate | Same |
| 3 · Final | Last chance; then clearing runs once more | LOCKED or NO_DEAL |

- The deadline sweep runs as a scheduled job (pg_cron / Vercel Cron, per ADR-0004), never inside a
  request.
- A guarantor may edit or withdraw a bid until their round closes. After LOCKED, nobody can change
  anything.
- After a lock, the borrower **signs the final terms** with the existing hold-to-sign consent. Each
  accepted guarantor also confirms (consent signature). Then the existing escrow/execute path runs, and
  the guarantors' shares become their stakes.
- **Edge cases to handle:**
  - A member declines or cancels mid-round: that member's bid is dropped and the deficit is
    re-announced.
  - Fewer than the minimum number of guarantors (e.g. 2): the request can't open bidding.
  - The borrower cancels: everyone is notified.
  - The request expires.
  - The same shop is guarantor on several requests: the sum of its open shares must not exceed its
    solvency (see §7).
  - A borrower can never bid on their own request.

---

## 5. Group map (Peer backing → "Group map" tab)

Show the **current loan request's real group**, not the AI seats:

- **Centre:** the borrower shop with its **full name**. Fix the current bug where "Ma er Doya" shows as
  "Ma"; use ellipsis plus a tooltip instead of cutting to the first word.
- **Ring:** one node per invited neighbour, with real shop name and address. Node colour/state:
  `Invited · Accepted · Bid placed · Locked · Declined · Withdrew`.
- **Edges:** borrower → guarantor. Edge thickness is that guarantor's share; the edge label shows
  "60% · 3.50%".
- **Hub card:** requested amount, engine total rate, **covered %** (a progress ring), **weighted rate**
  compared with the total rate, current round, and a **countdown** to the round deadline.
- **Clicking a node** opens the inspector: the shop's details, their bid history across rounds, their
  amount at risk (৳), what they earn at their rate (as returned by the engine, not computed in the
  browser), and their solvency proof status.
- **Live updates:** poll every few seconds or use Supabase Realtime on `bid_events`. New bids animate in.
- **Empty states:**
  - No request yet: "Request money to start a group", with a button to Request money.
  - Request sent but nobody has accepted: show the invited neighbours greyed out.
- **Bug to fix from the screenshot:** the hub shows "Blocked / 0.0% / Backers not asked" from an old
  receipt. The map must follow the **current loan request**, not a stale receipt.
- Keep the AI agent seats only as an optional "auto-bid helper" (§10). Never mix them with people
  without labelling them.

---

## 6. Bidding log (Peer backing → "Bidding log" tab + the "Bidding history" page)

- Round-by-round timeline built from `bid_events`:
  - "R1 · X bid 60% at 3.50%"
  - "R1 · Rate engine set 5.00% (DSCR band A, CV band B)"
  - "R2 · Deficit 10% announced"
  - "R3 · Locked at 4.80%"
- **Bid table per round:** guarantor, share %, ৳ amount, rate %, weighted contribution, status. Totals
  row with covered % and weighted rate against the total rate (✓ / ✗).
- **Place / edit / withdraw bid form** (for guarantors only):
  - Two inputs, share % and rate %, with sliders.
  - Live preview of the ৳ amount and what the group total would become. The preview figures come from
    a server dry-run of the clearing endpoint, not from browser maths.
  - Validation messages for the cap, the ceiling, a closed round, and a member who is not in the group.
- **Borrower view:** sees all bids and can cancel the request. Cannot edit bids.
- **Guarantor view:** sees all bids (or only their own plus totals if sealed bids are chosen, see Open
  decisions) and can bid, edit and withdraw.
- Filters (shop, round, event type), CSV/JSON export (already built in `BiddingLog.tsx`; reuse it).
- **Bidding history page:** list every loan request the shop was in, as borrower **or** guarantor,
  with role, outcome and cleared rate.
- **Notifications and nav badges:**
  - Guarantors: "Your bid is needed (round 2)".
  - Borrower: "X bid 60% at 3.5%".
  - Everyone: "Locked at 4.80%".
  - Everyone: "Round closes in 1 h".

---

## 7. Privacy check (Peer backing → "Privacy check" tab)

Make the page explain and prove what stays private, per loan request:

- **Visibility matrix** (who sees what), as a table:

| Data | Borrower | Guarantors in group | Other shops | Server |
|---|---|---|---|---|
| Borrower's raw sales statement | ✓ | ✗ (only DSCR band) | ✗ | ✓ |
| Engine total rate + reasons | ✓ | ✓ | ✗ | ✓ |
| Each bid (share, rate) | ✓ | ✓ / own-only if sealed | ✗ | ✓ |
| A guarantor's cash balance | ✗ | own only | ✗ | commitment only |
| Solvency proof result (✓ can cover stake) | ✓ | ✓ | ✗ | ✓ |

- **Per-guarantor solvency proof:** reuse the existing ZK commitment / range-proof flow to prove
  "balance ≥ amount guaranteed", without revealing the balance. Show the commitment hash, the proof
  status (verified / not produced) and the time. Never show a fake ✓: if no proof was produced, show
  NOT_PRODUCED.
- **Borrower proof:** "DSCR ≥ threshold" verified without showing the raw statement to guarantors.
- **Access log:** who viewed this request's bids and when (from `bid_events` / an access table).
- The existing privacy-check evidence panel keeps working for the guided demo scenarios.

---

## 8. API (Next.js BFF, `src/app/api/`)

Each endpoint needs input validation, an auth check, an authorization check (RBAC in `src/lib/rbac.ts`
**and** `docs/permissions.md`; add e.g. `loan:request`, `bid:place`, `bid:read`) and tests.

- `POST /api/loan-requests`: create a request. Calls the rate engine and invites the selected
  guarantors (wraps the existing `/api/guarantees`).
- `GET /api/loan-requests`, `GET /api/loan-requests/:id`: the request plus its group, bids, events and
  current clearing state. Only the borrower and group members can read it; anyone else gets 404.
- `POST /api/loan-requests/:id/bids`: place or edit a bid (group member, open round only).
- `DELETE /api/loan-requests/:id/bids/mine`: withdraw a bid.
- `POST /api/loan-requests/:id/cancel`: borrower only.
- `POST /api/loan-requests/:id/consent`: borrower or guarantor signs the locked terms.
- `POST /api/cron/close-rounds`: the scheduled round closer (secret-protected, idempotent).
- Rate limits: reuse `api_rate_limits`. Writes that change status use atomic `updateMany ... where
  status = X` (the pattern in `src/app/api/guarantees/[id]/route.ts`).

---

## 9. Rules you must not break (from CLAUDE.md, contract pack v1.1, ADR-0006)

- **All financial math lives in `api/core/risk_engine.py`**: no rate, share, weighted-average or
  earnings computed in TypeScript or by an LLM. The UI only displays engine outputs.
- **The contract pack is frozen.** Today it fixes the APR at **12.50%**, the peer yield at **1.00%** and
  the per-shop cap at **40%** (`max_alpha_cap`). The 5% total rate and the 60% share in the example
  conflict with that. Propose an **ADR-0007** plus a pack v1.2 change for the integration coordinator.
  Do not edit pack constants yourself.
- Never present simulations or fixtures as live evidence. Missing proofs show `NOT_PRODUCED`.
- Retired claims (Nash equilibrium, Scenario C bailout, empirical backtest wording, fixed utility
  constants) must not return.
- EIP-55 checksummed wallets, bilingual EN + Bangla strings on every new screen, no new dependencies
  without asking (`viem` / `permissionless` are pre-approved).
- Every DB change goes through a migration file, and the migration is applied only after I approve it.
- Shops are auto-approved for now (no admin panel yet). Keep the `NEW_SHOP_STATUS` shortcut.

---

## 10. Extra features I did not ask for but want (add them if you agree, say if not)

1. **Auto-bid helper:** a guarantor can set "bid up to X% at no less than Y%" and the system bids for
   them, using the existing AI agent mandate logic within their limits. It is always labelled
   "auto-bid".
2. **Minimum and maximum group size** (e.g. 2–4 guarantors), plus a reminder to invite more when the
   cover can't reach 100%.
3. **Guarantor exposure dashboard:** total ৳ the shop is currently guaranteeing across all requests,
   compared with its proven solvency.
4. **Reputation:** each shop's on-time repayment record and guarantee history, shown on its node
   (counts only, no private amounts).
5. **Repayment split view:** once funded, show each guarantor's earned fee per instalment, from the
   ledger (engine output).
6. **Default handling preview:** if the borrower misses payments, show how much of each guarantor's
   stake is at risk (from the engine), so guarantors understand the risk before they bid.
7. **Accessibility:** keyboard-navigable map nodes, screen-reader text for every node and bid,
   colour-blind-safe states (icons plus colour).
8. **Mobile layout:** the map collapses to a list on small screens.
9. **Dispute / appeal hook:** reuse the existing appeal flow when a request ends in NO_DEAL.

---

## 11. Tests and done-check

- **pytest:** the rate engine table, clearing (the worked example, over-subscription trimming, ties,
  exactly 100%, exactly the total rate, NO_DEAL after round 3).
- **vitest:** every new route, covering validation, 401/403/404 for outsiders, borrower vs guarantor
  permissions, round-closed, cap, ceiling and concurrent edits.
- **Playwright:** borrower requests ৳10,000, three neighbours accept and bid as in the worked example,
  the map and log update, the group locks at 4.80%, both sides consent, and the escrow runs.
- Run `npm run lint`, `npx tsc --noEmit`, `npm run test:api`, the vitest unit config and
  `npm run test:e2e`, and show the output. Restore `api/data/mfs_lifecycle_demo.db` and
  `mfs_lifecycle_results.json` if test runs change them.
- Report: every file changed and why; anything stubbed or hard-coded; your assumptions.

---

## 12. Open decisions (answer or ask before coding)

1. **Rate meaning:** is the guarantor's bid rate the fee *they earn* on their share, with the borrower
   paying the weighted average (as in the example)? Or is 5% a pool that the guarantors split?
2. **Sealed or open bids:** should guarantors see each other's bids during a round, or only after it
   closes?
3. **Ceiling per bid:** may a single bid exceed the total rate (e.g. Z at 8%) as long as the weighted
   average stays under it?
4. **Per-shop cap:** keep the pack's 40% cap, or change the pack so one shop can take 60%?
5. **Who supplies the money:** do guarantors only guarantee (stake collateral, with the loan funded
   from escrow, as today), or do they actually lend their share?
6. **Round length and the minimum group size.**
7. **Relation to the AI agents:** replace them entirely, or keep them as auto-bidders and as the
   guided-demo seats for signed-out visitors?
