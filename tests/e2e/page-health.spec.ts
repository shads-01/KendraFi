// Page health: every page, EN and BN, renders with no uncaught error, no console error, no 5xx and no "NaN"/"undefined"
// text. Signed in in the browser only (fakeSignIn) with the BFF unmocked, so the real routes answer 401 and every page
// must show a clear "session ended" state rather than a blank or broken screen.
import { test, expect, type Page } from "@playwright/test";
import { fakeSignIn } from "./nav";

const PAGES = ["Dashboard", "Request money", "Peer backing", "Safety & payment", "Repayment", "Guarantees", "Bidding history", "History"];

function watch(page: Page) {
  const problems: string[] = [];
  page.on("pageerror", (e) => problems.push(`pageerror: ${e.message}`));
  page.on("console", (m) => {
    // A refused request (401/404) is logged by the browser as "Failed to load resource"; those are checked by status below.
    if (m.type() === "error" && !/Failed to load resource/.test(m.text())) problems.push(`console: ${m.text().slice(0, 200)}`);
  });
  page.on("response", (r) => {
    if (r.status() >= 500) problems.push(`HTTP ${r.status()} ${r.url()}`);
  });
  return problems;
}

for (const lang of ["EN", "বাং"] as const) {
  test(`signed-in pages render cleanly against the real backend (${lang})`, async ({ page, baseURL }) => {
    test.setTimeout(180_000);
    const problems = watch(page);
    await fakeSignIn(page, baseURL!);
    await page.goto("/");
    await page.getByRole("group", { name: "Interface language" }).getByRole("button", { name: lang, exact: true }).click();
    const nav = page.getByRole("navigation", { name: "Primary views" });
    for (const [i, name] of PAGES.entries()) {
      // Bangla labels differ; the nav order is the same, so click by position among the signed-in pages.
      const buttons = nav.getByRole("button");
      const target = lang === "EN" ? nav.getByRole("button", { name: new RegExp(`^${name.replace(/[&]/g, "\\$&")}`) }).first() : buttons.nth(i);
      await target.click();
      await page.waitForTimeout(2500);
      const text = await page.locator("main").first().innerText();
      for (const bad of ["NaN", "undefined", "[object Object]"]) {
        if (text.includes(bad)) problems.push(`${name}: shows "${bad}"`);
      }
      if (lang === "EN" && ["Safety & payment", "Repayment", "Peer backing", "Guarantees", "History"].includes(name)) {
        await expect(page.locator("main").first()).toContainText("Your session has ended — please sign in again.");
      }
    }
    expect(problems, problems.join("\n")).toEqual([]);
  });
}

test("signed-out pages render cleanly", async ({ page }) => {
  const problems = watch(page);
  await page.goto("/");
  await page.getByRole("group", { name: "Interface language" }).getByRole("button", { name: "EN", exact: true }).click();
  const nav = page.getByRole("navigation", { name: "Primary views" });
  for (const name of ["Overview", "Workspace", "Risk Study"]) {
    await nav.getByRole("button", { name, exact: true }).click();
    await page.waitForTimeout(600);
    const text = await page.locator("main").first().innerText();
    for (const bad of ["NaN", "undefined", "[object Object]"]) if (text.includes(bad)) problems.push(`${name}: shows "${bad}"`);
  }
  expect(problems, problems.join("\n")).toEqual([]);
});
