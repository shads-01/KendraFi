// I5 fault matrix, browser half. No API mocks: every response comes from the real BFF -> FastAPI -> agents path.
// Signed out, the guided scenarios are the only requests (a shop's own request needs a real signed-in shop; its
// in-flight lock is covered in tests/e2e/shop-request.spec.ts).
import { expect, test, type Page, type Response } from "@playwright/test";
import { asNewVisitor } from "./visitor";
import { launchScenario, showPage, type AppPage } from "./nav";

const isExecute = (r: Response) => r.url().endsWith("/api/kendra/execute") && r.request().method() === "POST";

async function run(page: Page, preview: "Approved" | "Blocked") {
  await asNewVisitor(page);
  const response = page.waitForResponse(isExecute, { timeout: 45_000 });
  await launchScenario(page, preview);
  return (await response).json();
}

test("a risk-blocked request shows its own block and no deal artifacts", async ({ page }) => {
  const body = await run(page, "Blocked");
  expect(body.status).toBe("BLOCKED_ADVERSARIAL");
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
  const body = await run(page, "Approved");
  expect(JSON.stringify(body)).not.toMatch(/FIXTURE/);
  await showPage(page, "Repayment");
  await expect(page.getByLabel(/of \d+ daily installments recorded/)).toBeVisible({ timeout: 20_000 });

  expect(fetched.filter((u) => /fixture|contracts\/.*\.json|scenario_[a-z_]+\.json/i.test(u))).toEqual([]);
  for (const name of ["Request money", "Peer backing", "Safety & payment", "Repayment"] as AppPage[]) {
    await showPage(page, name);
    await expect(page.getByText(/INV-FIXTURE|SIM-FIXTURE|FIXTURE-/)).toHaveCount(0);
  }
});
