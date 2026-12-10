# Lead 4 — Product/UI Handoff

Branch: `feat/product-ui`. Base: `main` (contract pack v1.1). Standalone: every
check below runs from this branch alone; the FastAPI backend is mocked with the
v1.1 fixtures only.

## Owned exports

| Export | File | Notes |
| --- | --- | --- |
| `parseExecutionResult(input: unknown): EscrowExecutionResult` | `src/lib/execution-result.ts` | Hand-written validation (no schema dependency). Throws `ExecutionResultError(field, message)`. Rejects transient `SUCCESS` and non-durable statuses. |
| `toLiveChainReceipt(result)` | `src/lib/execution-result.ts` | Maps API evidence to the page receipt; absent chain evidence becomes `NOT_PRODUCED`. |
| `hasNegotiationEvidence`, `hasVerifiedProof` | `src/lib/execution-result.ts` | Gate CNP/ZK panels on real evidence. |
| `LiveChainReceipt`, `LiveCnpMessage`, `LivePeerVote`, `LiveSigner`, `RepayReceipt` | `src/lib/execution-result.ts` | Re-exported from `src/data/kendraData.ts` so no component defines its own copy. |
| v1.1 types (`DurableState`, `TransactionMode`, `TransactionResult`, `RiskReport`, `EscrowExecutionResult`, …) | `types/index.ts` | Mirrors `docs/superpowers/contracts/interface-v1.json` v1.1. |

## Expected API mapping (integration must wire)

The UI parses the response of `POST /api/kendra/execute` (BFF → FastAPI) as an
**`EscrowExecutionResult`** with these paths:

| UI need | API field |
| --- | --- |
| Durable state badge | `status` (must be a `DurableState`, never `SUCCESS`) |
| Negotiation log | `cnp_negotiation_log[]` (`expected_cash_utility_bdt`, `QUORUM_LOCKED`) |
| Vote table / subsidy | `peer_votes[]` (`utility.*`, `authorized_subsidy_bdt`) |
| ZK card | `zk_proof` (nullable; proof card only when 16 bit proofs + `dscr_verified_ge_125`) |
| Risk figures | `risk_report` (nullable; `dscr`, `status`, `entropy_metrics`) |
| Chain evidence | `tx_result` (nullable; `tx_mode`, `status`, `signer_proofs[]`) |
| Capital stack | `capital_stack_bdt` |
| Installment ticks | `ledger.tenor_days`, `ledger.installments_count` |
| Intercepts | `intercept_logs[]` (`reason`) |
| Custom OCR provenance | `extracted_intent.raw_ocr_text`, `extracted_intent.supplier_id`, `perception_source` |
| Repayment | `POST /api/kendra/repay` → `onchain_tx`, `peer_yield_distribution` |
| Restore on reload | `GET /api/kendra/ledger?facility_id=…`, `GET /api/kendra/appeal?facility_id=…` |

Python side (Lead 2) must re-export through `api/core/schemas.py`:
`DurableState`, `TransactionResult`, `RiskReport`, `CNPWallMessage.expected_cash_utility_bdt`,
`PeerAgentVote.utility` + `authorized_subsidy_bdt`, and nullable `zk_proof` / `tx_result` / `risk_report`.
`api/core/schemas.py` still emits the legacy names until Lead 2's PR lands; this branch
does not edit it.

## Deviations recorded

1. **Address validation is shape-only.** `parseExecutionResult` checks `0x` + 40 hex.
   Full EIP-55 checksumming needs keccak (no new dependency approved), so the BFF must
   checksum addresses with `Web3.to_checksum_address()` before sending.
2. **`tx_hash` is validated as `0x` + 64 hex** per interface v1.1 (not a 20-byte address).
3. **No block number / gas used in v1.1.** The receipt no longer displays either;
   the previous `Block #…` line is removed rather than filled with `0`.
4. **`BAILED_OUT` is legacy-only**, so it is deliberately absent from `DURABLE_STATES`.
5. `PIECE`s of the protocol that v1.1 does not carry (MDR, block/gas) are derived only
   from real fields (`principal_bdt - net_supplier_payout_bdt`) or omitted.

