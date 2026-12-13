// Facility identity must survive custom runs, repayment, reloads, and races.
// Only the frozen v1.1 contract-pack fixtures and the BFF routes are mocked.
import fs from "node:fs";
import path from "node:path";
import { test, expect, type Page } from "@playwright/test";
import { payInstallment } from "./consent";
import { launchScenario, showPage } from "./nav";
import { openShopRequest, submitShopRequest } from "./shop";

const fixture = (name: string) =>
  JSON.parse(fs.readFileSync(path.resolve(__dirname, "../../docs/superpowers/contracts", name), "utf8"));

const CUSTOM = fixture("custom-result-v1.json");
const BLOCKED = fixture("blocked-result-v1.json");

const CUSTOM_FACILITY = CUSTOM.facility_id as string;

// A signed-in shop's own request (browser sign-in, shop APIs and /quote mocked).
const submitCustomRequest = async (page: Page, baseURL: string) => {
  await openShopRequest(page, baseURL);
  await submitShopRequest(page);
  await showPage(page, "Repayment");
  await expect(page.getByText(CUSTOM_FACILITY).first()).toBeVisible({ timeout: 20_000 });
  return CUSTOM_FACILITY;
};

// Server schedule rows are mocked here like every other BFF response in this project.
const SCHEDULED = { next_due_bdt: 1689.13, next_due_at: null };
const REPAID = {
  ...CUSTOM.ledger,
  facility_id: CUSTOM_FACILITY,
  status: "REPAID",
  paid_bdt: CUSTOM.gross_repayment_bdt,
  remaining_bdt: 0,
  repayment_progress_pct: 100,
  installments_count: 15,
  collateral_unlocked: true,
};

test("custom repayment updates the same custom facility and reload restores it", async ({ page, baseURL }) => {
  await page.route("**/api/kendra/execute", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ ...CUSTOM, ledger: { ...CUSTOM.ledger, schedule: SCHEDULED } }),
    });
  });
  await page.route("**/api/kendra/mfs-simulate", async (route) => {
    const sent = route.request().postDataJSON();
    expect(sent.amount_bdt).toBe(SCHEDULED.next_due_bdt); // the schedule's amount, not a client division
    expect(JSON.stringify(sent)).not.toContain("12121"); // the PIN never leaves the browser
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ ledger: { ...REPAID, schedule: { next_due_bdt: 0, next_due_at: null } } }),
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
        facility: REPAID,
        appeals: [],
      }),
    });
  });

  const facilityId = await submitCustomRequest(page, baseURL!);

  await showPage(page, "Repayment");
  await payInstallment(page);
  await expect(page.getByText("REPAID").first()).toBeVisible({ timeout: 20_000 });

  await page.reload(); // reopens on the Overview; the facility is restored behind it
  await page.getByRole("group", { name: "Interface language" }).getByRole("button", { name: "EN", exact: true }).click();
  await showPage(page, "Repayment");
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

  await launchScenario(page, "Blocked");
  await showPage(page, "Safety & payment");
  await page.getByLabel("Appeal explanation in Bangla or English").fill("Sohel asks neighbors for a second look");
  await page.getByRole("button", { name: /Submit Appeal for Peer Review/i }).click();

  await expect.poll(() => appealBody?.borrower_agent_id).toBe("AGT-05");
});
