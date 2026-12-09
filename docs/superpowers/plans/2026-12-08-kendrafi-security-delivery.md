# KendraFi Security, Infrastructure, and Partner Readiness Plan

> **For agentic workers:** Recommended sub-skill: superpowers:subagent-driven-development inside the `feat/security-delivery` worktree (the superpowers plugin is not installed here as of 2026-12-09; install it, or execute the tasks in order by hand with one commit per task). Steps use checkbox (`- [ ]`) syntax for tracking. This file is independently executable without the other four PRs.

**Goal:** Establish the authoritative specification, reproducible root tooling, hardened worker/database configuration, and documented partner/integration readiness while other leads build independently.

**Architecture:** Lead 5 owns specification, root manifests/CI, local-font determinism, hosting, database security, and partner research. Other leads use the v1 contract pack and never depend on this branch's unfinished files. Integrated protocol tests and final release claims are deliberately excluded from this standalone plan and owned by the joint integration/release plan.

**Tech Stack:** GitHub Actions, Node 22, Python 3.11, Foundry, Docker/Postgres/Supabase, Linux/systemd, Vercel, Playwright, existing verification scripts.

**Spec:** `docs/superpowers/specs/2026-12-08-kendrafi-bounded-autonomy-protocol-design.md` and `docs/superpowers/plans/2026-12-08-kendrafi-master-roadmap.md`

## Global Constraints

Follow the master roadmap. Do not modify production data for verification, commit secrets, self-certify independent review, or label simulated/replayed/provider integrations as live production. Do not edit other leads' implementations or claim full integrated CI before the integration phase.

## Standalone Execution Contract

Work only in `feat/security-delivery`. Own only the Lead 5 files listed in the master roadmap. Add root aliases `spike:aa`, `test:aa`, `test:ui`, `worker:build`, and `worker:start` from the contract pack without requiring the corresponding implementation files to exist yet. Do not run or report a full integrated suite as part of this branch's definition of done. Put integration-required configuration and pending checks in `integration/lead-5-handoff.md`.

## Review Focus

- Fresh-checkout tooling must not rely on pre-existing Prisma output, contract artifacts, browser binaries, or undocumented packages.
- Standalone CI configuration is not evidence that unmerged code passes; only actual executed checks may be reported.
- The worker singleton must be real after integration, with one serialized relayer and no public simulation override.
- Live database verification uses a disposable instance and tests allowed and denied roles.
- Partner claims require real sources/artifacts; research and outreach are not LOIs.

---

### Task D1: Migrate the authoritative specification and claim tests (Phase 0 gate)

**Owner:** Lead 5 — must merge to `main` by Dec 10, before any other lead commits protocol code (spec §24.1; master roadmap Phase 0 Gate)  
**Files:**
- Create: `docs/decisions/ADR-0006-bounded-autonomy-protocol.md`
- Modify: `CONTEXT.md`
- Modify: `CLAUDE.md`
- Modify: `docs/THREAT_MODEL.md`
- Modify: `tests/test_doc_consistency.py`
- Modify: `KendraFi_BUILD-PROMPTS.md`, `AI_USE_LOG.md` (retired-terminology notice at the top only)
- Merge with: `docs/superpowers/contracts/**` v1.1 and `tests/test_contract_pack_v1.py` (already prepared; no edits)
- Create: `integration/lead-5-handoff.md`

**Interfaces:**
- Produces: approved specification, state/economic vocabulary, worktree/hosting rules, and doc tests that reject retired claims without editing Lead 3's economic documents.

- [ ] **Step 1: Write failing specification-consistency tests**

```python
def test_protocol_spec_uses_approved_truth_boundaries():
    context = read("CONTEXT.md")
    assert "valueless test BDTc" in context
    assert "QUORUM_LOCKED" in context
    assert "SYBIL_WASH_COLLUSION_HOLD" in context
    assert "NASH_EQUILIBRIUM_CLEARED" not in context
    assert "one always-on Linux worker" in context
```

- [ ] **Step 2: Confirm legacy requirements fail**

Run: `python -m pytest tests/test_doc_consistency.py -q`
Expected: FAIL because current files lock Nash utilities, unsafe Scenario C behavior, and Vercel-only assumptions.

- [ ] **Step 3: Record the approved migration**

Write the ADR linking the approved design and recording all five owner decisions plus the parallel-PR execution amendment. Update `CONTEXT.md`/`CLAUDE.md` so canonical numbers are fixtures, the Linux worker is allowed, `viem`/`permissionless` are approved, and new states/evidence rules are authoritative. Update `CLAUDE.md`'s "Current phase" (deadline 2026-12-26, five-lead parallel execution) and "Rules" (locked constants now live in contract pack v1.1; financial math only in `risk_engine.py`). Update the threat model for new agent/chain/hosting boundaries, including the relayer-only monsoon extension and the removed bailout. `tests/test_doc_consistency.py` checks only Lead 5–owned files until integration, so it cannot fail on another lead's unconverted file. Lead 3 independently updates economic documents; integration resolves the final combined wording.

