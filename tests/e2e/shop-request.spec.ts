// Signed-in Request money: the owner's own sales history and invoice, no sample voice note, persona or presets.
// Browser-only sign-in (fakeSignIn) with the shop APIs mocked; the BFF routes have their own unit tests.
import { test, expect } from "@playwright/test";
import { fakeSignIn, showPage } from "./nav";
import { INVOICE_ID, mockShopApis } from "./shop";

test("signed-in shop requests money from its own sales history and an AI-read invoice", async ({ page, baseURL }) => {
  await fakeSignIn(page, baseURL!);
  await mockShopApis(page);
  let quoteBody: Record<string, unknown> | null = null;
  await page.route("**/api/kendra/quote", (route) => {
    quoteBody = route.request().postDataJSON();
    return route.fulfill({ status: 409, contentType: "application/json", body: JSON.stringify({ error: "SALES_HISTORY_REQUIRED" }) });
  });

  await page.goto("/");
  await page.getByRole("group", { name: "Interface language" }).getByRole("button", { name: "EN", exact: true }).click();
  await showPage(page, "Request money");

  // Nothing from the public demo
  await expect(page.getByText("Sample voice note")).toHaveCount(0);
  await expect(page.getByLabel("Borrowing shop")).toHaveCount(0);
  await expect(page.getByText("Example inputs:")).toHaveCount(0);
  await expect(page.getByRole("group", { name: "Select protocol scenario" })).toHaveCount(0);
  await expect(page.getByText("E2E Store").first()).toBeVisible();

  // 1 · sales history
  await expect(page.getByRole("button", { name: "Get my quote" })).toBeDisabled();
  await page.getByLabel("Statement CSV").setInputFiles({ name: "bkash.csv", mimeType: "text/csv", buffer: Buffer.from("date,direction,amount,counterparty\n") });
  await page.getByLabel("Daily household cost").fill("1500");
  await page.getByRole("button", { name: "Save sales history" }).click();
  await expect(page.getByTestId("sales-history-summary")).toContainText("2026-09-01 – 2026-11-29");

  // 2 · invoice, read by AI, fields pre-filled for the owner to check
  await page.getByLabel("Invoice file").setInputFiles({ name: "invoice.png", mimeType: "image/png", buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47]) });
  await expect(page.getByTestId("invoice-fields")).toContainText("MG-2231");
  await expect(page.getByLabel("Supplier", { exact: true })).toHaveValue("MEGHNA-01");
  await expect(page.getByLabel("Loan amount")).toHaveValue("32000");

  // 3 · terms: more than the invoice is refused in the form; the quote carries only the invoice and the terms
  await page.getByLabel("Loan amount").fill("40000");
  await expect(page.getByText("More than the invoice total.")).toBeVisible();
  await page.getByLabel("Loan amount").fill("30000");
  await page.getByRole("button", { name: "Get my quote" }).click();
  await expect.poll(() => quoteBody).toEqual({ invoice_id: INVOICE_ID, supplier_id: "MEGHNA-01", amount_bdt: 30000, tenor_days: 30 });
});
