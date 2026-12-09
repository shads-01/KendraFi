# KendraFi Product and Evidence-Bound UI Implementation Plan

> **For agentic workers:** Recommended sub-skill: superpowers:subagent-driven-development or superpowers:executing-plans (the superpowers plugin is not installed here as of 2026-12-09; install it, or execute the tasks in order by hand with one commit per task). Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make every protocol panel truthful for canonical, custom, blocked, failed, and persisted executions while preserving a compelling judge demo and usable Bangla merchant/guarantee experience.

**Architecture:** Shared TypeScript types and runtime parsers consume the versioned execution result. Focused evidence components render actual CNP, risk, ZK, signatures, capital stack, and ledger data only when present. The page cancels stale requests, restores persisted facilities, uses actual result states rather than timer-driven stages, and explains mandates and limitations in plain Bangla/English.

**Tech Stack:** Next.js 15, React 19, TypeScript, Tailwind 3, existing Lucide/icons, Vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-08-kendrafi-bounded-autonomy-protocol-design.md` and shared interfaces in `docs/superpowers/plans/2026-12-08-kendrafi-master-roadmap.md`

## Global Constraints

Follow the master roadmap. No static proof fallback, no approved/paid state after error, no fake human-per-facility consent, no hidden capital stack, no new UI dependency without approval, and no fabricated field results. Existing polished visual design is retained; work focuses on truth and role clarity rather than a redesign.

## Standalone Execution Contract

Work only in the `feat/product-ui` worktree. You do not need any other lead's PR. Use the v1 canonical/custom/blocked responses through local API mocks. Own only Lead 4 files in the master roadmap; do not edit backend, root manifests, global CI, partner docs, or final release docs. Put expected API mappings and integration-only checks in `integration/lead-4-handoff.md`. Root script aliases and real API wiring are handled after the PR.

## Review Focus

- Custom 25,000 BDT/15-day requests never show 45,462.33-based negotiation or 30 installment ticks.
- Scenario B/wash/error states cannot show ZK, CNP, signatures, approval, or supplier payment.
- Missing signer/proof fields produce explicit `NOT_PRODUCED`, not fallback artifacts.
- Reload restores the same facility and appeal state; an older response cannot overwrite a newer one.
- Every test that mocks evidence must include realistic complete evidence and assert what the active response actually proves.
- Fixture-backed merchant sessions evaluate the UI only; they are not integrated-protocol or live-lending validation.

---

### Task F1: Version shared result types and runtime parsing

**Owner:** Lead 4  
**Files:**
- Modify: `types/index.ts`
- Create: `src/lib/execution-result.ts`
- Create: `tests/frontend/execution-result.test.ts`
- Create: `tests/frontend/vitest.config.ts`
- Modify: `src/app/page.tsx`
- Create: `integration/lead-4-handoff.md`

**Interfaces:**
- Consumes: master `EscrowExecutionResult` and all nullable evidence fields.
- Produces: `parseExecutionResult(input: unknown) -> EscrowExecutionResult` and typed `LiveChainReceipt` containing full CNP/votes/proof/risk/ledger provenance.

- [ ] **Step 1: Write failing parser and mapping tests**

```ts
test("preserves nullable evidence instead of inventing it", () => {
  const result = parseExecutionResult(blockedWashApiJson);
  expect(result.zk_proof).toBeNull();
  expect(result.cnp_negotiation_log).toEqual([]);
  expect(result.intercept_logs.map(x => x.reason)).toContain("SYBIL_WASH_COLLUSION_HOLD");
});

