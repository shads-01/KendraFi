import type { Page } from "@playwright/test";

/** Owner consent: press and hold the hold-to-sign button past its 1.2 s threshold. */
export async function holdToSign(page: Page) {
  const button = page.getByRole("button", { name: /Hold 1\.2s to sign/ });
  await button.waitFor({ timeout: 30_000 });
  await button.hover();
  await page.mouse.down();
  await page.waitForTimeout(1_600);
  await page.mouse.up();
}

/**
 * Submit a request through the real quote step: `submit` triggers it (chip or Evaluate Live).
 * A QUOTED request is signed; a held one goes straight to its recorded block, as in the product.
 */
export async function quoteAndSign(page: Page, submit: () => Promise<void>) {
  const quote = page.waitForResponse(
    (r) => r.url().endsWith("/api/kendra/quote") && r.request().method() === "POST",
    { timeout: 45_000 },
  );
  await submit();
  const body = await (await quote).json().catch(() => null);
  if (body?.status === "QUOTED") await holdToSign(page);
}
