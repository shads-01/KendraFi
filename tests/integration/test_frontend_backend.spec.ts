// Task I3: the product UI bound to the real protocol. No API mocks: every request goes through the
// Next.js BFF (HMAC-signed) to FastAPI, the agents, and the configured chain gateway. The "integration"
// project uses the labelled offline-simulation gateway; "@chain-failure" tests run against a backend whose
// live AA-worker gateway cannot reach its worker, so chain submission really fails.
import { expect, test, type Page, type Response } from "@playwright/test";
import { asNewVisitor } from "../e2e/visitor";
import { quoteAndSign } from "../e2e/consent";
import { openApp, showPage } from "../e2e/nav";

const CUSTOM_25K_15D = "মেঘনা রাইস থেকে ২৫,০০০ টাকার চাল ১৫ দিনের জন্য নেব";

const isExecute = (r: Response) => r.url().endsWith("/api/kendra/execute") && r.request().method() === "POST";

async function openWorkspace(page: Page): Promise<Response> {
  await asNewVisitor(page);
  await openApp(page);
  const firstRun = page.waitForResponse(isExecute, { timeout: 45_000 });
  await page.getByRole("button", { name: /01\s*Rice Restock/i }).click();
  return firstRun; // the canonical Scenario A request
}

async function submitRealCustom25k15d(page: Page): Promise<Response> {
  await page.getByLabel("Custom Bangla or English loan request").fill(CUSTOM_25K_15D);
  const response = page.waitForResponse(
    (r) => isExecute(r) && (r.request().postData() ?? "").includes("CUSTOM_LIVE"),
    { timeout: 45_000 },
  );
  await quoteAndSign(page, () => page.getByRole("button", { name: /Evaluate Live/i }).click());
  return response;
}

const bdt = (n: number) => n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

test("real custom execution renders only its actual evidence", async ({ page }) => {
  await openWorkspace(page);
  const response = await submitRealCustom25k15d(page);
  expect(response.ok()).toBeTruthy();
  const body = await response.json();
  expect(body.status).toBe("ACTIVE");
  expect(body.principal_bdt).toBe(25000);
  expect(body.tx_result.tx_mode).toBe("OFFLINE_SIMULATION");
  expect(body.risk_report.status).toBe("VERIFIED");
  expect(body.gross_repayment_bdt).toBe(body.risk_report.gross_repayment_bdt);

  await showPage(page, "Safety & payment");
  await expect(page.getByTestId("scenario-status")).toHaveAttribute("data-state", "ACTIVE");
  await expect(page.getByText("25,000").first()).toBeVisible();
  await expect(page.getByText(bdt(body.gross_repayment_bdt)).first()).toBeVisible();
  await expect(page.getByText("[OFFLINE SIMULATION]").first()).toBeVisible();
  await expect(page.getByText(/INV-FIXTURE|SIM-FIXTURE/)).toHaveCount(0);
  await showPage(page, "Repayment");
  await expect(page.getByLabel(/of 15 daily installments recorded/)).toBeVisible({ timeout: 20_000 });
  await showPage(page, "Peer backing");
  await page.getByRole("tab", { name: /Bidding log/i }).click();
  const evidence = page.getByTestId("execution-evidence-panel");
  await expect(evidence).toBeVisible();
  await expect(evidence.getByText("45,462.33")).toHaveCount(0);
});

test("reload rehydrates the facility from the server ledger without re-executing", async ({ page }) => {
  await openWorkspace(page);
  const body = await (await submitRealCustom25k15d(page)).json();
  await showPage(page, "Safety & payment");
  await expect(page.getByTestId("scenario-status")).toHaveAttribute("data-state", "ACTIVE");

  const executes: string[] = [];
  const ledgerReads: string[] = [];
  page.on("request", (r) => {
    if (r.url().endsWith("/api/kendra/execute")) executes.push(r.postData() ?? "");
    if (r.url().includes("/api/kendra/ledger")) ledgerReads.push(r.url());
  });
  await page.reload();

  // Only the facility id survives in storage; status and amounts come back from the server ledger.
  await page.getByRole("group", { name: "Interface language" }).getByRole("button", { name: "EN", exact: true }).click();
  await showPage(page, "Safety & payment");
  await expect(page.getByTestId("scenario-status")).toHaveAttribute("data-state", "ACTIVE", { timeout: 30_000 });
  await showPage(page, "Repayment");
  await expect(page.getByLabel(/of 15 daily installments recorded/)).toBeVisible({ timeout: 20_000 });
  expect(ledgerReads.some((u) => u.includes(encodeURIComponent(body.facility_id)))).toBeTruthy();
  expect(executes.filter((p) => p.includes("CUSTOM_LIVE"))).toEqual([]);
});

test("evidence-driven holds render their own durable state and no deal artifacts", async ({ page }) => {
  await openWorkspace(page);
  const wash = page.waitForResponse(
    (r) => isExecute(r) && (r.request().postData() ?? "").includes("SCENARIO_C_SYBIL_WASH"),
    { timeout: 45_000 },
  );
  await page.getByRole("group", { name: "Select protocol scenario" }).getByRole("button", { name: /Wash-Ring Hold/ }).click();
  const body = await (await wash).json();
  expect(body.status).toBe("SYBIL_WASH_COLLUSION_HOLD");
  expect(body.risk_report.status).toBe("SYBIL_WASH_COLLUSION_HOLD");
  expect(body.peer_votes).toEqual([]);
  expect(body.tx_result).toBeNull();
  await showPage(page, "Safety & payment");
  await expect(page.getByTestId("scenario-status")).toHaveAttribute("data-state", "SYBIL_WASH_COLLUSION_HOLD");
  await expect(page.getByText("[OFFLINE SIMULATION]")).toHaveCount(0);
});

test("@chain-failure real chain failure cannot fall back to fixture proof", async ({ page }) => {
  const response = await openWorkspace(page);
  const body = await response.json();
  expect(body.status).toBe("CHAIN_SETTLEMENT_FAILED");
  expect(body.tx_result.tx_mode).toBe("ONCHAIN_ERROR");
  expect(body.tx_result.error).toContain("AA_WORKER_UNREACHABLE");
  await showPage(page, "Safety & payment");

  await expect(page.getByTestId("scenario-status")).toHaveAttribute("data-state", "CHAIN_SETTLEMENT_FAILED");
  await expect(page.getByText("CHAIN_SETTLEMENT_FAILED").first()).toBeVisible();
  await expect(page.getByText("[ON-CHAIN ERROR]").first()).toBeVisible();
  await expect(page.getByText("SIM-FIXTURE")).toHaveCount(0);
  await expect(page.getByText(/SIM-[A-Z]/)).toHaveCount(0);
  await expect(page.getByText("[OFFLINE SIMULATION]")).toHaveCount(0);
  await expect(page.getByText(/CDS94 Range Proof VERIFIED/)).toHaveCount(0);
});
