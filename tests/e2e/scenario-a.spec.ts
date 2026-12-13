// Policy: never modify code under test to make a test pass — stop and report instead.
// Policy: never skip or delete failing tests quietly — fix the test or report it blocked.
// Policy: external APIs are mocked (page.route fulfill); the mock is the locked
// v1.1 contract-pack fixture, never a hand-derived payload.
import fs from "node:fs";
import path from "node:path";
import { test, expect } from "@playwright/test";
import { openWithScenarioA, showPage } from "./nav";

// Canonical Scenario A evidence (contract pack v1.1 — do not re-derive).
const SCENARIO_A_RESULT = JSON.parse(
  fs.readFileSync(
    path.resolve(__dirname, "../../docs/superpowers/contracts/canonical-result-v1.json"),
    "utf8",
  ),
);

test("Scenario A renders locked CNP negotiation, settlement and signers from mocked execute API", async ({
  page,
}) => {
  // Route-mock ONLY the execute endpoint; everything else stays real.
  await page.route("**/api/kendra/execute", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(SCENARIO_A_RESULT),
    });
  });

  // English UI, then run guided Scenario A from the scenario tabs.
  await openWithScenarioA(page);

  // Scenario A executes cleanly and populates the receipt from the fixture only.
  await showPage(page, "Safety & payment");
  await expect(page.getByText("45,462.33").first()).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText("44,325.00").first()).toBeVisible();
  await expect(page.getByText("4 of 4 signed").first()).toBeVisible();
  await expect(page.getByText("INV-FIXTURE-A-001").first()).toBeVisible();

  // Durable state badge: v1.1 never reports a transient SUCCESS.
  await expect(page.getByTestId("scenario-status")).toHaveAttribute("data-state", "ACTIVE");

  // Tx-mode badge for the fixture's OFFLINE_SIMULATION mode.
  await expect(page.getByText("[OFFLINE SIMULATION]").first()).toBeVisible();

  // Bidding log renders only the fixture's negotiation messages.
  await showPage(page, "Peer backing");
  await page.getByRole("tab", { name: /Bidding log/i }).click();
  const evidence = page.getByTestId("execution-evidence-panel");
  // The log groups messages by round; the message type is the badge's title.
  const round3 = evidence.getByRole("region", { name: "Round 3" });
  await expect(round3.getByTestId("bid-message").filter({ hasText: "AGT-01" }).locator('[title="QUORUM_LOCKED"]')).toBeVisible();
  await expect(evidence.getByText("18,184.93").first()).toBeVisible();

  // Co-signer drawer renders the fixture's four signer proofs.
  await showPage(page, "Safety & payment");
  await page.getByRole("button", { name: /Show co-signer approvals/ }).click();
  await expect(page.getByText(/AGT-04 · AGT-04 Fixture/)).toBeVisible();
  await expect(page.getByText(/AGT-02 · AGT-02 Fixture/)).toBeVisible();
  await expect(page.getByText(/AGT-03 · AGT-03 Fixture/)).toBeVisible();

  // The error banner must NOT appear — the mock returns a valid result.
  await expect(page.getByText("Scenario Execution Failed")).toHaveCount(0);
});
