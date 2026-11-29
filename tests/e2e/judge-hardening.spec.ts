import { test, expect } from "@playwright/test";

test("Bilingual toggle, custom Bangla request, honest offline mode, and shopkeeper appeal UX", async ({
  page,
}) => {
  // 1. Mock custom execute API honestly in OFFLINE_SIMULATION mode
  await page.route("**/api/kendra/execute", async (route) => {
    const body = route.request().postDataJSON() as { scenario?: string };
    if (body?.scenario === "CUSTOM_LIVE") {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          status: "BLOCKED_ADVERSARIAL",
          facility_id: "INV-CUSTOM-E2E",
          perception_source: "BANGLA_NLP_SANDBOX",
          dscr: 0.42,
          principal_bdt: 250000,
          tenor_days: 30,
          gross_repayment_bdt: 252568.49,
          net_supplier_payout_bdt: 0,
          error: "TIER2_INSUFFICIENT_DSCR (0.4200x < 1.2500x)",
          intercept_log: {
            reason: "Projected cash flow cannot service 250,000 BDT at 1.25x DSCR.",
          },
          tx_result: {
            tx_mode: "OFFLINE_SIMULATION",
            tx_hash: null,
            simulation_id: "SIM-INTERCEPT-E2E99",
            explorer_url: null,
          },
        }),
      });
      return;
    }

    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        status: "SUCCESS",
        facility_id: "INV-2026-DHAKA-E2E",
        dscr: 1.68,
        gross_repayment_bdt: 45462.33,
        net_supplier_payout_bdt: 44325.0,
        ledger: {
          facility_id: "INV-2026-DHAKA-E2E",
          borrower_agent_id: "AGT-01",
          principal_bdt: 45000,
          gross_repayment_bdt: 45462.33,
          paid_bdt: 0,
          remaining_bdt: 45462.33,
          repayment_progress_pct: 0,
          installments_count: 0,
          status: "ACTIVE",
          yield_distributed_bdt: 0,
          collateral_unlocked: false,
        },
        tx_result: {
          tx_mode: "OFFLINE_SIMULATION",
          tx_hash: null,
          simulation_id: "SIM-ESCROW-E2E11",
          explorer_url: null,
          net_supplier_payout_bdt: 44325.0,
          mdr_fee_bdt: 675.0,
        },
      }),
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

  await page.goto("/");

  // Default loads cleanly in Bangla first
  await expect(page.getByText("প্রমাণের মান ও স্বচ্ছতা")).toBeVisible();
  await expect(page.getByRole("button", { name: "ওয়ার্কস্পেস", exact: true })).toBeVisible();

  // Toggle বাং -> EN -> বাং
  await page.getByRole("button", { name: "EN", exact: true }).click();
  await expect(page.getByText("Verification Transparency")).toBeVisible();
  await page.getByRole("button", { name: "বাং", exact: true }).click();
  await expect(page.getByRole("button", { name: /ওয়ার্কস্পেস/ }).first()).toBeVisible();

  // Navigate to Workspace
  await page.getByRole("button", { name: "ওয়ার্কস্পেস", exact: true }).click();
  await expect(page.getByText("[OFFLINE SIMULATION]").first()).toBeVisible();

  // Switch to Over-Limit custom Bangla preset -> blocked cleanly + Shopkeeper Appeal works
  await page.getByRole("button", { name: "সীমার বেশি ৳২.৫ লাখ" }).click();
  await expect(page.getByText("Offline Simulation (SIM-INTERCEPT-E2E99)")).toBeVisible();
  await page.getByRole("button", { name: /প্রতিবেশীদের পুনঃবিবেচনার জন্য পাঠান/ }).click();
  await expect(page.getByText("PEER_SECOND_LOOK_APPROVED", { exact: true })).toBeVisible();

  // Flip to Shopkeeper Receipt tab cleanly
  await page.getByRole("tab", { name: "দোকানদারের সহজ রসিদ" }).click();
  await expect(page.getByRole("button", { name: /দোকানদার রসিদ ডাউনলোড করুন/ })).toBeVisible();
});
