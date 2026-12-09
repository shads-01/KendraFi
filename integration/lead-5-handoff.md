# Lead 5 Handoff — Security, Infrastructure, and Delivery

Branch: `feat/security-delivery`. This file follows the master roadmap's Lead Handoff Contract
and is updated as each Lead 5 task (D1–D…) lands.

## Task D1 — Phase-0 gate: specification migration (2026-12-09)

### 1. Branch and commit range
`feat/security-delivery`, branched from `main` at `6e7fa3b`. D1 is one commit:
"docs: approve bounded-autonomy protocol specification". It is opened as the Phase-0 gate PR to `main`.

### 2. Exported artifacts and fixtures consumed
- `docs/decisions/ADR-0006-bounded-autonomy-protocol.md`: the five owner decisions, the parallel-execution
  amendment, the authoritative rules, and the retired terms.
- `CONTEXT.md`: the migrated master spec. Canonical numbers are contract pack v1.1 fixtures (the pack wins), with
  durable states, the full-terms `FacilityTerms` Solidity interface (`liquidateDefault`, `extendMonsoonGrace`),
  Scenario C as a terminal hold, and the Linux-worker hosting boundary.
- `CLAUDE.md`: stack (Linux worker, `viem`/`permissionless`), rules (pack v1.1 locks constants; math only in
  `api/core/risk_engine.py`), and current phase (deadline 2026-12-26, five-lead parallel execution).
- `docs/THREAT_MODEL.md`: rows T11–T18 for agent custody, terms binding, relayer state, monsoon/bailout,
  wash holds, default, the Linux worker, and the ERC-4337 path. All are marked **pending** proof.
- `tests/test_doc_consistency.py`: 6 new tests. Retired-term checks cover only Lead 5 files.
- Contract pack v1.1 (`docs/superpowers/contracts/**`, `tests/test_contract_pack_v1.py`) is committed
  unchanged, exactly as prepared.

### 3. Tests run
`python -m pytest tests/test_doc_consistency.py tests/test_contract_pack_v1.py -q` → 14 passed (see the PR body
for the full output). External checks: none in D1.

### 4. Deviations / notes for other leads
- `CONTEXT.md` Rule 5 keeps `CF_proj,1 = 76,376.71` (legacy derivation), while `canonical-result-v1.json`
  has `risk_report.projected_net_cashflow_bdt = 76378.7`. The pack wins per `CONTEXT.md` precedence.
  **Lead 3** to reconcile; integration fixes whichever is wrong.
- The two legacy tests in `tests/test_doc_consistency.py` remain. They read `docs/traces/scenario_*_trace.json`,
  `docs/INVESTOR_ONE_PAGER.md`, `docs/SCALABILITY_NRB_DEPLOYMENT.md`, `POSITIONING.md`, and
  `docs/system-design.md`, and assert only that no false live-settlement claims appear. If Lead 2 renames
  `scenario_c_bailout_trace.json`, integration must update that test.
- Legacy code labels such as `X402_UNVERIFIED_SUPPLIER_ADDRESS` and `psi_supplier_hmac_hex` are not renamed
  in the spec (other leads own the code); `CONTEXT.md` describes them as labels, not as protocols.

### 5. Integration wiring still required
- After all PRs merge, extend `ACTIVE_LEAD5_SPEC_FILES`/`RETIRED_TERMS` checks in
  `tests/test_doc_consistency.py` to the whole repository's active docs (excluding historical logs).

### 6. Files another owner/integration must touch
- Lead 2: `api/core/schemas.py` (`CNPWallMessage`, `PeerAgentVote`, `EscrowExecutionResult` → interface v1.1).
- Lead 3: economic documents that still state Nash utilities or empirical wording.
- Lead 4: `types/index.ts` and UI strings for the retired terms.

### 7. Secrets/resources
None for D1.

### 8. Claims that must not be made yet
Every T11–T18 control in the threat model remains unproven until the owning lead's tests and the
integration phase pass. Do not cite them as verified.

## Task D2 — Reproducible root tooling (2026-12-09)

### 1. Commit
`ci: add reproducible root verification tooling`, on `feat/security-delivery` after the gate merge (`0454a76`).