## Commands used (fresh run, this branch)

```bash
npx vitest run --config tests/frontend/vitest.config.ts
npx tsc --noEmit
npm run lint
```

`package.json` already exposes `test:ui` → `vitest run --config tests/frontend/vitest.config.ts`
(added by Lead 5); no root-manifest change is requested.

## Integration-only checks (not claimable from this branch)

- Replace fixture responses with live FastAPI output and re-run the evidence suite.
- Confirm EIP-55 checksums survive the BFF hop.
- Confirm `tx_mode = LIVE_AA_USEROP` and receipt timeouts surface as
  `CHAIN_SETTLEMENT_PENDING`, which the UI shows as pending, never success.
- Usability sessions are fixture-backed UI reviews only (see F5 section below).

## Task status (F1–F5)

| Task | Status | Commit |
| --- | --- | --- |
| F1 shared v1.1 types + runtime parser | Done | `feat: parse complete execution evidence with shared types` |
| F2 evidence-only rendering (`ExecutionEvidencePanel`, `ScenarioStatus`) | Done | `fix: render only evidence produced by the active execution` |
| F3 facility-keyed workflows, races, reload rehydration | Done | `fix: preserve facility identity across custom and persisted workflows` |
| F4 mandate / capital-stack / simulation-scope views | Done | `feat: explain mandates capital and simulation limits truthfully` |
| F5 usability evidence gate | **PENDING by design** | `docs: add consented fixture-backed merchant UI evidence` |

### F5 pending state (deliberate)

- `scripts/validate_usability_evidence.py` + `tests/test_usability_evidence.py`
  enforce five real consented `FIXTURE_BACKED_UI_REVIEW` sessions. Today they
  correctly fail with `EVIDENCE_PENDING` (`docs/evidence/usability-sessions.json`
  is an empty skeleton; `docs/research/ui-usability-findings.md` is a template).
- The five sessions are blocked on real participants (Karwan Bazar retailers,
  per `docs/USABILITY_PILOT_PROTOCOL.md` §0–§3). Nothing was invented.
- After the sessions: record them in `docs/evidence/usability-sessions.json`,
  fill `docs/research/ui-usability-findings.md`, and re-run the gate.

### Known blocked test

`tests/e2e/full-stack-journey.spec.ts` requires the live FastAPI backend
(uvicorn on :8000). This worktree has no Python venv, so it could not run here;
it is an integration-phase check, not a claimable branch result. All 10 mocked
Playwright tests, 10 vitest unit tests, lint, and typecheck pass on this branch.

### Deviations recorded (F2–F4)

6. **Static fallback data deleted.** `CNP_MESSAGES`, `ZK_PROOF_SUMMARY`, and
   `EIP712_SIGNERS` were removed from `src/data/kendraData.ts` (nothing consumed
   them after F2; this also removed the `NASH_CLEARED` overclaim).
7. **CNP/ZK/signers render inside their existing tabs** via
   `ExecutionEvidencePanel`; the test clicks the tab first.
8. **Durable-state badge shows the raw state code** next to the plain-language
   label so `SYBIL_WASH_COLLUSION_HOLD` etc. are greppable on screen.
9. **Reload rehydration reads only the server ledger/appeals** for a remembered
   facility id (`localStorage` stores id + mode, never evidence).


## Integration coordinator addendum (Task I1, 2026-12-10)

Recorded by the integration coordinator from git; the lead's own text above is unchanged.

### Branch and commit range

`feat/product-ui`, range `0a1a716..38e9c17`:

- `d55f575 feat: parse complete execution evidence with shared types`
- `f3e42e3 fix: render only evidence produced by the active execution`
- `b057499 fix: preserve facility identity across custom and persisted workflows`
- `a9a4ee5 feat: explain mandates capital and simulation limits truthfully`
- `38e9c17 docs: add consented fixture-backed merchant UI evidence`
