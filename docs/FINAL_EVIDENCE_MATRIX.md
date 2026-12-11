# Final Claim-to-Evidence Matrix (Integration Task I6)

**Frozen:** 2026-12-11 on `integration/release`. **Checker:** `python scripts/verify_release_claims.py` reads the evidence below and scans every active claim surface: this file, `SCORECARD.md`, the pitch script, the one-pager, the submission kit, and the UI source under `src/`.
**Rule:** a claim is spoken or shown only if its row says PASS. A PENDING required claim means the release is not complete. A NARROWED claim is stated in its narrowed form only.

## Required claims

| Claim | Status | Evidence | Narrowed public wording while not PASS |
|---|---|---|---|
| fresh_ci_green | see `verification_summary.json` | `scripts/run_full_verification.py --with-e2e` → `api/data/verification_summary.json`, `docs/VERIFICATION_PROOF.md` | "Local suites green except the pending-evidence gates listed below" |
| contract_suite_green | see summary | Foundry step (`forge test`) | — |
| agent_suite_green | see summary | Pytest agent step (`tests/agents`, incl. I5 fault matrix) | — |
| browser_suite_green | see summary | Playwright step: fixture-contract, unmocked integration, chain-failure | — |
| live_origination_userop | **PENDING** | `contracts/deployment_receipt.json` validated by `scripts/verify_testnet_protocol.py` (does not exist) | "Runs in labelled `[OFFLINE SIMULATION]`; public Base Sepolia receipts pending" |
| borrower_repayment_userop | **PENDING** | same receipt, `repayment` section | as above |
| one_day_default_liquidation | **PENDING** | same receipt, `default` section | "Default liquidation is proven on a local EVM (fault F12, Foundry); public testnet run pending" |
| monsoon_grace_extension | **PENDING** | same receipt, `monsoon` section | "Attested 14-day grace extension is proven locally; public testnet run pending" |
| database_security_proof | **PENDING** | `docs/POSTGRES_SECURITY_PROOF.md` from a disposable-Postgres run (no Docker or DSN here) | "RLS and least-privilege migrations are written and statically tested; live proof pending" |
| independent_red_team | **PASS** (0 unresolved Critical/Important) | `docs/RED_TEAM_PROTOCOL_RESULTS.md`: 25-case backend fault matrix, 5 browser faults, non-author review (2 Critical, 6 Important fixed or narrowed) | "Adversarial fault matrix and an independent review; key-custody and single-relayer limits disclosed" |
| five_fixture_backed_ui_sessions | **PENDING** | `docs/evidence/usability-sessions.json` via `scripts/validate_usability_evidence.py` (0 sessions) | "Usability sessions pending"; no usability metric is claimed |

## Narrowable claims

| Claim | Status | Narrowed wording |
|---|---|---|
| agent_key_isolation / single_relayer | **NARROWED** | Review I3/I5: FastAPI reads all five session keys and sends grace/liquidation with its own relayer key (`deploy/README.md`, THREAT_MODEL T11/T13). Per-agent key isolation and exactly-one-relayer are not claimed. |
| five_integrated_usability_sessions | **NARROWED** | Integrated-backend sessions are recorded separately (`INTEGRATED_PROTOCOL_REVIEW`, `docs/evidence/integrated-usability-sessions.json`); none have been held. Fixture-backed UI sessions are never presented as protocol validation. |
| paymaster_sponsorship | **NARROWED** | EntryPoint v0.7 prefunding; no paymaster or gasless claim. |
| partner_loi | **NARROWED** | Outreach only (`docs/outreach-log.md`); no partnership or LOI is claimed. |

## Always-true boundaries (ADR-0006)

- Valueless test BDTc only: no sale, redemption or fiat backing.
- The canonical facility is fully collateralized (90,462.33 encumbered). Guarantors' cash utility is negative and covered by a capped 400 BDT owner subsidy. It is never described as cash-profitable or as an equilibrium outcome.
- The risk study is a synthetic mechanism simulation, not real-world credit evidence.
- A monsoon gets a one-shot attested 14-day grace extension with no reserve payout. Wash/collusion holds are terminal.
- Replay may be shown only as `[REPLAY OF VERIFIED TESTNET TX]`, with facility and terms hashes identical to a validated receipt. No such receipt exists yet.

## Demo rehearsal (2026-12-11)

| Mode | How rehearsed | Result |
|---|---|---|
| Live (clean start) | Fresh servers and a fresh SQLite ledger per run; `full-stack-journey`, `protocol-lifecycle` and `test_frontend_backend` in the `integration` project | see `docs/VERIFICATION_PROOF.md` Playwright step |
| RPC blocked | `integration-chain-failure` project: live AA-worker gateway pointed at an unreachable worker | Scenario A shows `CHAIN_SETTLEMENT_FAILED` / `[ON-CHAIN ERROR]`, no simulation id, no proof badge, no fixture fallback |
