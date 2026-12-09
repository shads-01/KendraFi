# ADR-0006: Bounded-autonomy blockchain protocol supersedes the legacy specification

- **Status:** Accepted
- **Date:** 2026-12-09
- **Design:** [`docs/superpowers/specs/2026-12-08-kendrafi-bounded-autonomy-protocol-design.md`](../superpowers/specs/2026-12-08-kendrafi-bounded-autonomy-protocol-design.md)
- **Plan:** [`docs/superpowers/plans/2026-12-08-kendrafi-master-roadmap.md`](../superpowers/plans/2026-12-08-kendrafi-master-roadmap.md)
- **Contract:** [`docs/superpowers/contracts/`](../superpowers/contracts/README.md) (contract pack v1.1)

## Context

The legacy `CONTEXT.md` locked behavior and claims that the 2026-12-08 audit found
untrue or unsafe:

- A scripted three-round negotiation ending in `NASH_EQUILIBRIUM_CLEARED`, backed by
  fixed positive "Nash utilities" (+169.85 / +64.12 / +51.40 / −142.60 BDT) that the
  cash economics do not produce. At 1.00% peer yield, cash yield does not cover a 1.5%
  full-loss expected default.
- Scenario C let a Sybil/wash hold flow into `FLASH_BAILOUT_ACTIVE`
  (`triggerBesleyCoateBailout()`): an uncapped reserve payout plus full collateral release.
- No ordinary-default path, so peer collateral never absorbed a loss.
- Synthetic backtest output and a fixed local sigmoid described with empirical and
  "Federated Hetero-LR / FATE" language.
- Hosting assumed Vercel serverless only, so there was no place for long-running agent
  workers or a single serialized relayer.

Spec §24.1 requires this migration to merge before any protocol code changes (the
Phase-0 gate).

## Decision

Adopt the bounded-autonomy protocol design as authoritative. `CONTEXT.md`, `CLAUDE.md`,
`docs/THREAT_MODEL.md`, and `tests/test_doc_consistency.py` are migrated in the same PR.

### Owner decisions (2026-12-08, recorded in design §25 as "all approved")

1. **valueless test BDTc** only: no sale, redemption, fiat backing, exchange, or
   real-money claim (Bangladesh Bank FE Circular 24/2022).
2. **Supersede conflicting legacy requirements** through this ADR plus the spec and test
   migration.
3. **owner-subsidized canonical guarantee**: the canonical 45,000.00 / 45,462.33 facility
   stays fully collateralized (encumbered liquidity 90,462.33); each guarantor's mandate
   authorizes a capped subsidy (400 BDT in the fixtures). Cash yield and expected loss
   are displayed separately; it is never called cash-profitable or a Nash equilibrium.
4. **one always-on Linux worker** host runs the agent workers and the single serialized
   relayer. Next.js stays on Vercel.
5. **`viem` and `permissionless`** are approved runtime dependencies, used after a
   successful provider spike. If paymaster sponsorship is not proven, use EntryPoint v0.7
   prefunding and make no paymaster claim.

### Parallel execution amendment (design §26, owner-requested)

Five leads execute independent plans in separate worktrees/PRs with exclusive file
ownership, coordinated by **contract pack v1.1** (`docs/superpowers/contracts/`, verified
by `tests/test_contract_pack_v1.py`). The pack is frozen after this gate and changes only
through the integration coordinator. Cross-system wiring is deferred to the joint
integration plan; each lead records it in `integration/lead-N-handoff.md`.

v1.1 also resolves two open builder decisions, pending owner confirmation: ordinary grace
is a signed `graceDays` term (canonical 3, public one-day default test 0), and weather
relief stops at a relayer-only, one-shot, attested 14-day `extendMonsoonGrace` with no
reserve payout.

### What becomes authoritative

- Canonical numbers are **demo fixtures** in contract pack v1.1, not universal production
  outputs. Financial math lives only in `api/core/risk_engine.py`.
- Durable states and transaction statuses from `interface-v1.json` (`QUORUM_LOCKED`,
  `NO_DEAL`, `CHAIN_SETTLEMENT_PENDING/FAILED`, `DEFAULTED`, `GRACE_EXTENDED`, …).
- Wash/collusion holds are terminal: no facility, disbursement, relief, or collateral release.
- Ordinary default via `liquidateDefault` after due date plus grace.
- No durable success before a confirmed receipt and post-state read.
- "synthetic mechanism simulation", never empirical validation.

### Retired

`NASH_EQUILIBRIUM_CLEARED`, `FLASH_BAILOUT_ACTIVE`, `triggerBesleyCoateBailout`, the fixed
"Nash utility" constants, `expected_utility_bdt` (now `expected_cash_utility_bdt`),
empirical-performance wording, and FATE/PSI/x402 names applied to local stand-ins.
`BAILED_OUT` survives only so legacy rows load.

## Consequences

- Each lead removes retired terms only from files it owns. `tests/test_doc_consistency.py`
  checks only Lead 5 files until integration, so no lead is blocked by another's
  unconverted file. Lead 3 updates economic documents independently; integration resolves
  final combined wording.
- Historical logs (`KendraFi_BUILD-PROMPTS.md`, `AI_USE_LOG.md`) keep their history and
  gain a retired-terminology notice.
- If this migration were rejected, implementation plans would have to preserve legacy
  behavior and narrow the new claims instead (spec §24.1).
