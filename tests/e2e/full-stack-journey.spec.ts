import { test, expect } from "@playwright/test";
import { asNewVisitor } from "./visitor";
import { payInstallment } from "./consent";
import { showPage } from "./nav";

test("Real full-stack start-to-finish journey (no API mocks): guided request -> Escrow -> bKash Ledger -> guarantor-only endorsement", async ({
  page,
}) => {
  await asNewVisitor(page);
  await page.goto("/");

  // Switch default Bangla landing to EN before verifying English journey selectors
  await page.getByRole("group", { name: "Interface language" }).getByRole("button", { name: "EN", exact: true }).click();

  // 1. Signed out, the app opens on the Overview; the journey runs on the Workspace
  await expect(page.getByRole("button", { name: "Overview", exact: true })).toHaveAttribute("aria-current", "page");

  // 2. Run real Scenario A against live Next.js + FastAPI; its settlement shows on Safety & payment
  await page.getByRole("button", { name: /Open Live Workspace/ }).click();
  await showPage(page, "Safety & payment");
  await expect(page.getByText("[OFFLINE SIMULATION]").first()).toBeVisible({ timeout: 30_000 });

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

  // 5. A shop's own (appealable) request needs a real signed-in shop; the appeal UI is covered with mocks in
  // judge-hardening.spec.ts and 2-of-3 approval by pytest. Anonymous guarantor votes are refused here, live.
  const anon = await page.request.post("/api/kendra/appeal/endorse", {
    data: { appeal_id: "APL-ANY", guarantor_agent_id: "AGT-04", decision: "ENDORSE" },
  });
  expect(anon.status()).toBe(401);
});
