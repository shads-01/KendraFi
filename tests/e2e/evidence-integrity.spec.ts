// Evidence integrity: the active execution is the only source of protocol facts.
// The backend is mocked with the frozen v1.1 contract-pack fixtures.
import fs from "node:fs";
import path from "node:path";
import { test, expect, type Page } from "@playwright/test";
import { quoteAndSign } from "./consent";
import { openWithScenarioA, showPage } from "./nav";

const fixture = (name: string) =>
  JSON.parse(fs.readFileSync(path.resolve(__dirname, "../../docs/superpowers/contracts", name), "utf8"));

const CANONICAL = fixture("canonical-result-v1.json");
const CUSTOM_25K_15D = fixture("custom-result-v1.json");
const BLOCKED_WASH = fixture("blocked-result-v1.json");

const openBiddingLog = async (page: Page) => {
  await showPage(page, "Peer backing");
  await page.getByRole("tab", { name: /Bidding log/i }).click();
  await expect(page.getByTestId("execution-evidence-panel")).toBeVisible({ timeout: 20_000 });
};

test("custom request shows only custom negotiation amounts and tenor", async ({ page }) => {
  await page.route("**/api/kendra/execute", async (route) => {
    const body = route.request().postDataJSON() as { scenario?: string };
    const payload = body.scenario === "CUSTOM_LIVE" ? CUSTOM_25K_15D : CANONICAL;
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(payload),
    });
  });

  await openWithScenarioA(page);
  await showPage(page, "Safety & payment");
  await expect(page.getByText("45,462.33").first()).toBeVisible({ timeout: 20_000 });

  await showPage(page, "Request money");
  await quoteAndSign(page, () => page.getByRole("button", { name: /Safe .?25k Rice/i }).click());
  await openBiddingLog(page);

  const evidence = page.getByTestId("execution-evidence-panel");
  await expect(evidence.getByText("10,113.70")).toBeVisible();
  await expect(evidence.getByText("45,462.33")).toHaveCount(0);
  await showPage(page, "Repayment");
  await expect(page.getByLabel(/of 15 daily installments recorded/)).toBeVisible();
});

test("blocked and chain-error runs show no downstream proof or approval", async ({ page }) => {
  await page.route("**/api/kendra/execute", async (route) => {
    const body = route.request().postDataJSON() as { scenario?: string };
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(body.scenario === "SCENARIO_A_VALID" ? CANONICAL : BLOCKED_WASH),
    });
  });

  await openWithScenarioA(page);
  await page.getByRole("button", { name: /Wash-Ring Hold/i }).click(); // scenario 03 is the wash hold (I3)
  await showPage(page, "Safety & payment");

  await expect(page.getByText("SYBIL_WASH_COLLUSION_HOLD").first()).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText(/CDS94 Range Proof VERIFIED/)).toHaveCount(0);
  await expect(page.getByText("Approved & Paid")).toHaveCount(0);

  await openBiddingLog(page);
  await expect(page.getByTestId("evidence-not-produced").first()).toBeVisible();
});

test("a failed chain settlement is reported as failed, never as success", async ({ page }) => {
  const failed = {
    ...CANONICAL,
    status: "CHAIN_SETTLEMENT_FAILED",
    tx_result: {
      tx_mode: "ONCHAIN_ERROR",
      status: "CHAIN_SETTLEMENT_FAILED",
      userOpHash: null,
      tx_hash: null,
      explorer_url: null,
      simulation_id: null,
      error: "INSUFFICIENT_TEST_BDTC",
    },
  };

  await page.route("**/api/kendra/execute", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(failed),
    });
  });

  await openWithScenarioA(page);
  await showPage(page, "Safety & payment");
  await expect(page.getByText("CHAIN_SETTLEMENT_FAILED").first()).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText("[LIVE RPC BROADCAST]")).toHaveCount(0);
  await expect(page.getByText("INSUFFICIENT_TEST_BDTC").first()).toBeVisible();
  await expect(page.getByText("Approved & Paid")).toHaveCount(0);
});
