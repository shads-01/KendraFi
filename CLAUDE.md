# Project: KendraFi

> Single source of truth for agent memory. Keep `AGENTS.md` pointing here; update this
> file every time a stack decision, command, or project phase changes.

## What this product does

KendraFi is a competition entry (International AI Builders Congress 2026 — FinSphere AI / SME Capital Engine)
for SME micro-guarantee lending in Bangladesh: five autonomous AI merchant agents form a
peer-guarantee syndicate (*Kendra*), clear liability through a 3-round Contract Net
Protocol, and settle on-chain via full-terms EIP-712 consent and EntryPoint v0.7 UserOperations
into a fully collateralized escrow using valueless test BDTc — with zero-LLM-math risk engines
and four-tier zero-trust security. Users (judges) watch live scenario demos.

**Master specification:** `CONTEXT.md`, governed by ADR-0006 (bounded-autonomy protocol,
`docs/decisions/ADR-0006-bounded-autonomy-protocol.md`). Canonical numbers are demo fixtures in
contract pack v1.1 (`docs/superpowers/contracts/`); the pack wins where constants conflict.

## Stack (do not change without asking)

- Frontend: Next.js 15 (App Router) + TypeScript + Tailwind CSS 3 (light design system, `DESIGN.md`)
- Backend: Next.js API routes (Zero-Trust BFF, `src/app/api/kendra/`) + Python FastAPI serverless (`api/`)
- Database: Supabase Postgres (RLS; private cashflows are service-role only)
- Auth: Supabase Auth + HMAC-SHA256 Zero-Trust gateway (30s anti-replay) between BFF and FastAPI
- Contracts: Solidity 0.8.20 (`paris` EVM — never newer; breaks FISCO BCOS), Foundry, Base Sepolia
- Hosting: Vercel (Next.js + Python runtime, <65 MB bundle) plus one always-on Linux worker for
  the agent workers and the single serialized relayer (ADR-0006)
- Account abstraction: canonical EntryPoint v0.7 via `viem` + `permissionless` (approved, ADR-0006);
  EntryPoint prefunding if paymaster sponsorship is not proven
- Financial math: pure NumPy in `api/core/risk_engine.py` — **zero LLM math, ever**

## Architecture

- **Modular monolith** (ADR-0002): Next.js 15 BFF (`src/app/api/`) + FastAPI core (`api/`) + Foundry contracts (`contracts/`) ship as one deployable unit.
- **BFF ↔ FastAPI bridge** (ADR-0003): HMAC-SHA256 signed calls (`X-ZeroTrust-Signature`, `X-ZeroTrust-Timestamp`, 30s anti-replay) via `PYTHON_RISK_ENGINE_URL`.
- **Background jobs** (ADR-0004): scheduled (Supabase pg_cron / Vercel Cron), never in-request.
- Full component diagram, stack per layer, cost, risks: `/docs/architecture.md`. ADR log: `/docs/decisions/`.
- Folder structure: `src/` (Next BFF + views) · `api/` (FastAPI Tier 0–5) · `contracts/` (Foundry) · `supabase/` (RLS migrations) · `prisma/` (models) · `tests/` (pytest) · `docs/` (traces/plans).

## Rules

- Never commit secrets. All secrets go in environment variables, documented in `.env.example`.
- Locked constants (45,462.33 BDT, DSCR 1.6800, 90,462.33 capital stack, …) now live in contract pack v1.1
  (`docs/superpowers/contracts/`, checked by `tests/test_contract_pack_v1.py`). Never hardcode a financial
  number that is not in the pack or `CONTEXT.md`, and never re-derive or alter them. The pack is frozen;
  only the integration coordinator changes it.
- Financial math lives only in `api/core/risk_engine.py` (zero LLM math); other code injects it.
- Never present fixtures, replays, or simulations as live evidence. Retired claims (Nash equilibrium,
  Scenario C bailout, empirical backtest wording, fixed utility constants) must not return — see ADR-0006.
- Every new API endpoint needs: input validation, auth check, authorization check, tests.
- Every database change goes through a migration file (`supabase/migrations/`). Never edit the DB by hand.
- Run lint, typecheck and tests before saying a task is done — use the done-check below.
- Ask before adding a new dependency (`api/requirements.txt` excludes scipy/sklearn deliberately).
  `viem` and `permissionless` are the only pre-approved new runtime dependencies.