### 2. Exported artifacts
- `requirements-dev.txt`: test-only Python deps (`pytest`, `eth-tester[py-evm]`, `py-evm`, `py-solc-x`,
  `scikit-learn`), exact pins. `eth-tester`/`py-evm` are pre-release pins because the stable lines do not
  resolve with web3 8.x.
- `scripts/compile_contracts.py`: solc 0.8.20 / `paris`, writes `contracts/out/`; no deployment.
  `scripts/deploy_and_verify_contracts.py` now calls it instead of its own copy.
- `scripts/run-python.js`: cross-platform launcher used by `generate:sandbox` and `test:api`.
- Root aliases: `spike:aa`, `test:aa`, `test:ui`, `worker:build`, `worker:start` (strings from the roadmap).
- `src/app/fonts.ts` uses `next/font/local`; OFL font files and licenses in `public/fonts/`.
- CI: `api` job sets up Node 22 + `npm ci`, installs both requirement files, compiles contracts before
  pytest; `web` job runs `test:aa`/`test:ui` behind `hashFiles` guards; new `e2e` job installs Chromium.

### 3. Tests run (local, Python 3.14 venv, Node 24)
- Baseline on a clean `origin/main` worktree: EVM tests **skipped** ("Compiled contract artifact missing").
- After: `tests/test_root_tooling.py` 4 passed; EVM suites 26 passed against compiled bytecode;
  full `npm run test:api` 148 passed; `npm ci`, `prisma generate`, `lint`, `typecheck`, `build` clean; build
  emits 12 local font files and no Google Fonts URL.
- **Not run here:** the GitHub Actions workflow itself, `forge test` (Foundry not installed), Playwright e2e.

### 5. Integration wiring still required
- I5: remove the `hashFiles` guards so missing `tests/aa`/`tests/frontend` configs fail loudly.
- The new `e2e` CI job has never run; it may need env (Supabase unset paths) adjustments on first run.

## Task D3 — Worker hardening and database isolation (2026-12-09)

### 2. Exported artifacts
- `deploy/kendrafi-worker.service` (single serialized relayer, not a template unit) and
  `deploy/kendrafi-next.service` (optional self-hosted BFF, no chain keys): unprivileged `kendrafi` user,
  no capabilities, `ProtectSystem=strict`, private tmp/devices, `UMask=0077`, restart limits,
  secrets only via `/etc/kendrafi/*.env`.
- `deploy/README.md`: install, separate key environments, URLs, firewall, health, backup/restore,
  rollback, secret rotation. Runbooks updated with worker sections.
- `.env.example`: adds `BUNDLER_RPC_URL`, `PAYMASTER_RPC_URL`, `MFS_WEBHOOK_SECRET`,
  `ALLOW_DEMO_SIMULATION="false"`, `KENDRA_*` runtime variables (all names already read by code).
- `scripts/verify_postgres_security_live.py`: `--dsn` is now **required** (the old fallback to `.env`
  `DIRECT_URL` would have run migrations and written rows on the live project). Adds denied-read probes for
  `merchant_private_cashflows` and `mfs_webhooks`, `process_mfs_payment_atomic` denial, and UPDATE/DELETE
  immutability probes.

### 3. Tests run
- `python -m pytest tests/deployment -q` → 6 passed. `systemd-analyze verify` parses both units (only
  complaint: `/usr/bin/node` absent on the dev machine, which uses nvm).
- **Live DB verification: PENDING.** Docker was not running, so no disposable Postgres was available;
  `docs/POSTGRES_SECURITY_PROOF.md` says `PENDING` and gives the exact commands. `npm run test:auth`
  (also Docker-based) was **not run**.

### 5. Integration wiring still required
- Worker health: **PENDING_INTEGRATION** until Lead 1's `worker/dist/server.js` and health endpoint exist.
- Lead 1 names the worker HMAC/port variables; add them to `.env.example` and `worker.env`.
- Lead 2 adds per-agent units loading `/etc/kendrafi/agent-0N.env`.

### 8. Claims that must not be made yet
- Do not cite database isolation as verified until the proof file shows a real `PASS` run.
- Do not claim worker health or a running relayer.