test("maps complete custom evidence and capital stack", () => {
  const receipt = toLiveChainReceipt(parseExecutionResult(custom25kApiJson));
  expect(receipt.principalBdt).toBe(25000);
  expect(receipt.tenorDays).toBe(15);
  expect(receipt.peerVotes[0].stakeBdt).not.toBe(15911.82);
  expect(receipt.capitalStackBdt).toBe(receipt.principalBdt + receipt.grossRepaymentBdt);
});
```

- [ ] **Step 2: Run tests and confirm drift/missing parser fails**

Run: `npx vitest run --config tests/frontend/vitest.config.ts`
Expected: FAIL because shared types omit current modes/fields and preset mapping discards evidence.

- [ ] **Step 3: Implement hand-written validation and complete mapping**

Use type guards for required fields, nullable artifacts, enum values, EIP-55 strings, and numeric bounds; do not add a schema dependency. Align `types/index.ts` with the v1.1 API fixture: `status` is a durable state (never `SUCCESS`), transaction status includes `OFFLINE_SIMULATED`, CNP messages use `expected_cash_utility_bdt`, and `NASH_EQUILIBRIUM_CLEARED` is replaced by `QUORUM_LOCKED` in Lead 4–owned files (`types/index.ts`, `tests/e2e/scenario-a.spec.ts`). Record Python re-export needs in the handoff. Map all execution evidence into the page receipt and run tests with `npx vitest run --config tests/frontend/vitest.config.ts`; request the root `test:ui` alias in the handoff.

- [ ] **Step 4: Verify parser and existing typecheck**

Run: `npx vitest run --config tests/frontend/vitest.config.ts && npm run typecheck`
Expected: all result modes, nullable evidence, custom fields, and error payloads parse or fail with actionable errors; TypeScript passes.

- [ ] **Step 5: Commit**

```bash
git add types/index.ts src/lib/execution-result.ts src/app/page.tsx tests/frontend integration/lead-4-handoff.md
git commit -m "feat: parse complete execution evidence with shared types"
```

---

### Task F2: Replace static protocol artifacts with execution evidence

**Owner:** Lead 4  
**Files:**
- Create: `src/components/ExecutionEvidencePanel.tsx`
- Create: `src/components/ScenarioStatus.tsx`
- Modify: `src/components/CommandCenterScreen.tsx`
- Modify: `src/data/kendraData.ts`
- Modify: `src/app/page.tsx`
- Modify: `tests/e2e/scenario-a.spec.ts`
- Create: `tests/e2e/evidence-integrity.spec.ts`

**Interfaces:**
- Consumes: F1 complete receipt.
- Produces: dynamic CNP/vote/ZK/signature/status panels with explicit `NOT_PRODUCED` empty states.

- [ ] **Step 1: Write failing browser evidence tests**

```ts
test("custom request shows only custom negotiation amounts and tenor", async ({ page }) => {
  await submitCustomRequest(page, { amount: 25000, tenor: 15 });
  const evidence = page.getByTestId("execution-evidence-panel"); // labelled Overview fixtures may still show canonical numbers
  await expect(evidence.getByText("45,462.33")).toHaveCount(0);
  await expect(page.getByText(/15 daily installments/)).toBeVisible();
});

test("blocked and chain-error runs show no downstream proof or approval", async ({ page }) => {
  await runScenario(page, "SCENARIO_C_SYBIL_WASH");
  await expect(page.getByText("SYBIL_WASH_COLLUSION_HOLD")).toBeVisible();
  await expect(page.getByText(/CDS94 Range Proof VERIFIED/)).toHaveCount(0);
  await expect(page.getByText("Approved & Paid")).toHaveCount(0);
});
```

Add an error-case test for `CHAIN_SETTLEMENT_FAILED`, and update Scenario A mocks to include real `signer_proofs` instead of relying on fallback signers.

- [ ] **Step 2: Run tests and confirm static evidence fails**

Run: `npx playwright test tests/e2e/evidence-integrity.spec.ts tests/e2e/scenario-a.spec.ts`
Expected: FAIL because static CNP/ZK/signature content appears and failure status depends on preset ID.

- [ ] **Step 3: Extract and bind focused evidence components**

Move CNP/ZK/signature rendering from the oversized command component into `ExecutionEvidencePanel` (root element `data-testid="execution-evidence-panel"`), and status transitions into `ScenarioStatus`. Remove runtime use of `CNP_MESSAGES`, `ZK_PROOF_SUMMARY`, and fallback signer signatures. Keep canonical data only in explicitly labelled Overview fixtures. Render empty states for missing evidence and actual pending/failed/blocked statuses.

- [ ] **Step 4: Verify browser and UI suites**

Run: `npx vitest run --config tests/frontend/vitest.config.ts && npx playwright test tests/e2e/evidence-integrity.spec.ts tests/e2e/scenario-a.spec.ts`
Expected: canonical, custom, wash, blocked, pending, and failed views show only their actual artifacts; no negative assertion uses a nonexistent banner label.

- [ ] **Step 5: Commit**

```bash
git add src/components/ExecutionEvidencePanel.tsx src/components/ScenarioStatus.tsx src/components/CommandCenterScreen.tsx src/data/kendraData.ts src/app/page.tsx tests/e2e
git commit -m "fix: render only evidence produced by the active execution"
```

---

### Task F3: Correct custom workflows, request races, and rehydration

**Owner:** Lead 4  
**Files:**
- Modify: `src/app/page.tsx`
- Modify: `src/components/CommandCenterScreen.tsx`
- Modify: `src/app/api/kendra/ledger/route.ts`
- Modify: `src/app/api/kendra/appeal/route.ts`
- Create: `tests/e2e/custom-persistence.spec.ts`

**Interfaces:**
- Consumes: existing ledger/appeal GET routes and F1 receipt.
- Produces: facility-keyed repayment/receipt state, custom-tenor display, AGT-05 appeal identity, cancellation, and reload restoration.

- [ ] **Step 1: Write failing custom and persistence tests**

```ts
test("custom repayment updates the same custom facility and reload restores it", async ({ page }) => {
  const facilityId = await submitCustomRequest(page, { amount: 25000, tenor: 15 });
  await page.getByRole("button", { name: /Run Full Repayment/i }).click();
  await expect(page.getByText("REPAID")).toBeVisible();
  await page.reload();
  await expect(page.getByText(facilityId)).toBeVisible();
  await expect(page.getByText(/15 daily installments/)).toBeVisible();
});