- Prefer small, reviewable changes. One feature per branch.
- Wallet addresses must be EIP-55 checksummed before any web3 use.
- Keep UI strings bilingual `EN + Bangla` for judge-facing surfaces.

## Commands

- Dev: `npm run dev`
- Build: `npm run build`
- Lint: `npm run lint`
- Typecheck: `npx tsc --noEmit`
- Tests: pytest — `.venv/Scripts/python -m pytest tests/` (or `npm run test:api`) · auth — `npm run test:auth` (vitest, needs Docker) · e2e — `npm run test:e2e` (Playwright)
- Sandbox data: `npm run generate:sandbox`
- Contracts: `forge test` from `contracts/`
- MCP server: `python mcp-server/kendrafi_mcp.py` (stdio; `pip install mcp`; registered in `opencode.jsonc`)

## Working loop (every non-trivial task)

1. [ ] Plan first, code second — write the plan, propose before editing.
2. [ ] Review the plan (catch bad decisions cheaply).
3. [ ] Implement in small steps, on a branch.
4. [ ] Verify own work: run lint, typecheck, tests; show output.
5. [ ] Review the diff before merging.
6. [ ] Record the decision in this file or `/docs/decisions/`.

## Universal done-check ("don't fool me" prompt)

Append to any big task, and satisfy before claiming completion:

> Before you say this is done:
> 1. Run lint, typecheck and the full test suite, and show me the output.
> 2. List every file you changed and why.
> 3. List anything you skipped, stubbed, mocked or hard-coded.
> 4. List assumptions you made that I should confirm.
> Do not describe work as complete if any test is failing or skipped.

## Architecture decisions

See `/docs/decisions/` for the ADR log of decisions and why they were made.

## Current phase

Admin panel P0 (ADR-0010, design `docs/superpowers/specs/2026-12-15-admin-panel-p0-design.md`) on `feat/admin-panel`:
KYB review (hash-bound, race-safe), scoped shop directory and detail, overview, audited suspension and reinstatement,
audit viewer, MFA enrolment. New shops launch as `PENDING_REVIEW`; the direct-SQL `scripts/review-shop.mjs` is retired.
Implementation complete; repository release is **not** done: the real-PostgreSQL suites, `test:auth`, `test:e2e`,
`test:e2e:admin` (Task 12 needs `E2E_ADMIN_*` infrastructure) and `forge test` were not run in the last session.
Test ledger only. Architecture: `architecture/13-admin.md`.

Grameen features (ADR-0009, approved 2026-12-13) on `feat/grameen-features`: groups with a chair, the Kendra centre and
weekly meetings, savings + group fund, loan ceiling by cycle, flexible-loan reschedule. Rules: `rate-table-v1.2.json →
grameen`, all PROPOSED until the integration coordinator signs off. Test ledger only.

Human peer bidding (ADR-0008, Option A, approved 2026-12-12) is built on `feat/user-page-real`: shops bid share and
rate, the engine clears, everyone signs, Step 3 runs ten gates and pays the supplier in the **test ledger**, Step 4
records repayments with the engine's split. Nothing of it settles on-chain. Rules: `docs/superpowers/contracts/rate-table-v1.2.json`.

Bounded-autonomy protocol build (ADR-0006, approved 2026-12-08). **Final deadline: 2026-12-26** (Congress Day;
the Nov 20 preliminary round is done). Five leads execute in parallel worktrees/PRs with exclusive file
ownership per `docs/superpowers/plans/2026-12-08-kendrafi-master-roadmap.md`, coordinated by contract pack v1.1.
Phase-0 gate = Lead 5 Task D1 (this spec migration) merged to `main`; every lead branches from it. Each lead's
handoff goes in `integration/lead-N-handoff.md`; the joint integration/release plan
(`docs/superpowers/plans/2026-12-08-kendrafi-integration-release.md`) owns wiring, public testnet evidence,
and the release freeze. The product is not done until integration is complete.

## Subagent SOPs

Reusable subagent instructions (planner, security reviewer, test reviewer) live in
`docs/agent/subagent-sops.md`. Slash commands live in `.claude/commands/`.
