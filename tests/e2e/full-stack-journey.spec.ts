import { test, expect } from "@playwright/test";
import { asNewVisitor } from "./visitor";

test("Real full-stack start-to-finish journey (no API mocks): Bangla request -> Escrow -> bKash Ledger -> DSCR Appeal + 2-of-3 Endorse", async ({
  page,
}) => {
  await asNewVisitor(page);
  await page.goto("/");

  // Switch default Bangla landing to EN before verifying English journey selectors
  await page.getByRole("button", { name: "EN", exact: true }).click();

  // 1. Overview shows honest Verification Transparency
  await expect(page.getByText("Verification Transparency")).toBeVisible();

  // 2. Navigate to Workspace -> runs real Scenario A against live Next.js + FastAPI
  await page.getByRole("button", { name: "Workspace", exact: true }).first().click();
  await expect(page.getByText("[OFFLINE SIMULATION]").first()).toBeVisible({ timeout: 30_000 });

  // 3. Submit custom valid Bangla restock request (25,000 BDT / 15 days)
  await page.getByRole("button", { name: /Evaluate Live/i }).click();
  await expect(page.getByText(/MEGHNA-01/i).first()).toBeVisible({ timeout: 25_000 });
  await expect(page.getByText(/MFS Credit Servicing Ledger/i)).toBeVisible({ timeout: 25_000 });

  // 4. Record 1 real daily bKash installment through HMAC-signed BFF -> SQLite ledger
  await page.getByRole("button", { name: /Record 1 Daily bKash Installment/i }).click();
  // v1.1 durable state: a partial MFS receipt keeps the facility ACTIVE (PARTIALLY_PAID is retired).
  await expect(page.getByText(/ACTIVE · 1 pmt/i)).toBeVisible({ timeout: 20_000 });

  // 5. Switch to Over-Limit Bangla request (2.5L -> real Tier-2 DSCR block) + Peer Second-Look Endorsement
  await page.getByRole("button", { name: /Over-Limit ৳250k/i }).click();
  await expect(page.getByText(/Peer Second-Look Available/i)).toBeVisible({ timeout: 25_000 });

  await page.getByRole("button", { name: /Submit Appeal for Peer Review/i }).click();
  await expect(page.getByText("PENDING_PEER_REVIEW", { exact: true })).toBeVisible({ timeout: 15_000 });

  // First peer guarantor endorsement (AGT-04) -> stays PENDING_PEER_REVIEW
  await page.getByRole("button", { name: /AGT-04 Nasrin Endorse/i }).click();
  await expect(page.getByText(/1\/2 peer guarantors/i)).toBeVisible({ timeout: 15_000 });

  // Second distinct peer guarantor endorsement (AGT-02) -> flips to PEER_SECOND_LOOK_APPROVED
  await page.getByRole("button", { name: /AGT-02 Fatema Endorse/i }).click();
  await expect(page.getByText("PEER_SECOND_LOOK_APPROVED", { exact: true })).toBeVisible({ timeout: 15_000 });
});
