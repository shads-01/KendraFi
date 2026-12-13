import fs from "node:fs";
import path from "node:path";
import { test, expect } from "@playwright/test";
import { showPage } from "./nav";
import { openShopRequest, submitShopRequest } from "./shop";

// Frozen v1.1 contract-pack fixtures.
const fixture = (name: string) =>
  JSON.parse(fs.readFileSync(path.resolve(__dirname, "../../docs/superpowers/contracts", name), "utf8"));

const CANONICAL = fixture("canonical-result-v1.json");
const CUSTOM = fixture("custom-result-v1.json");

test("Bilingual toggle and honest offline mode on a guided run", async ({ page }) => {
  await page.route("**/api/kendra/execute", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(CANONICAL) }));
  await page.goto("/");
  const nav = (name: string) => page.getByRole("navigation", { name: "Primary views" }).getByRole("button", { name, exact: true });

  // Default loads cleanly in Bangla first, on the overview
  await expect(nav("সংক্ষেপ")).toBeVisible();
  await expect(nav("সংক্ষেপ")).toHaveAttribute("aria-current", "page");

  // Toggle বাং -> EN -> বাং
  await page.getByRole("group", { name: "Interface language" }).getByRole("button", { name: "EN", exact: true }).click();
  await expect(nav("Workspace")).toBeVisible();
  await expect(nav("Risk Study")).toBeVisible();
  await page.getByRole("group", { name: "Interface language" }).getByRole("button", { name: "বাং", exact: true }).click();

  // Run guided Scenario A from the Overview hero, then read its settlement mode on the safety page
  await page.getByRole("button", { name: /লাইভ\s*ওয়ার্কস্পেস\s*খুলুন/ }).click();
  await expect(page.getByText("[OFFLINE SIMULATION]").first()).toBeVisible({ timeout: 20_000 });
});

test("A shop's over-limit request is blocked honestly and appealed in Bangla", async ({ page, baseURL }) => {
  // 1. Mock the shop's execute honestly in OFFLINE_SIMULATION mode; the quote holds it (no hold-to-sign)
  await page.route("**/api/kendra/execute", async (route) => {
    const body = route.request().postDataJSON() as { scenario?: string };
    if (body?.scenario === "CUSTOM_LIVE") {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          ...CUSTOM,
          status: "BLOCKED_ADVERSARIAL",
          facility_id: "INV-CUSTOM-E2E",
          principal_bdt: 250000,
          gross_repayment_bdt: 252568.49,
          net_supplier_payout_bdt: 0,
          capital_stack_bdt: 0,
          cnp_negotiation_log: [],
          peer_votes: [],
          zk_proof: null,
          risk_report: {
            ...CUSTOM.risk_report,
            status: "INSUFFICIENT_EVIDENCE",
            dscr: 0.42,
            gross_repayment_bdt: 252568.49,
          },
          intercept_logs: [
            {
              incident_id: "INC-E2E-001",
              timestamp: "2026-12-09T10:00:00Z",
              threat_tier: "TIER2",
              reason: "TIER2_INSUFFICIENT_DSCR (0.4200x < 1.2500x)",
              payload_digest: "0xdeadbeef",
              action_taken: "BLOCKED_BEFORE_NEGOTIATION",
            },
          ],
          tx_result: {
            ...CUSTOM.tx_result,
            simulation_id: "SIM-INTERCEPT-E2E99",
          },
          ledger: null,
        }),
      });
      return;
    }

    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(CANONICAL),
    });
  });

  await page.route("**/api/kendra/appeal", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        appeal_id: "APL-E2E001",
        facility_id: "INV-CUSTOM-E2E",
        borrower_agent_id: "AGT-01",
        block_reason: "TIER2_INSUFFICIENT_DSCR",
        appeal_reason: "Eid restock demand",
        evidence_note: "Khata verified",
        overridable: true,
        status: "PEER_SECOND_LOOK_APPROVED",
        endorsements: 2,
        reviewer_notes: "2 of 3 backing shops endorsed conditional seasonal limit.",
      }),
    });
  });

  await openShopRequest(page, baseURL!, { status: "BLOCKED_ADVERSARIAL" });
  await submitShopRequest(page);
  await showPage(page, "Safety & payment");
  await page.getByRole("group", { name: "Interface language" }).getByRole("button", { name: "বাং", exact: true }).click();
  await expect(page.getByText("Offline Simulation (SIM-INTERCEPT-E2E99)")).toBeVisible({ timeout: 20_000 });
  await page.getByLabel("Appeal explanation in Bangla or English").fill("ঈদের অগ্রিম চালান ও দৈনিক খাতা আছে");
  await page.getByRole("button", { name: /প্রতিবেশীদের পুনঃবিবেচনার জন্য পাঠান/ }).click();
  await expect(page.getByText("PEER_SECOND_LOOK_APPROVED", { exact: true })).toBeVisible();

  // Flip to Shopkeeper Receipt tab cleanly
  await page.getByRole("tab", { name: "দোকানদারের সহজ রসিদ" }).click();
  await expect(page.getByRole("button", { name: /দোকানদার রসিদ ডাউনলোড করুন/ })).toBeVisible();
});
