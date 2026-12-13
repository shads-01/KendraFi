// One page per loan-journey step, plus history and the notification inbox. Backend mocked with the v1.1 fixture.
import fs from "node:fs";
import path from "node:path";
import { test, expect } from "@playwright/test";
import { fakeSignIn, showPage } from "./nav";
import { fillRequest, mockShopApis, saveSalesHistory, uploadInvoice } from "./shop";
import { holdToSign } from "./consent";

const CANONICAL = JSON.parse(
  fs.readFileSync(path.resolve(__dirname, "../../docs/superpowers/contracts/canonical-result-v1.json"), "utf8"),
);

test("signed in: each journey step is its own page; history and notifications record the run", async ({ page, baseURL }) => {
  await fakeSignIn(page, baseURL!);
  await mockShopApis(page);
  const terms = {
    borrower_agent_id: "AGT-01", supplier_id: "MEGHNA-01", supplier_wallet: "0x71C0000000000000000000000000000000000a91",
    principal_bdt: 30000, tenor_days: 30, gross_repayment_bdt: 30308.22, net_supplier_payout_bdt: 29550, dscr: 2.1,
  };
  await page.route("**/api/kendra/quote", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({
      status: "QUOTED", quote_hash: "0x" + "ab".repeat(32),
      quote: { inputs: {}, terms, issued_at: 1, expires_at: 4102444800 },
    }) }),
  );
  await page.route("**/api/kendra/execute", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(CANONICAL) }),
  );
  await page.route("**/api/kendra/ledger?facility_id=*", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ facility: CANONICAL.ledger, appeals: [] }) }),
  );

  await page.goto("/");
  await page.getByRole("group", { name: "Interface language" }).getByRole("button", { name: "EN", exact: true }).click();
  // Signed in, the home page is the Dashboard and the step pages replace the single Workspace.
  const nav = page.getByRole("navigation", { name: "Primary views" });
  await expect(nav.getByRole("button", { name: "Dashboard", exact: true })).toHaveAttribute("aria-current", "page");
  await expect(nav.getByRole("button", { name: "Workspace", exact: true })).toHaveCount(0);
  await showPage(page, "History");
  await expect(page.getByTestId("history-empty")).toBeVisible();

  // The shop's own request: sales history, invoice, quote, hold to sign.
  await showPage(page, "Request money");
  await saveSalesHistory(page);
  await fillRequest(page);
  await uploadInvoice(page);
  await page.getByRole("button", { name: "Instant AI quote" }).click();
  await holdToSign(page);
  await showPage(page, "Repayment");
  await expect(page.getByTestId("active-facility")).toHaveText(CANONICAL.facility_id);
  await showPage(page, "Request money");
  // The request page holds only the request; the receipt lives on Safety & payment.
  await expect(page.getByRole("tab", { name: /Bidding log/i })).toHaveCount(0);
  // A signed-in shop's Peer backing is its neighbour bidding room (ADR-0008), not the AI seats.
  await showPage(page, "Peer backing");
  await expect(page.getByTestId("bidding-room")).toBeVisible();
  await expect(page.getByTestId("capital-stack-card")).toHaveCount(0);
  await showPage(page, "Safety & payment");
  await expect(page.getByTestId("capital-stack-card")).toBeVisible();

  await showPage(page, "History");
  const row = page.getByTestId("history-row").first();
  await expect(row).toContainText(CANONICAL.facility_id);
  await expect(row).toContainText(CANONICAL.ledger.status);

  const bell = page.getByRole("button", { name: /Notifications \(\d+ unread\)/ });
  await expect(bell).toBeVisible();
  await bell.click();
  await expect(page.getByRole("dialog", { name: "Notifications" }).getByRole("listitem").first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Notifications", exact: true })).toBeVisible(); // opened = read
});

test("signed out: Overview, Workspace and Risk Study, as before sign-in", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("group", { name: "Interface language" }).getByRole("button", { name: "EN", exact: true }).click();
  const nav = page.getByRole("navigation", { name: "Primary views" });
  await expect(nav.getByRole("button")).toHaveText(["Overview", "Workspace", "Risk Study"]);
  await expect(nav.getByRole("button", { name: "Overview", exact: true })).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("main", { name: "Protocol overview" })).toBeVisible();

  await showPage(page, "Risk Study");
  await expect(page.getByRole("main", { name: "Synthetic mechanism simulation analytics" })).toBeVisible();
  await page.getByRole("button", { name: /Open Live Workspace/ }).click();
  await expect(nav.getByRole("button", { name: "Workspace", exact: true })).toHaveAttribute("aria-current", "page");
  // The Workspace holds every step at once: the request, the bidding log and the receipt.
  await expect(page.getByTestId("signin-prompt")).toBeVisible();
  await expect(page.getByRole("tab", { name: /Bidding log/i })).toBeVisible();
  await expect(page.getByRole("tablist", { name: "Receipt detail view" })).toBeVisible();
});