- [ ] **Step 4: Verify owned documentation and claim tests**

Run: `python -m pytest tests/test_doc_consistency.py tests/test_contract_pack_v1.py -q`
Expected: PASS for owned specification/threat files and the v1.1 pack; no contradictory active requirement remains in those files.

- [ ] **Step 5: Commit before other leads' integration**

```bash
git add docs/decisions/ADR-0006-bounded-autonomy-protocol.md CONTEXT.md CLAUDE.md docs/THREAT_MODEL.md tests/test_doc_consistency.py KendraFi_BUILD-PROMPTS.md AI_USE_LOG.md docs/superpowers/contracts tests/test_contract_pack_v1.py integration/lead-5-handoff.md
git commit -m "docs: approve bounded-autonomy protocol specification"
```

---

### Task D2: Make root tooling reproducible without requiring other PRs

**Owner:** Lead 5  
**Files:**
- Create: `requirements-dev.txt`
- Create: `scripts/compile_contracts.py`
- Create: `scripts/run-python.js`
- Modify: `.github/workflows/ci.yml`
- Modify: `package.json` and `package-lock.json`
- Modify: `src/app/fonts.ts`
- Create: `public/fonts/README.md` plus licensed self-hosted font files
- Modify: `playwright.config.ts`

**Interfaces:**
- Produces: explicit test dependencies, deterministic contract compilation, cross-platform Python commands, self-hosted fonts, browser setup, and root aliases `spike:aa` (`node scripts/spike_aa_provider.mjs`), `test:aa` (`vitest run --config tests/aa/vitest.config.ts`), `test:ui` (`vitest run --config tests/frontend/vitest.config.ts`), `worker:build` (`npm --prefix worker ci && tsc -p worker/tsconfig.json`), `worker:start` (`node worker/dist/server.js`).

- [ ] **Step 1: Add clean-environment tooling checks**

```yaml
- run: python -m pytest -q
- run: npm run typecheck
- run: npm run test:aa
  if: hashFiles('tests/aa/vitest.config.ts') != ''
- run: npm run test:ui
  if: hashFiles('tests/frontend/vitest.config.ts') != ''
- run: npm run build
- run: npx playwright install --with-deps chromium && npm run test:e2e
```

Document that current API CI lacks `eth_tester` and Node setup for cross-runtime tests, and web CI can fail in Google `next/font` loading. These are requirements for integration CI, not a claim that other branches already pass. The `hashFiles` guards keep Lead 5's PR and `main` green until the Lead 1/Lead 4 configs land, then enable those suites automatically; integration (I5) removes the guards so a missing config fails loudly.

- [ ] **Step 2: Reproduce current tooling failures**

Run the existing CI steps in a clean worktree with no pre-existing `.next`, `contracts/out`, Prisma output, or browser cache.
Expected: missing test-only EVM dependencies/artifacts or external-font failure.

- [ ] **Step 3: Implement deterministic root setup**

Move solcx 0.8.20/Paris compilation into `scripts/compile_contracts.py` without deployment. Add test-only dependencies to `requirements-dev.txt` (`pytest`, `eth-tester`, `py-evm`, `py-solc-x`, and local backtest requirements); install both requirement files in API CI. Set up Node 22 and `npm ci` before cross-runtime tests. Initialize the Foundry submodule. Replace Google-font fetching with `next/font/local` and licensed self-hosted files. Make sandbox generation cross-platform through `scripts/run-python.js`. Add Playwright browser installation and the three root aliases from the contract pack.

- [ ] **Step 4: Verify only this branch's tooling deliverables**

Run: `npm ci && npx prisma generate && npm run lint && npm run typecheck && npm run build && python scripts/compile_contracts.py && node scripts/run-python.js --check`
Expected: the current integrated baseline builds with local fonts, Prisma generates, contracts compile, Python launcher resolves correctly, and workflow syntax is valid. Full AA/UI/backend/Playwright suites remain explicitly pending integration.

- [ ] **Step 5: Commit root tooling**

```bash
git add requirements-dev.txt scripts/compile_contracts.py scripts/run-python.js .github/workflows/ci.yml package.json package-lock.json src/app/fonts.ts public/fonts playwright.config.ts
git commit -m "ci: add reproducible root verification tooling"
```

---

### Task D3: Harden the Linux worker and prove database isolation

**Owner:** Lead 5  
**Files:**
- Create: `deploy/kendrafi-worker.service`
- Create: `deploy/kendrafi-next.service`
- Create: `deploy/README.md`
- Modify: `.env.example`
- Modify: `docs/runbooks/deploy.md`
- Modify: `docs/runbooks/incident.md`
- Modify: `docs/runbooks/rollback.md`
- Create: `docs/POSTGRES_SECURITY_PROOF.md`
- Create: `tests/deployment/test_worker_config.py`

