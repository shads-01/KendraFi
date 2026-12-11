// Facility identity must survive custom runs, repayment, reloads, and races.
// Only the frozen v1.1 contract-pack fixtures and the BFF routes are mocked.
import fs from "node:fs";
import path from "node:path";
import { test, expect, type Page } from "@playwright/test";
import { quoteAndSign } from "./consent";

const fixture = (name: string) =>
  JSON.parse(fs.readFileSync(path.resolve(__dirname, "../../docs/superpowers/contracts", name), "utf8"));

const CUSTOM = fixture("custom-result-v1.json");
const CANONICAL = fixture("canonical-result-v1.json");
const BLOCKED = fixture("blocked-result-v1.json");

const CUSTOM_FACILITY = CUSTOM.facility_id as string;

const openWorkspace = async (page: Page) => {
  await page.goto("/");
  await page.getByRole("button", { name: "EN", exact: true }).click();
  await page.getByRole("button", { name: "Workspace", exact: true }).first().click();
};

const submitCustomRequest = async (page: Page) => {
  await openWorkspace(page);
  await quoteAndSign(page, () => page.getByRole("button", { name: /Safe .?25k Rice/i }).click());
  await expect(page.getByText(CUSTOM_FACILITY).first()).toBeVisible({ timeout: 20_000 });
  return CUSTOM_FACILITY;
};

test("custom repayment updates the same custom facility and reload restores it", async ({ page }) => {
  await page.route("**/api/kendra/execute", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(CUSTOM),
    });
  });
  await page.route("**/api/kendra/repay", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        onchain_tx: {
          tx_mode: "OFFLINE_SIMULATION",
          tx_hash: null,
          explorer_url: null,
          simulation_id: "SIM-REPAY-CUSTOM",
        },
        peer_yield_distribution: { total_yield_distributed_bdtc: 8.41 },
      }),
    });
  });
  await page.route("**/api/kendra/ledger**", async (route) => {
    if (route.request().method() !== "GET") {
      await route.fallback();
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        facility: {
          ...CUSTOM.ledger,
          facility_id: CUSTOM_FACILITY,
          status: "REPAID",
          paid_bdt: CUSTOM.gross_repayment_bdt,
          remaining_bdt: 0,
          repayment_progress_pct: 100,
          installments_count: 15,
          collateral_unlocked: true,
        },
        appeals: [],
      }),
    });
  });

  const facilityId = await submitCustomRequest(page);

  await page.getByRole("button", { name: /Run 30-day repayment/i }).click();
  await expect(page.getByText("REPAID").first()).toBeVisible({ timeout: 20_000 });

  await page.reload();
  await expect(page.getByText(facilityId).first()).toBeVisible({ timeout: 20_000 });
  await expect(page.getByLabel(/of 15 daily installments recorded/)).toBeVisible();
});

test("scenario B appeal uses AGT-05", async ({ page }) => {
  await page.route("**/api/kendra/execute", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(BLOCKED),
    });
  });

  let appealBody: { borrower_agent_id?: string } | null = null;
  await page.route("**/api/kendra/appeal", async (route) => {
    if (route.request().method() === "POST") {
      appealBody = route.request().postDataJSON() as { borrower_agent_id?: string };
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          appeal_id: "APL-E2E-AGT05",
          facility_id: BLOCKED.facility_id,
          borrower_agent_id: "AGT-05",
          block_reason: "SYBIL_WASH_COLLUSION_HOLD",
          appeal_reason: "Sohel asks neighbors for a second look",
          evidence_note: "Khata verified",
          overridable: true,
          status: "PENDING_PEER_REVIEW",
          endorsements: 0,
          reviewer_notes: null,
        }),
      });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ appeals: [] }),
    });
  });

  await openWorkspace(page);
  await page.getByRole("button", { name: /Tampered Invoice/i }).click();
  await page.getByLabel("Appeal explanation in Bangla or English").fill("Sohel asks neighbors for a second look");
  await page.getByRole("button", { name: /Submit Appeal for Peer Review/i }).click();

  await expect.poll(() => appealBody?.borrower_agent_id).toBe("AGT-05");
});

test("a delayed response cannot overwrite a later request", async ({ page }) => {
  await page.route("**/api/kendra/execute", async (route) => {
    const body = route.request().postDataJSON() as { scenario?: string };
    if (body.scenario === "SCENARIO_A_VALID") {
      await new Promise((resolve) => setTimeout(resolve, 2500));
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(CANONICAL),
      });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(CUSTOM),
    });
  });

  await openWorkspace(page);
  // Scenario A is still in flight; the custom request must win.
  await quoteAndSign(page, () => page.getByRole("button", { name: /Safe .?25k Rice/i }).click());
  await expect(page.getByText(CUSTOM_FACILITY).first()).toBeVisible({ timeout: 10_000 });
  await page.waitForTimeout(3000);
  await expect(page.getByText(CUSTOM_FACILITY).first()).toBeVisible();
  await expect(page.getByText(CANONICAL.facility_id as string)).toHaveCount(0);
});
