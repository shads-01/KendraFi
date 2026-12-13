// Mandate and capital-stack truthfulness. (The Risk Study page and its scope test were removed with the page.)
// Backend mocked with the frozen v1.1 contract-pack fixtures only.
import fs from "node:fs";
import path from "node:path";
import { test, expect } from "@playwright/test";
import { openWithScenarioA, showPage } from "./nav";

const CANONICAL = JSON.parse(
  fs.readFileSync(
    path.resolve(__dirname, "../../docs/superpowers/contracts/canonical-result-v1.json"),
    "utf8",
  ),
);

test("workspace shows the full capital stack and owner-mandate consent model", async ({ page }) => {
  await page.route("**/api/kendra/execute", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(CANONICAL),
    });
  });

  await openWithScenarioA(page);
  await showPage(page, "Safety & payment");

  // Full capital stack from the canonical fixture.
  const stack = page.getByTestId("capital-stack-card");
  await expect(stack).toBeVisible({ timeout: 20_000 });
  await expect(stack).toContainText("90,462.33");
  await expect(stack).toContainText("45,000.00");
  await expect(stack).toContainText("45,462.33");
  await expect(stack).toContainText("675.00");
  await expect(page.getByTestId("owner-subsidy-row")).toBeVisible();

  // Mandate semantics: human mandate vs independent agent consent.
  const mandate = page.getByTestId("mandate-receipt");
  await expect(mandate).toContainText("Human owner");
  await expect(mandate).toContainText("Agent");
  await expect(mandate).toContainText("not cash profit");
});
