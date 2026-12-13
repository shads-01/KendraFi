# ADR-0008: Neighbour shops bid on a loan request (off-chain, contract pack v1.2 rate table)

- **Status:** Accepted (owner approved 2026-12-12; Option A)
- **Date:** 2026-12-12

## Context

On Peer backing, a signed-in shop saw five AI agent seats negotiating among themselves. The owner wants the real
neighbour shops who agreed to guarantee a request to negotiate instead: each bids the share of the amount it will
guarantee and the interest rate it wants on that share, and a rule-based engine sets the total rate the bids must
fit under. The frozen pack v1.1 fixes 12.50% APR, a 1.00% peer yield and a 40% per-guarantor cap, and the cap is
also enforced on-chain (`AgentSessionAccount.MAX_STAKE_CAP_BPS = 4000`). Real shops have no smart accounts, while
`executeSyndicateEscrow` needs four agent session-key signatures.

## Decision

- **Off-chain only (Option A).** A human-bid request is negotiated, locked and consented in Postgres
  (`loan_requests`, `guarantee_bids`, `bid_events`, `loan_consents`). It never produces a chain receipt; the UI
  shows `NOT_PRODUCED` for settlement. The final state is `AGREED`, not "funded". The smart contract is unchanged.
- **Rate engine.** `risk_engine.compute_request_rate` reads the borrower's own statement (DSCR via
  `build_risk_report`, daily-inflow CV) and maps DSCR band × CV band × tenor band to a flat total rate from
  `docs/superpowers/contracts/rate-table-v1.2.json`. DSCR < 1.25 or CV > 0.55 is not eligible.
- **Clearing.** `risk_engine.clear_bids` takes each member's latest bid: cheapest rate first, then the earliest,
  then the smaller share; the last accepted share is trimmed to make exactly 100%. LOCKED when cover is 100% and
  the share-weighted rate ≤ the total rate. Otherwise DEFICIT or OVER_RATE opens the next round; after round 3 it
  is NO_DEAL. Integer basis points; weighted rate floors; fees are BDT half-up to the paisa (`money`).
- **Meaning of a bid.** Each guarantor earns its own rate on its own share (flat for the tenor); the borrower pays
  the weighted average. A single bid may exceed the total rate if the average stays under it.
- **Cap.** 60% per guarantor for human groups, enforced off-chain only. The on-chain 40% cap stays for agent seats.
- **Visibility.** Open bidding: the borrower and every group member see each bid live. Other shops see nothing.
- **AI seats.** Remain for the signed-out guided demo (pack v1.1 unchanged) and the existing instant AI quote.

## Alternatives

- Per-shop smart accounts and a variable signer count on-chain (Option B): needed for real settlement; too large
  for the 2026-12-26 deadline and invalidates the current testnet evidence.
- Replace v1.1 constants: breaks the guided demo, `tests/test_contract_pack_v1.py` and the canonical fixtures.

## Consequences

- Two economic regimes coexist: v1.1 for agents/demo, v1.2 rate table for human groups. Both are files in the pack.
- No guarantor stake is locked anywhere; a guarantor's promise is a signed consent record, not collateral.
  Per-guarantor solvency proofs show `NOT_PRODUCED` until shops have balances the ZK flow can commit to.
- Rounds close by deadline (scheduled `/api/cron/close-rounds`, ADR-0004) or as soon as every member has bid in
  the round; any read of an overdue request also closes it (idempotent).

## Addendum 2026-12-12: settlement in the test ledger (Step 3 and Step 4)

- **Lifecycle.** AGREED → DISBURSED → REPAID or DEFAULTED. The borrower releases the payout on Step 3 only after
  ten server-side gates pass again: all parties signed the same terms hash; the stored terms still hash to it; the
  engine re-clears the same bids to the same result; 60% cap and 100% cover; weighted rate ≤ total rate; the
  invoice is the borrower's, covers the amount and names the same supplier (when the reader found them); the
  invoice was not financed before (also a partial unique index); the payee is a KYB supplier whose wallet the
  engine EIP-55-checksums; every party is still APPROVED; nobody in the group has a defaulted loan.
- **Payout and repayments are test-ledger rows** (`loan_disbursements`, `loan_repayments`, append-only,
  `mode = 'SANDBOX_LEDGER'`) with sha256 receipt hashes. No real money moves and nothing goes on-chain; every
  screen that shows them says so. Payment goes to the supplier, never to the borrower.
- **Repayment maths** stays in the engine (`risk_engine.peer_repayment_plan`): equal daily instalments of
  principal + the sum of fees; each payment is principal and interest in the gross ratio; interest goes to each
  guarantor in proportion to its fee; unpaid principal is carried by each guarantor in proportion to its accepted
  share (the default preview). Grace is 3 days (interface-v1 canonical `graceDays`), recorded in rate-table v1.2
  `settlement`. A loan past due + grace with money still owed becomes DEFAULTED (lazy on reads + the cron).
