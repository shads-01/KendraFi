// Guarantee requests between shops: ask neighbours from Request money, answer on the Guarantees page.
// Browser-only sign-in (fakeSignIn) with the BFF mocked; the routes themselves are unit-tested (tests/part4/guarantees).
import { test, expect, type Page } from "@playwright/test";
import { INVOICE_ID, fillRequest, openShopRequest, saveSalesHistory, uploadInvoice } from "./shop";

const KAMAL = { id: "22222222-2222-4222-8222-222222222222", shopName: "Kamal Rice Agency", ownerName: "Kamal Hossain", shopAddress: "D-1, Karwan Bazar", role: "OWNER", isYou: false };
const NASRIN = { id: "33333333-3333-4333-8333-333333333333", shopName: "Nasrin Spice House", ownerName: "Nasrin Akter", shopAddress: "D-2, Karwan Bazar", role: "OWNER", isYou: false };
const ME = { id: "11111111-1111-4111-8111-111111111111", shopName: "E2E Store", ownerName: "E2E Owner", shopAddress: "Stall 14", role: "OWNER", isYou: true };
const party = (s: typeof KAMAL) => ({ shopId: s.id, shopName: s.shopName, ownerName: s.ownerName, shopAddress: s.shopAddress });

type G = Record<string, unknown> & { id: string; status: string };

/** An in-memory /api/guarantees for one browser: sent requests start PENDING; received ones can be answered. */
async function mockGuarantees(page: Page, received: G[] = []) {
  const sent: G[] = [];
  const posts: Record<string, unknown>[] = [];
  const patches: Record<string, unknown>[] = [];
  await page.route("**/api/team/community", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ community: "KARWAN_BAZAR", shops: [ME, KAMAL, NASRIN] }) }));
  await page.route("**/api/guarantees", (route) => {
    if (route.request().method() === "POST") {
      const body = route.request().postDataJSON();
      posts.push(body);
      for (const id of body.guarantor_ids as string[]) {
        const g = [KAMAL, NASRIN].find((s) => s.id === id)!;
        sent.unshift({ id: `sent-${id}`, amountBdt: body.amount_bdt, tenorDays: body.tenor_days, message: body.message, status: "PENDING",
          responseNote: null, createdAt: "2026-12-12T10:00:00Z", respondedAt: null, borrower: party(ME), guarantor: party(g) });
      }
      return route.fulfill({ status: 201, contentType: "application/json", body: JSON.stringify({ requests: sent }) });
    }
    return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ sent, received, hasShop: true }) });
  });
  // The bidding flow (ADR-0008): sending to neighbours creates a loan request and one PENDING invite each.
  const loanPosts: Record<string, unknown>[] = [];
  await page.route(/\/api\/loan-requests$/, (route) => {
    if (route.request().method() !== "POST") {
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ requests: [], hasShop: true }) });
    }
    const body = route.request().postDataJSON();
    loanPosts.push(body);
    for (const id of body.guarantor_ids as string[]) {
      const g = [KAMAL, NASRIN].find((s) => s.id === id)!;
      sent.unshift({ id: `sent-${id}`, amountBdt: body.amount_bdt, tenorDays: body.tenor_days, message: body.note, status: "PENDING",
        responseNote: null, createdAt: "2026-12-12T10:00:00Z", respondedAt: null, loanRequestId: "req-1", borrower: party(ME), guarantor: party(g) });
    }
    return route.fulfill({ status: 201, contentType: "application/json", body: JSON.stringify({ request: { id: "req-1" } }) });
  });
  await page.route("**/api/guarantees/*", (route) => {
    const id = route.request().url().split("/").pop()!;
    const body = route.request().postDataJSON();
    patches.push({ id, ...body });
    const g = [...sent, ...received].find((x) => x.id === id)!;
    g.status = body.action === "accept" ? "ACCEPTED" : body.action === "decline" ? "DECLINED" : "CANCELLED";
    g.responseNote = body.note ?? null;
    g.respondedAt = "2026-12-12T11:00:00Z";
    return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ request: g }) });
  });
  // Registered last so it wins over the wildcard above: this shop has no stakes yet.
  await page.route("**/api/guarantees/exposure", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ items: [], summary: null, hasShop: true }) }));
  return { posts, patches, loanPosts };
}

