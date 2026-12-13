# Plan: Grameen Bank features (ADR-0009)

Branch `feat/grameen-features` from `feat/user-page-real`. Test ledger only (ADR-0008 Option A): no real money, nothing on-chain.
Every new money number lives in `rate-table-v1.2.json → grameen` and is **PROPOSED** until the integration coordinator signs off.
All money arithmetic is in `api/core/risk_engine.py`; the BFF only stores what the engine returns.

## Gap check (before this branch)

| Grameen feature | Before | After |
|---|---|---|
| Joint liability, no collateral | ✓ 2–4 guarantors per loan | unchanged |
| Standing 5-member group with a chair | ✗ | **Groups** (3–5 members, chair) |
| Kendra centre + weekly meeting attendance | ✗ | **Centre per community**, meetings with attendance |
| Compulsory savings + group fund | ✗ | **Savings**: weekly deposit split personal / group fund; fund covers arrears as an advance |
| Progressive lending (loan cycles) | ✗ | **Loan ceiling** rises ×1.5 per on-time loan, holds after a late one, resets on default |
| Flexible loan instead of default (Grameen II) | ✗ | **Reschedule**: borrower asks, every guarantor votes, tenor extends once |
| 2-2-1 staggered disbursement, loan insurance, loan products, Sixteen Decisions | ✗ | not in this branch |

## Steps

1. Rate table `grameen` section; engine functions `savings_deposit_split`, `loan_ceiling`, `group_fund_cover` with
   FastAPI endpoints and pytest.
2. Migration `20261214000000_grameen` (both folders): centres, groups, members, meetings, attendance, savings
   accounts, group funds, savings entries, fund advances, reschedules, votes; `loan_requests.rescheduled_count`.
3. `src/lib/kendra-groups.ts` (groups, centre, meetings), `src/lib/savings.ts` (deposit, withdraw, cover, advance
   repay), reschedule + ceiling in `src/lib/loan-requests.ts`. Routes under `/api/groups`, `/api/centre`, `/api/savings`,
   `/api/loan-requests/[id]/reschedule`.
4. Loan rules: amount ≤ ceiling; a borrower in an ACTIVE group picks guarantors from that group; a pending reschedule
   holds the default until it is decided or its vote window ends.
5. UI: new **Kendra** page (Group · Centre & meetings · Savings & fund); reschedule and vote panel on Repayment;
   ceiling on Request money. Bilingual EN + Bangla.
6. Tests (vitest routes, pytest engine), lint, typecheck; ADR-0009; `architecture/12-grameen.md`.