test("scenario B appeal uses AGT-05", async ({ page }) => {
  const request = await submitBlockedAppeal(page);
  expect(request.postDataJSON().borrowerAgentId).toBe("AGT-05");
});
```

Add a delayed-response test proving response A cannot overwrite later response B.

- [ ] **Step 2: Run tests and confirm stale/wrong state**

Run: `npx playwright test tests/e2e/custom-persistence.spec.ts`
Expected: FAIL because custom repayment writes the valid receipt, appeal uses AGT-01, and reload creates another facility.

- [ ] **Step 3: Implement facility-keyed state and safe loading**

Store receipts by facility ID, update custom repayment and ledger in place, use ledger tenor for ticks, derive borrower from the active intent, restore ledger/appeal state on reload, and add `AbortController` plus request-generation checks. While a request runs, show only a generic working state; render actual FSM/evidence from the response rather than timer-asserted stages.

- [ ] **Step 4: Verify persistence, races, and existing journeys**

Run: `npx playwright test && npm run typecheck`
Expected: all custom, AGT-05, reload, cancellation, existing full-stack, and mocked journeys pass without duplicate facilities.

- [ ] **Step 5: Commit**

```bash
git add src/app/page.tsx src/components/CommandCenterScreen.tsx src/app/api/kendra/ledger/route.ts src/app/api/kendra/appeal/route.ts tests/e2e/custom-persistence.spec.ts
git commit -m "fix: preserve facility identity across custom and persisted workflows"
```

---

### Task F4: Add truthful mandate, capital-stack, and role views

**Owner:** Lead 4  
**Files:**
- Create: `src/components/MandateReceipt.tsx`
- Create: `src/components/CapitalStackCard.tsx`
- Create: `src/lib/mandate-view.ts`
- Modify: `src/components/CommandCenterScreen.tsx`
- Modify: `src/components/OverviewScreen.tsx`
- Modify: `src/components/BacktestScreen.tsx`
- Create: `tests/frontend/mandate-and-capital.test.ts`
- Create: `tests/e2e/mandate-capital.spec.ts`

**Interfaces:**
- Consumes: v1 owner mandate, utility breakdown, capital stack, and simulation-label fixtures; real R1/R5 bindings are integration work.
- Produces: plain-language owner/agent consent explanation, full funding/collateral/reserve display, and corrected analytics labels.

- [ ] **Step 1: Write failing content and role tests**

```ts
test("builds the complete canonical capital stack and subsidized mandate model", () => {
  const model = buildMandateViewModel(canonicalMandate);
  expect(model.totalEncumberedBdt).toBe(90462.33);
  expect(model.ownerSubsidyVisible).toBe(true);
  expect(model.consentActor).toBe("AGENT_WITHIN_OWNER_MANDATE");
});
```

Add a Playwright assertion in `mandate-capital.spec.ts` that Risk Study displays `synthetic mechanism simulation`, never `empirical backtest`. This avoids adding React Testing Library/jsdom dependencies.

- [ ] **Step 2: Run tests and confirm misleading content**

Run: `npx vitest run --config tests/frontend/vitest.config.ts`
Expected: FAIL because capital requirements and simulation limits are not presented accurately.

- [ ] **Step 3: Implement progressive-disclosure role explanations**

Show principal, guarantee collateral, total encumbrance, supplier payout, MDR/reserve, yield, expected loss, and explicit owner subsidy. Distinguish initial human mandate from independent agent consent. Correct Backtest labels and explain illustrative curves/cohorts. Preserve accessible Bangla copy and responsive layout.

- [ ] **Step 4: Verify content, accessibility, and browser flow**

Run: `npx vitest run --config tests/frontend/vitest.config.ts && npx playwright test tests/e2e/judge-hardening.spec.ts tests/e2e/mandate-capital.spec.ts`
Expected: full capital stack and mandate semantics are visible in English/Bangla, no Nash/empirical overclaim appears, and existing accessibility checks pass.

- [ ] **Step 5: Commit**

```bash
git add src/components/MandateReceipt.tsx src/components/CapitalStackCard.tsx src/lib/mandate-view.ts src/components/CommandCenterScreen.tsx src/components/OverviewScreen.tsx src/components/BacktestScreen.tsx tests/frontend tests/e2e/mandate-capital.spec.ts
git commit -m "feat: explain mandates capital and simulation limits truthfully"
```

---

### Task F5: Capture real merchant usability and presentation evidence

**Owner:** Lead 4 with all members for recruitment  
**Files:**
- Modify: `docs/USABILITY_PILOT_PROTOCOL.md`
- Create: `docs/evidence/usability-sessions.json`
- Create: `scripts/validate_usability_evidence.py`
- Create: `tests/test_usability_evidence.py`
- Create: `docs/research/ui-usability-findings.md`

**Interfaces:**
- Produces: five consented **fixture-backed UI** session records with task timings, unassisted completion, Bangla confusion notes, optional SUS responses, and `evidence_mode="FIXTURE_BACKED_UI_REVIEW"`; integrated-protocol validation remains an integration-phase task.

- [ ] **Step 1: Write the evidence validator and failing empty-evidence test**

```python
def test_requires_five_real_consented_sessions():
    result = validate_usability_evidence()
    assert len(result["sessions"]) == 5
    assert all(s["consent_recorded"] for s in result["sessions"])
    assert all(set(TASK_IDS).issubset(s["task_results"]) for s in result["sessions"])
    assert all(s["evidence_mode"] == "FIXTURE_BACKED_UI_REVIEW" for s in result["sessions"])
    assert result["invented_metrics"] is False
