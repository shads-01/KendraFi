import type { Page } from "@playwright/test";

/** Header pages, one per loan-journey step (src/app/page.tsx PAGES). */
export type AppPage = "Dashboard" | "Request money" | "Peer backing" | "Safety & payment" | "Repayment" | "History";

export async function showPage(page: Page, name: AppPage) {
  await page.getByRole("navigation", { name: "Primary views" }).getByRole("button", { name, exact: true }).click();
}

/** Open the app in English. It lands on "Request money" and runs nothing by itself. */
export async function openApp(page: Page) {
  await page.goto("/");
  await page.getByRole("group", { name: "Interface language" }).getByRole("button", { name: "EN", exact: true }).click();
}

/** Open the app and run guided Scenario A, as the old Workspace tab did on first open. */
export async function openWithScenarioA(page: Page) {
  await openApp(page);
  await page.getByRole("button", { name: /01\s*Rice Restock/i }).click();
}