test("a shop sends its request to two neighbours for bidding and follows their answers", async ({ page, baseURL }) => {
  const { loanPosts } = await mockGuarantees(page);
  await openShopRequest(page, baseURL!);

  const picker = page.getByTestId("guarantor-picker");
  await expect(picker.getByRole("listitem")).toHaveCount(2); // never the shop itself
  await expect(picker).not.toContainText("E2E Store");

  await picker.getByLabel("Ask Kamal Rice Agency").check();
  await picker.getByLabel("Ask Nasrin Spice House").check();
  // Sales history, purpose, amount and invoice come first; without them nothing is sent.
  const send = page.getByTestId("send-to-neighbours");
  await expect(send).toBeDisabled();
  await saveSalesHistory(page);
  await fillRequest(page, "Eid stock of rice");
  await page.getByLabel("Loan amount").fill("30000");
  await uploadInvoice(page);
  await expect(send).toHaveText(/Send to 2 neighbours for bidding/);
  await send.click();

  // The neighbours bid on Peer backing; the request carries the invoice and both neighbours.
  await expect(page.getByTestId("bidding-room")).toBeVisible();
  expect(loanPosts).toHaveLength(1);
  expect(loanPosts[0]).toMatchObject({ guarantor_ids: [KAMAL.id, NASRIN.id], amount_bdt: 30000, tenor_days: 30, note: "Eid stock of rice", invoice_id: INVOICE_ID });

  await page.getByRole("navigation", { name: "Primary views" }).getByRole("button", { name: "Guarantees", exact: true }).click();
  await expect(page.getByRole("main", { name: "Guarantee requests" })).toBeVisible();
  await page.getByRole("tab", { name: /You asked/ }).click();
  await expect(page.getByTestId("guarantee-sent")).toHaveCount(2);
  await page.getByRole("button", { name: "Cancel request to Nasrin Spice House" }).click();
  await expect(page.getByTestId("guarantee-sent").filter({ hasText: "Nasrin Spice House" }).locator('[data-status="CANCELLED"]')).toBeVisible();
});

test("a shop answers a request from a neighbour on the Guarantees page", async ({ page, baseURL }) => {
  const incoming: G = {
    id: "44444444-4444-4444-8444-444444444444", amountBdt: 45000, tenorDays: 20, message: "Restock fish before Friday market",
    status: "PENDING", responseNote: null, createdAt: "2026-12-12T09:00:00Z", respondedAt: null, borrower: party(KAMAL), guarantor: party(ME),
  };
  const { patches } = await mockGuarantees(page, [incoming]);
  await openShopRequest(page, baseURL!);

  // The nav shows one request waiting for this shop's answer.
  const nav = page.getByRole("navigation", { name: "Primary views" });
  await nav.getByRole("button", { name: "Guarantees 1 waiting for your answer" }).click();

  await expect(page.getByTestId("stat-pending-for-you")).toHaveText("1");
  const card = page.getByTestId("guarantee-received");
  await expect(card).toContainText("Kamal Rice Agency");
  await expect(card).toContainText("৳45,000");
  await expect(card).toContainText("Restock fish before Friday market");
  await card.getByLabel("Reply to Kamal Rice Agency").fill("Happy to back you");
  await card.getByRole("button", { name: "Accept" }).click();

  await expect(card.locator('[data-status="ACCEPTED"]')).toBeVisible();
  await expect(card).toContainText("Happy to back you");
  await expect(card.getByRole("button", { name: "Accept" })).toHaveCount(0);
  expect(patches).toEqual([{ id: incoming.id, action: "accept", note: "Happy to back you" }]);
});
