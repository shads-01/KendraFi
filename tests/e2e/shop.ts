// Mocks for a browser-signed-in shop (see fakeSignIn in nav.ts): its sales history, suppliers and an AI-read invoice.
import { expect, type Page } from "@playwright/test";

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
