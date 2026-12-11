// I5 fault matrix, browser half. No API mocks: every response comes from the real BFF -> FastAPI -> agents path.
// The only interception reorders a real request (route.continue after a delay); it never fabricates a response.
import { expect, test, type Page, type Response } from "@playwright/test";
import { asNewVisitor } from "./visitor";
import { quoteAndSign } from "./consent";
import { openApp, showPage, type AppPage } from "./nav";

const isExecute = (r: Response) => r.url().endsWith("/api/kendra/execute") && r.request().method() === "POST";
// The BFF body carries the custom text verbatim, so match on its Bangla amount.
const carries = (r: Response, amount: string) => isExecute(r) && (r.request().postData() ?? "").includes(amount);
const REQUEST_25K = "মেঘনা রাইস থেকে ২৫,০০০ টাকার চাল ১৫ দিনের জন্য নেব";
const REQUEST_31K = "মেঘনা রাইস থেকে ৩১,০০০ টাকার চাল ২০ দিনের জন্য নেব";
const REQUEST_90K = "মেঘনা রাইস থেকে ৯০,০০০ টাকার চাল ৩০ দিনের জন্য নেব";

async function openWorkspace(page: Page) {
  await asNewVisitor(page);
  await openApp(page);
  const firstRun = page.waitForResponse(isExecute, { timeout: 45_000 });
  await page.getByRole("button", { name: /01\s*Rice Restock/i }).click(); // a real Scenario A run first
  await firstRun;
}

async function submit(page: Page, text: string) {
  await page.getByLabel("Custom Bangla or English loan request").fill(text);
  await quoteAndSign(page, () => page.getByRole("button", { name: /Evaluate Live/i }).click());
}

test("a slow real response cannot be overtaken: every request control stays locked until it lands", async ({ page }) => {
  await openWorkspace(page);
  let releaseFirst!: () => void;
  const firstHeld = new Promise<void>((resolve) => (releaseFirst = resolve));
  await page.route("**/api/kendra/execute", async (route) => {
    if ((route.request().postData() ?? "").includes("২৫,০০০")) await firstHeld; // hold the real request in flight
    await route.continue();
  });

  const executes: string[] = [];
  page.on("request", (r) => {
    if (r.url().endsWith("/api/kendra/execute")) executes.push(r.postData() ?? "");
  });
  const first = page.waitForResponse((r) => carries(r, "২৫,০০০"), { timeout: 60_000 });
  await submit(page, REQUEST_25K);

  // While it is in flight nothing can start a competing request (page.tsx also drops stale results by sequence number).
  await page.getByLabel("Custom Bangla or English loan request").fill(REQUEST_31K);
  await expect(page.getByRole("button", { name: /Evaluate Live/i })).toBeDisabled();
  for (const tab of await page.getByRole("group", { name: "Select protocol scenario" }).getByRole("button").all()) {
    await expect(tab).toBeDisabled();
  }
  expect(executes).toHaveLength(1);

  releaseFirst();
  const body = await (await first).json();
  expect(body.status).toBe("ACTIVE");
  expect(body.principal_bdt).toBe(25000);
  await showPage(page, "Repayment");
  await expect(page.getByLabel(/of 15 daily installments recorded/)).toBeVisible({ timeout: 20_000 });
  await expect(page.getByLabel(/of 20 daily installments recorded/)).toHaveCount(0);
  expect(executes).toHaveLength(1);
});

test("a risk-blocked request shows its own block and no deal artifacts", async ({ page }) => {
  await openWorkspace(page);
  const response = page.waitForResponse((r) => carries(r, "৯০,০০০"), { timeout: 45_000 });
  await submit(page, REQUEST_90K);
  const body = await (await response).json();
  expect(body.status).toBe("BLOCKED_ADVERSARIAL");
  expect(body.error).toContain("TIER2_INSUFFICIENT_DSCR");
  expect(body.tx_result).toBeNull();
  expect(body.quorum_signatures ?? []).toEqual([]);

  await showPage(page, "Safety & payment");
  await expect(page.getByTestId("scenario-status")).toHaveAttribute("data-state", "BLOCKED_ADVERSARIAL");
  await expect(page.getByText("[OFFLINE SIMULATION]")).toHaveCount(0);
  await expect(page.getByText(/SIM-[A-Z]/)).toHaveCount(0);
});

test("no fixture file or fixture identifier reaches the browser on the live path", async ({ page }) => {
  const fetched: string[] = [];
  page.on("request", (r) => fetched.push(r.url()));
  await openWorkspace(page);
  const response = page.waitForResponse((r) => carries(r, "৩১,০০০"), { timeout: 45_000 });
  await submit(page, REQUEST_31K);
  const body = await (await response).json();
  expect(JSON.stringify(body)).not.toMatch(/FIXTURE/);
  await showPage(page, "Repayment");
  await expect(page.getByLabel(/of 20 daily installments recorded/)).toBeVisible({ timeout: 20_000 });

  expect(fetched.filter((u) => /fixture|contracts\/.*\.json|scenario_[a-z_]+\.json/i.test(u))).toEqual([]);
  for (const name of ["Request money", "Peer backing", "Safety & payment", "Repayment"] as AppPage[]) {
    await showPage(page, name);
    await expect(page.getByText(/INV-FIXTURE|SIM-FIXTURE|FIXTURE-/)).toHaveCount(0);
  }
});
