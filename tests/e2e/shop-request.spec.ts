// Signed-in Request money: the shop's own name and address, what the money is for, the amount, and its documents.
// No sample voice note, persona or presets. Browser-only sign-in (fakeSignIn) with the shop APIs mocked; the BFF
// routes have their own unit tests.
import { test, expect } from "@playwright/test";
import { fakeSignIn, showPage } from "./nav";
import { INVOICE_ID, PURPOSE, fillRequest, mockShopApis, openShopRequest, saveSalesHistory, uploadInvoice } from "./shop";

test("signed-in shop requests money with its own words, amount, invoice and documents", async ({ page, baseURL }) => {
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

  // The shop itself, nothing from the public demo
  await expect(page.getByRole("heading", { name: "E2E Store" })).toBeVisible();
  await expect(page.getByTestId("shop-address")).toContainText("Stall 14, Karwan Bazar");
  await expect(page.getByText("Sample voice note")).toHaveCount(0);
  await expect(page.getByLabel("Borrowing shop")).toHaveCount(0);
  await expect(page.getByText("Example inputs:")).toHaveCount(0);
  await expect(page.getByText("Bangla NLP Engine")).toHaveCount(0);
  await expect(page.getByLabel("Custom Bangla or English loan request")).toHaveCount(0);

  // 1 · sales history
  await expect(page.getByRole("button", { name: "Instant AI quote" })).toBeDisabled();
  await saveSalesHistory(page);
  await expect(page.getByTestId("sales-history-summary")).toContainText("2026-09-01 – 2026-11-29");

  // 2 · the request in the owner's words and the amount they need (typed before the invoice, so it is kept)
  await page.getByLabel("Loan amount").fill("30000");

  // 3 · invoice, read by AI, supplier pre-filled for the owner to check; then other documents
  await uploadInvoice(page);
  await expect(page.getByTestId("invoice-fields")).toContainText("MG-2231");
  await expect(page.getByLabel("Supplier", { exact: true })).toHaveValue("MEGHNA-01");
  await expect(page.getByLabel("Loan amount")).toHaveValue("30000");
  await page.getByLabel("Other documents").setInputFiles([
    { name: "licence.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4") },
    { name: "receipt.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4") },
  ]);
  await expect(page.getByTestId("request-documents").getByRole("listitem")).toHaveCount(2);
  await page.getByRole("button", { name: "Remove doc-2.pdf" }).click();
  await expect(page.getByTestId("request-documents").getByRole("listitem")).toHaveCount(1);

  // Without the request text there is no quote; more than the invoice is refused in the form
  await expect(page.getByRole("button", { name: "Instant AI quote" })).toBeDisabled();
  await fillRequest(page);
  await page.getByLabel("Loan amount").fill("40000");
  await expect(page.getByText("More than the invoice total.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Instant AI quote" })).toBeDisabled();
  await page.getByLabel("Loan amount").fill("30000");
  await page.getByRole("button", { name: "Instant AI quote" }).click();
  await expect.poll(() => quoteBody).toEqual({
    invoice_id: INVOICE_ID, supplier_id: "MEGHNA-01", amount_bdt: 30000, tenor_days: 30, note: PURPOSE,
    document_ids: ["9b1d2e3f-0000-4111-8222-000000000001"],
  });
});

test("an empty amount is filled from the invoice total", async ({ page, baseURL }) => {
  await openShopRequest(page, baseURL!);
  await uploadInvoice(page);
  await expect(page.getByLabel("Loan amount")).toHaveValue("32000");
});

test("a request in flight cannot be sent twice", async ({ page, baseURL }) => {
  await openShopRequest(page, baseURL!);
  let release!: () => void;
  const held = new Promise<void>((resolve) => (release = resolve));
  let quotes = 0;
  await page.route("**/api/kendra/quote", async (route) => {
    quotes += 1;
    await held;
    await route.fulfill({ status: 409, contentType: "application/json", body: JSON.stringify({ error: "SALES_HISTORY_REQUIRED" }) });
  });
  await saveSalesHistory(page);
  await fillRequest(page);
  await uploadInvoice(page);
  const ask = page.getByRole("button", { name: /Instant AI quote|Checking/ });
  await ask.click();
  await expect(ask).toBeDisabled();
  await expect(page.getByRole("button", { name: "Add documents" })).toBeDisabled();
  release();
  await expect(page.getByRole("button", { name: "Instant AI quote" })).toBeEnabled();
  expect(quotes).toBe(1);
});

test("signed out, Step 1 asks the visitor to sign in with their shop", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("group", { name: "Interface language" }).getByRole("button", { name: "EN", exact: true }).click();
  await showPage(page, "Workspace");
  const prompt = page.getByTestId("signin-prompt");
  await expect(prompt).toContainText("Sign in with your shop to request money");
  await expect(prompt.getByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/login");
  await expect(prompt.getByRole("link", { name: "Register your shop" })).toHaveAttribute("href", "/signup");
  await expect(page.getByLabel("Custom Bangla or English loan request")).toHaveCount(0);
});

test("signed in without a shop, Step 1 asks to add the shop and the sign-up page registers only the shop", async ({ page, baseURL }) => {
  await fakeSignIn(page, baseURL!);
  let created: string | null = null;
  await page.route("**/api/shop/profile", (route) => {
    if (route.request().method() === "POST") {
      created = route.request().postData();
      return route.fulfill({ status: 201, contentType: "application/json", body: JSON.stringify({ ok: true, shop_status: "APPROVED" }) });
    }
    return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({
      account: { email: "old@kendrafi.test", name: null, role: "OWNER", organization: "Old Org" }, shop: null,
    }) });
  });
  await page.goto("/");
  await page.getByRole("group", { name: "Interface language" }).getByRole("button", { name: "EN", exact: true }).click();
  await showPage(page, "Request money");
  const prompt = page.getByTestId("signin-prompt");
  await expect(prompt).toContainText("Add your shop to request money");
  await expect(prompt.getByRole("link", { name: "Sign in" })).toHaveCount(0);
  await prompt.getByRole("link", { name: "Add your shop" }).click();

  await expect(page.getByRole("heading", { name: /Register your shop/ })).toBeVisible();
  await expect(page.getByLabel(/^Email/)).toHaveCount(0);
  await page.getByLabel(/^Full name/).fill("Andrew Watson");
  await page.getByLabel(/^Date of birth/).fill("1990-04-15");
  await page.getByLabel(/^Mobile/).fill("01712345678");
  await page.getByLabel(/^NID number/).fill("1234567890");
  await page.getByLabel(/^Shop name/).fill("Watson Store");
  await page.getByLabel(/^Community/).selectOption("KARWAN_BAZAR");
  await page.getByLabel(/^Shop address/).fill("Stall 9, Karwan Bazar");
  await page.getByLabel(/^Trade licence number/).fill("DNCC-2026/0099");
  for (const kind of [/^Shop registration certificate/, /^Owner NID card — front/, /^Owner NID card — back/]) {
    await page.getByLabel(kind).setInputFiles({ name: "doc.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4") });
  }
  await page.getByRole("button", { name: /Register shop/ }).click();
  await expect.poll(() => created).toContain("Watson Store");
  await expect(page).toHaveURL(/\/$/);
});
