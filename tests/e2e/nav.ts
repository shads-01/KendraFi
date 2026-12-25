import fs from "node:fs";
import path from "node:path";
import type { Page } from "@playwright/test";

/** Header pages (src/app/page.tsx). Signed out: Overview · Workspace · Risk Study. Signed in: Dashboard + one page per step + History. */
export type AppPage =
  | "Overview" | "Workspace" | "Risk Study"
  | "Dashboard" | "Request money" | "Peer backing" | "Safety & payment" | "Repayment" | "Guarantees" | "History";

const STEP_PAGES = new Set<AppPage>(["Request money", "Peer backing", "Safety & payment", "Repayment"]);

/** Click a header page. Signed out there are no step pages: every step lives on Workspace, so that is clicked instead. */
export async function showPage(page: Page, name: AppPage) {
  const nav = page.getByRole("navigation", { name: "Primary views" });
  const tab = nav.getByRole("button", { name, exact: true });
  if (STEP_PAGES.has(name) && (await tab.count()) === 0) {
    await nav.getByRole("button", { name: "Workspace", exact: true }).click();
    return;
  }
  await tab.click();
}

/** Open the app signed out, in English, on the Workspace. It runs nothing by itself. */
export async function openApp(page: Page) {
  await page.goto("/");
  await page.getByRole("group", { name: "Interface language" }).getByRole("button", { name: "EN", exact: true }).click();
  await showPage(page, "Workspace");
}

/** Open the app signed out, in English, and launch a guided scenario from the Overview hero (the Workspace has no scenario picker). */
export async function launchScenario(page: Page, preview: "Approved" | "Blocked" | "Held" = "Approved") {
  await page.goto("/");
  await page.getByRole("group", { name: "Interface language" }).getByRole("button", { name: "EN", exact: true }).click();
  await page.getByRole("group", { name: "Preview scenario on hero card" }).getByRole("button", { name: preview, exact: true }).click();
  await page.getByRole("button", { name: /Open Live Workspace/ }).click();
}

/** Open the app and run guided Scenario A. */
export const openWithScenarioA = (page: Page) => launchScenario(page);

function resolveSupabaseUrl(): string {
  const fromEnv = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  if (fromEnv) return fromEnv;
  for (const file of [".env.local", ".env"]) {
    const full = path.resolve(__dirname, "../..", file);
    if (!fs.existsSync(full)) continue;
    const content = fs.readFileSync(full, "utf8");
    const match = content.match(/^NEXT_PUBLIC_SUPABASE_URL=(.*)$/m)?.[1]?.trim().replace(/^["']|["']$/g, "");
    if (match) return match;
  }
  return "https://placeholder.supabase.co";
}

/**
 * Pose as a signed-in shop owner in the browser only: a session cookie that supabase-js reads without a network
 * call, and a mocked shop profile. Server routes still see a signed-out visitor.
 */
export async function fakeSignIn(page: Page, baseURL: string) {
  const url = resolveSupabaseUrl();
  const ref = new URL(url).hostname.split(".")[0];
  const user = { id: "00000000-0000-4000-8000-000000000e2e", email: "e2e-owner@kendrafi.test", aud: "authenticated", role: "authenticated", app_metadata: {}, user_metadata: {}, created_at: new Date().toISOString() };
  const session = { access_token: "e2e", refresh_token: "e2e", token_type: "bearer", expires_in: 3600, expires_at: 4102444800, user };
  await page.context().addCookies([{
    name: `sb-${ref}-auth-token`,
    value: "base64-" + Buffer.from(JSON.stringify(session)).toString("base64url"),
    url: baseURL,
  }]);
  await page.route("**/api/shop/profile", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({
      account: { email: user.email, name: "E2E Owner", role: "OWNER", organization: "E2E Store" },
      shop: { status: "APPROVED", shopName: "E2E Store", community: "KARWAN_BAZAR", shopAddress: "Stall 14, Karwan Bazar" },
    }) }),
  );
}