```

- [ ] **Step 2: Run before sessions and confirm pending failure**

Run: `python -m pytest tests/test_usability_evidence.py -q`
Expected: FAIL with `EVIDENCE_PENDING`, not a green placeholder or invented SUS score.

- [ ] **Step 3: Conduct the five sessions using the existing protocol**

Use real Karwan Bazar retailers, 12–15 minutes, Bangla mode, UX-01–UX-05, and explicit consent. Run against the v1 fixture API and tell participants this is a UI prototype review, not a live lending decision. Record actual failures/confusion as well as successes and `evidence_mode="FIXTURE_BACKED_UI_REVIEW"` for every session. Update UI observations only; do not coach a target SUS score or claim integrated protocol performance.

- [ ] **Step 4: Validate recorded evidence and pitch wording**

Run: `python scripts/validate_usability_evidence.py && python -m pytest tests/test_usability_evidence.py -q`
Expected: five complete consented fixture-backed UI records validate; pitch mentions only actual UI observations and explicitly defers integrated protocol validation.

- [ ] **Step 5: Commit the redacted observations and updated presentation**

```bash
git add docs/USABILITY_PILOT_PROTOCOL.md docs/evidence/usability-sessions.json scripts/validate_usability_evidence.py tests/test_usability_evidence.py docs/research/ui-usability-findings.md integration/lead-4-handoff.md
git commit -m "docs: add consented fixture-backed merchant UI evidence"
```
