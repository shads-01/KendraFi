// Mocks for a browser-signed-in shop (see fakeSignIn in nav.ts): its sales history, suppliers and an AI-read invoice.
import { expect, type Page } from "@playwright/test";
import { fakeSignIn, showPage } from "./nav";
import { quoteAndSign } from "./consent";

export const INVOICE_ID = "3f2a1c9e-1111-4222-8333-444455556666";

export async function mockShopApis(page: Page) {
  let history: object | null = null;
  await page.route("**/api/shop/sales-history", (route) => {
    if (route.request().method() === "POST") {
      history = { fileName: "bkash.csv", rowCount: 412, firstDate: "2026-09-01", lastDate: "2026-11-29", cSubBdt: 1500, uploadedAt: "2026-12-12T00:00:00Z" };
      return route.fulfill({ status: 201, contentType: "application/json", body: JSON.stringify({ history }) });
    }
    return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ history }) });
  });
  await page.route("**/api/shop/suppliers", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({
      invoice_reader: "GEMINI_2_5_FLASH",
      suppliers: [{ supplier_id: "MEGHNA-01", name: "Meghna Group Wholesale (Grains & Oils)" }],
    }) }),
  );
  let docs = 0;
  await page.route("**/api/shop/documents", (route) => {
    docs += 1;
    return route.fulfill({ status: 201, contentType: "application/json", body: JSON.stringify({
      document: { id: `9b1d2e3f-0000-4111-8222-${String(docs).padStart(12, "0")}`, fileName: `doc-${docs}.pdf`, mimeType: "application/pdf", sizeBytes: 8 },
    }) });
  });
  await page.route("**/api/shop/invoice", (route) =>
    route.fulfill({ status: 201, contentType: "application/json", body: JSON.stringify({
      invoiceId: INVOICE_ID, reader: "GEMINI_2_5_FLASH", readerError: null,
      extraction: { supplier_name: "Meghna Group", supplier_id: "MEGHNA-01", invoice_number: "MG-2231",
        invoice_date: "2026-12-10", total_amount_bdt: 32000,
        line_items: [{ description: "Miniket rice", quantity: "20 bags", line_total_bdt: 32000 }] },
    }) }),
  );
}

export async function saveSalesHistory(page: Page) {
  await page.getByLabel("Statement CSV").setInputFiles({ name: "bkash.csv", mimeType: "text/csv", buffer: Buffer.from("date,direction,amount,counterparty\n") });
  await page.getByLabel("Daily household cost").fill("1500");
  await page.getByRole("button", { name: "Save sales history" }).click();
  await expect(page.getByTestId("sales-history-summary")).toBeVisible();
}

export async function uploadInvoice(page: Page) {
  await page.getByLabel("Invoice file").setInputFiles({ name: "invoice.png", mimeType: "image/png", buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47]) });
  await expect(page.getByTestId("invoice-fields")).toBeVisible();
}

export const PURPOSE = "Restock 20 bags of rice before Eid";

/** Step 2 of the form: what the money is for (the amount is filled from the invoice unless typed). */
export async function fillRequest(page: Page, purpose = PURPOSE) {
  await page.getByLabel("What the money is for").fill(purpose);
}

/** A signed, quoted offer for the hold-to-sign card. */
export function quoted(terms: Record<string, unknown> = {}) {
  return {
    status: "QUOTED", quote_hash: "0x" + "ab".repeat(32),
    quote: {
      inputs: {}, issued_at: 1, expires_at: 4102444800,
      terms: {
        borrower_agent_id: "AGT-01", supplier_id: "MEGHNA-01", supplier_wallet: "0x71C0000000000000000000000000000000000a91",
        principal_bdt: 30000, tenor_days: 30, gross_repayment_bdt: 30308.22, net_supplier_payout_bdt: 29550, dscr: 2.1, ...terms,
      },
    },
  };
}

/** Browser-signed-in shop on its Request money page, in English, with the shop APIs and /quote mocked. */
export async function openShopRequest(page: Page, baseURL: string, quote: object = quoted()) {
  await fakeSignIn(page, baseURL);
  await mockShopApis(page);
  await page.route("**/api/kendra/quote", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(quote) }));
  await page.goto("/");
  await page.getByRole("group", { name: "Interface language" }).getByRole("button", { name: "EN", exact: true }).click();
  await showPage(page, "Request money");
}

/** Fill the whole form and ask for a quote; a QUOTED answer is held to sign, a held one is recorded as blocked. */
export async function submitShopRequest(page: Page) {
  await saveSalesHistory(page);
  await fillRequest(page);
  await uploadInvoice(page);
  await quoteAndSign(page, () => page.getByRole("button", { name: "Instant AI quote" }).click());
}