**Interfaces:**
- Produces: deployment units and environment contract for one always-on serialized AA/relayer worker and protected agent processes, plus verified disposable Postgres/Supabase configuration. Actual application wiring is integration work.

- [ ] **Step 1: Write failing deployment-policy checks**

```python
def test_worker_configuration_preserves_security_boundaries():
    units = read("deploy/kendrafi-worker.service")
    assert "Restart=always" in units
    assert "NoNewPrivileges=true" in units
    assert "PrivateTmp=true" in units
    assert "TEST_BYPASS_AUTH=true" not in read(".env.example")
    assert "MFS_WEBHOOK_SECRET" in read(".env.example")
    assert "BUNDLER_RPC_URL" in read(".env.example")
```

- [ ] **Step 2: Confirm missing production configuration**

Run: `python -m pytest tests/deployment/test_worker_config.py -q`
Expected: FAIL because no hardened worker unit or complete environment contract exists.

- [ ] **Step 3: Implement least-privilege deployment**

Use a dedicated unprivileged user, protected environment files, private temp, no new privileges, restart limits, secret-free logs, and exactly one enabled relayer worker. Document separate agent-key environments, VPS/Vercel URLs, firewall rules, health checks, backup/restore, rollback, and secret rotation. Use only synthetic/test identities. Do not start a nonexistent application or claim worker health before integration.

- [ ] **Step 4: Verify configuration and live test database security**

Run: `python -m pytest tests/deployment -q && python scripts/verify_postgres_security_live.py --dsn <DISPOSABLE_DSN> && npm run test:auth`
Expected: unit files pass static/dry-run checks; migrations apply to the disposable database; anon/authenticated cannot read private tables or execute service-role RPCs; service-role atomic operations and immutability pass. Worker health remains `PENDING_INTEGRATION` in the handoff.

- [ ] **Step 5: Commit configuration and redacted proof**

```bash
git add deploy .env.example docs/runbooks docs/POSTGRES_SECURITY_PROOF.md tests/deployment integration/lead-5-handoff.md
git commit -m "ops: harden singleton worker and verify database isolation"
```

---

### Task D4: Complete partner and integration research independently

**Owner:** Lead 5 with explicitly assigned human outreach owners  
**Files:**
- Create: `docs/research/regulated-pilot-feasibility.md`
- Create: `docs/research/mfs-integration-boundary.md`
- Modify: `docs/plans/2026-10-26-demand-evidence-validation-plan.md`
- Create: `docs/outreach-log.md`
- Create: `scripts/validate_partner_evidence.py`

**Interfaces:**
- Produces: documented bank/MFI, wholesaler, legal, bundler, and bKash sandbox conversations/evidence; no unsupported partnership claim and no dependency on integrated application code.

- [ ] **Step 1: Define evidence requirements and failing placeholder check**

```python
def test_partner_claims_have_verifiable_source_and_status():
    for claim in load_partner_claims():
        assert claim["status"] in {"RESEARCHED", "CONTACTED", "MEETING", "LOI", "SANDBOX"}
        assert claim["source_url"] or claim["contact_record"]
        assert not (claim["status"] == "LOI" and not claim["signed_artifact"])
```

- [ ] **Step 2: Verify external requirements from primary sources**

Confirm where possible: scheduled-bank/MFI pilot path, six-month pilot requirement, Bangladesh data residency, agent authority/consent, direct wholesale supplier settlement, BDTc/virtual-asset prohibition, bKash onboarding/IPN/agreement/query support, and supplier payout channel. Do not treat the BDT 10,000 e-Payment Credit circular as wholesale-lending approval.

- [ ] **Step 3: Conduct focused outreach**

Use existing templates after correcting canonical/synthetic claims. Assign named people for one bank/MFI, one wholesaler/association, one legal/compliance reviewer, and bKash sandbox access. Log dates, replies, and next actions. Ask only for a shadow pilot/design discussion, not real-money deployment. This human outreach proceeds in parallel with all engineering branches.

- [ ] **Step 4: Validate research and claims**

Run: `python scripts/validate_partner_evidence.py`
Expected: every external statement has a source/status and every LOI has a real artifact; missing partnerships remain explicitly pending.

- [ ] **Step 5: Commit research and redacted outreach evidence**

```bash
git add docs/research/regulated-pilot-feasibility.md docs/research/mfs-integration-boundary.md docs/plans/2026-10-26-demand-evidence-validation-plan.md docs/outreach-log.md scripts/validate_partner_evidence.py integration/lead-5-handoff.md
git commit -m "docs: record regulated pilot and MFS feasibility research"
```

## Lead 5 Completion

After D1–D4, run the owned tests, review the file-ownership diff, complete `integration/lead-5-handoff.md`, and open the PR. Do not perform D5/D6 from earlier revisions: integrated adversarial testing, whole-branch review, public protocol verification, and release freezing are in `2026-12-08-kendrafi-integration-release.md` after all five PRs are merged.
