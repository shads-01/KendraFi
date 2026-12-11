import { test, expect } from "@playwright/test";
import { asNewVisitor } from "./visitor";
import { quoteAndSign, payInstallment } from "./consent";
import { showPage } from "./nav";

test("Real full-stack start-to-finish journey (no API mocks): Bangla request -> Escrow -> bKash Ledger -> DSCR Appeal + guarantor-only endorsement", async ({
  page,
}) => {
  await asNewVisitor(page);
  await page.goto("/");

  // Switch default Bangla landing to EN before verifying English journey selectors
  await page.getByRole("group", { name: "Interface language" }).getByRole("button", { name: "EN", exact: true }).click();

  // 1. Signed out, the app opens on the Overview; the journey runs on the Workspace
  await expect(page.getByRole("button", { name: "Overview", exact: true })).toHaveAttribute("aria-current", "page");
  await showPage(page, "Workspace");

  // 2. Run real Scenario A against live Next.js + FastAPI; its settlement shows on Safety & payment
  await page.getByRole("button", { name: /01\s*Rice Restock/i }).click();
  await showPage(page, "Safety & payment");
  await expect(page.getByText("[OFFLINE SIMULATION]").first()).toBeVisible({ timeout: 30_000 });

  // 3. Submit custom valid Bangla restock request (25,000 BDT / 15 days)
  await showPage(page, "Request money");
  await page.getByLabel("Custom Bangla or English loan request").fill("মেঘনা রাইস থেকে ২৫,০০০ টাকার চাল ১৫ দিনের জন্য নিব");
  await quoteAndSign(page, () => page.getByRole("button", { name: /Evaluate Live/i }).click());
  // Only the custom request's own numbers: 25,000 principal, 15-day tenor (never the 45,000 fixture).
  await expect(page.getByText("৳25,000.00 (15d)")).toBeVisible({ timeout: 25_000 });
  await expect(page.getByText(/MEGHNA-01/i).first()).toBeVisible({ timeout: 25_000 });

  // Lifecycle card (Repayment page): maturity from the server, default refused before maturity, grace needs sign-in.
  await showPage(page, "Repayment");
  await expect(page.getByRole("button", { name: /Default sweep · not matured yet/i })).toBeDisabled();
  await page.getByRole("button", { name: /Request monsoon grace/i }).click();
  await expect(page.getByText(/Sign in to act on a facility/i)).toBeVisible({ timeout: 10_000 });
  await expect(page.getByText(/MFS Credit Servicing Ledger/i)).toBeVisible({ timeout: 25_000 });

  // 4. Pay the server-scheduled bKash installment (sandbox PIN) through HMAC-signed BFF -> SQLite ledger
  await payInstallment(page);
  // v1.1 durable state: a partial MFS receipt keeps the facility ACTIVE (PARTIALLY_PAID is retired).
  await expect(page.getByText(/ACTIVE · 1 pmt/i)).toBeVisible({ timeout: 20_000 });

  // 5. Switch to Over-Limit Bangla request (2.5L -> real Tier-2 DSCR block) + Peer Second-Look Endorsement
  await showPage(page, "Request money");
  await page.getByRole("button", { name: /Over-Limit ৳250k/i }).click();
  await showPage(page, "Safety & payment");
  await expect(page.getByText(/Peer Second-Look Available/i)).toBeVisible({ timeout: 25_000 });

  await page.getByLabel("Appeal explanation in Bangla or English").fill("Eid restock demand; newer khata available");
  await page.getByRole("button", { name: /Submit Appeal for Peer Review/i }).click();
  await expect(page.getByText("PENDING_PEER_REVIEW", { exact: true })).toBeVisible({ timeout: 15_000 });

  // G10: the borrower sees only the tally and can never endorse on a guarantor's behalf.
  await expect(page.getByRole("button", { name: /Endorse/i })).toHaveCount(0);
  await expect(page.getByText(/sign in with an account whose organization owns a guarantor shop/i)).toBeVisible();

  // The endorse API itself refuses an anonymous vote (2-of-3 approval is covered by pytest).
  const anon = await page.request.post("/api/kendra/appeal/endorse", {
    data: { appeal_id: "APL-ANY", guarantor_agent_id: "AGT-04", decision: "ENDORSE" },
  });
  expect(anon.status()).toBe(401);
});
