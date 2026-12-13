# ADR-0009: Grameen Bank features: groups, Kendra centre, savings, progressive loans, flexible loan

- **Status:** Accepted for the build (owner approved the four features 2026-12-13). The new rate-table constants are
  **PROPOSED** until the integration coordinator signs them off.
- **Date:** 2026-12-13

## Context

KendraFi is named after the Grameen *Kendra* (centre), but before this ADR it had only the loan-level part of the
model: 2–4 neighbour guarantors per loan, daily instalments, a grace period and (since ADR-0008's amendment) a
default that calls the guarantees. A gap check against the Grameen model found missing: standing groups with a
chair, the centre and its weekly meeting, compulsory savings and a group fund, progressive lending, and the
Grameen II flexible loan. The owner asked for all four to be built end to end.

## Decision

All of it is off-chain, in the test ledger (ADR-0008 Option A). Rules live in `rate-table-v1.2.json → grameen`;
every money figure comes from `api/core/risk_engine.py`.

- **Groups and the centre.** A shop starts a group as its chair and invites 1–4 approved shops from its community.
  The group is ACTIVE once 3 members have joined (Grameen uses 5; 3 is a pilot choice). A shop is ACTIVE in at most
  one group (partial unique index). The community's centre is made with its first group; the centre chief or any
  ACTIVE group's chair records the weekly meeting with every member's attendance. A borrower in an ACTIVE group
  must pick guarantors from that group (`guarantor_not_in_group`).
- **Savings and the group fund.** Members of an ACTIVE group deposit at least ৳50 a week from their wallet;
  `risk_engine.savings_deposit_split` sends 20% to the group fund and the rest to personal savings. Personal
  savings can be withdrawn except while the member repays a loan. The chair can pay a member's arrears from the
  fund (`risk_engine.group_fund_cover`); it is recorded as a normal repayment paid by the fund, and the member owes
  the fund an advance, repaid from the wallet.
- **Progressive lending.** `risk_engine.loan_ceiling` turns the shop's closed loans (ON_TIME, LATE, DEFAULTED) into
  the next loan ceiling: ৳50,000 first, ×1.5 after each on-time loan, ×1.0 after a late one, back to the first and
  blocked after a default, capped at ৳500,000. Request money refuses an amount above it (`ABOVE_LOAN_CEILING`).
- **Flexible loan.** Before grace ends, a borrower can ask once per loan for 7–60 more days with a reason. Every
  accepted guarantor votes within 48 hours; one "no" rejects. On approval the same amount owed is spread over the
  longer tenor (no extra fee) and grace moves with it. An open vote holds the default; an expired vote is closed
  and the default goes ahead. A rescheduled loan counts as LATE for the ceiling.
- **Notifications** for invites, joins, votes, decisions and fund cover use the `notifications` table.

## Consequences

- Migration `20261214000000_grameen` (both folders): 11 tables, two `loan_requests` columns, CHECKs, partial unique
  indexes and deny-all RLS.
- New wallet kinds: `SAVINGS_OUT`, `SAVINGS_IN`, `FUND_REPAY_OUT`.
- New Kendra page (Group · Centre & meetings · Savings & fund); a reschedule panel on Repayment; the ceiling and
  group note on Request money.

## Open

- Sign-off on every `grameen` constant (group size 3–5, ৳50 weekly, 20% to the fund, ৳50,000 first ceiling, ×1.5,
  one reschedule of 7–60 days, 48-hour vote).
- Not built: leaving a group, electing a centre chief, 2-2-1 staggered lending, loan insurance, loan products,
  the Sixteen Decisions, group training. A guarantor's longer exposure after a reschedule earns no extra fee.