- **Extras.** Auto-bid rules (`loan_auto_bids`, bids marked `source = 'AUTO'`, a typed bid always wins), guarantee
  exposure per shop (`risk_engine.peer_exposure`, set against the shop's own 30-day inflow for display only, not a
  limit), reputation shown as counts only (no score), and "ask again" after NO_DEAL / EXPIRED: a new request on the
  same invoice, re-priced, linked by `appeal_of_id`. The legacy facility appeal flow is not reused: it is tied to
  agent facilities in `facility_ledger`.
- **One live loan per borrower:** a new request is refused while one is open, AGREED or DISBURSED.

## Amendment 2026-12-13: final-round fair split

Manual testing ended in NO_DEAL after three rounds whose bids averaged 13.06% against a 4.50% limit. The last round
now settles instead (`rate-table-v1.2.json` `final_round.mode = FAIR_SPLIT`, `risk_engine.clear_bids`):

- **Short cover:** every offered share grows pro rata to 100% (water-fill, none above the 60% single cap; leftover
  whole bps to the largest remainders).
- **Over the rate:** one rate ceiling `c`, the highest whole bps with `Σ shareᵢ · min(rateᵢ, c) ≤ limit · 100%`
  (exact, so the borrower never pays more than the limit). Bids under `c` keep their rate; bids above are paid `c`.
- Rounds 1–2 publish `c` in the OVER_RATE hint so neighbours can reprice toward it themselves.
- NO_DEAL remains only when too few shops bid to reach 100% under the cap. Every party still signs the settled
  terms, so a member who rejects a scaled share or capped rate can let consent expire.

## Amendment 2026-12-13: shop wallets (test ledger)

Each shop gets a wallet (`wallets` + append-only `wallet_entries`, migration `20261213200000_wallets`). Approved
by the user: a neighbour loan lands in the borrower's wallet (`LOAN_IN`) and is paid on to the invoice supplier in
the same transaction (`SUPPLIER_OUT`), so the supplier-payout gate is unchanged; repayments are debited from the
wallet (`REPAY_OUT`, refused when short); each backer's fee is credited on REPAID (`FEE_IN`). bKash, Nagad,
Rocket and Upay top-ups/cash-outs and shop-to-shop transfers are simulated (`SBX-` references): no payment-service
API is called and no real money moves. Limits live in `rate-table-v1.2.json` `wallet`. Debits are conditional
UPDATEs plus a `balance_bdt >= 0` CHECK; every move carries an idempotency key. Defaults do not yet debit backers.

## Amendment 2026-12-13: demo autopilot

Approved by the user for the judges' demo. On Peer backing the borrower's **Auto-run to agreement** button walks a
request to AGREED one step per call (`{action: "autopilot"}` on `POST /api/loan-requests/:id`,
`src/lib/loan-autopilot.ts`): asks again on NO_DEAL / EXPIRED, accepts each pending invite, bids for each member,
signs for each party. It stops at AGREED; payout and repayment stay manual.

- **Off unless `DEMO_AUTOPILOT="true"`** (local and the judges' host only); otherwise the action is unknown (400).
- **Never passes as a shop's choice:** bids are `source = AUTO`, events are `actor_kind = SYSTEM` with
  `payload.autopilot = true`, and the log prefixes them "Autopilot:".
- **Bids use pack limits only:** equal shares; round 1 rates spread between the engine's total rate and
  `max_bid_rate_bps` (engine answers OVER_RATE and publishes the ceiling); round 2 bids the ceiling, which locks.
  Checked against `risk_engine.clear_bids` for 2–4 members and every rate-table total. Bids still pass `parseBid`.

## Amendment 2026-12-13: default settles against the guarantees

**Decision.** When a neighbour loan defaults, each accepted guarantor's guarantee is called for their share of the
unpaid principal, debited from their test-ledger wallet up to its balance. The borrower is fined `default.fine_bps`
(200 bps) of everything still owed, debited up to its balance and paid on to the guarantors. Wallet shortfalls are
recorded, not forced. All amounts come from `risk_engine.peer_default_settlement`. Every party is notified through a
new server-side inbox (`notifications` table, migration `20261213300000_notifications`), and a Defaults page lists the
results. This replaces the earlier "default does not debit wallets" note.

**Demo.** With `DEMO_AUTOPILOT=true`, the Repayment page can auto-pay every instalment, or skip payments and run the
real default at the end of grace. That default is logged as `demo: true` with the date the engine was asked about.

**Open.** The fine rate (2%) is a new constant in rate table v1.2 and needs the integration coordinator's sign-off.
The borrower's remaining debt to the guarantors after a call (recourse) is not tracked yet.
