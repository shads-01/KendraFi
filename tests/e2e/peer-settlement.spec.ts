// ADR-0008 worked example (rate-table v1.2): ৳10,000 for 30 days, total rate 5.00%; X 60% @ 3.50%, Y 25% @ 6.00%,
// Z 15% @ 8.00% lock at 4.80%. The borrower signs, then Step 3 shows the safety gates and releases the payout to the
// supplier (test ledger), and Step 4 records the first instalment. Browser-only sign-in (fakeSignIn) with the BFF
// mocked; every money figure comes from the engine fixture (tests/e2e/fixtures/peer-10k-worked-example.json).
import { test, expect, type Page } from "@playwright/test";
import { fakeSignIn } from "./nav";
import worked from "./fixtures/peer-10k-worked-example.json";

const ME = "00000000-0000-4000-8000-0000000000aa";
const [X, Y, Z] = worked.clearing.bids.map((b) => b.guarantor_id);
const REQ = "44444444-4444-4444-8444-444444444444";
const TERMS = "0x" + "c4".repeat(32);
const RECEIPT = "0x" + "9e".repeat(32);
const NAMES: Record<string, string> = { [X]: "X Rice Store", [Y]: "Y Spice House", [Z]: "Z Oil Depot" };
const WALLET = "0x71C0000000000000000000000000000000000a91";

function view(status: string, over: Record<string, unknown> = {}) {
  const signed = status !== "LOCKED";
  return {
    id: REQ, role: "BORROWER", status, amountBdt: 10000, tenorDays: 30, purpose: "Eid rice stock", supplierId: "MEGHNA-01",
    documentCount: 0, totalRateBps: 500, rateBand: "B/LOW", rateReasons: ["DSCR 1.70 → band B: 500 bps"], rateDscr: 1.7,
    rateEngineVersion: "rate-table/1.2", rateInputsHash: "0xabc", round: 1, roundDeadline: null,
    expiresAt: "2099-01-01T00:00:00.000Z", clearedRateBps: 480, clearing: worked.clearing, termsHash: TERMS,
    createdAt: "2026-12-12T00:00:00.000Z", appealOfId: null, appealNote: null, appeals: [], disbursedAt: null,
    graceEndsAt: null, closedAt: null, myAutoBid: null,
    rules: { single_guarantor_cap_bps: 6000, min_share_bps: 500, max_bid_rate_bps: 2000, min_guarantors: 2, max_guarantors: 4, max_rounds: 3, round_hours: 24 },
    settlement: "NOT_PRODUCED",
    borrower: { shopId: ME, shopName: "E2E Store", shopAddress: "Stall 14, Karwan Bazar", isYou: true, reputation: null },
    members: worked.clearing.bids.map((b) => ({
      guaranteeId: `g-${b.bid_id}`, shopId: b.guarantor_id, shopName: NAMES[b.guarantor_id], shopAddress: "Karwan Bazar", isYou: false,
      inviteStatus: "ACCEPTED", bidThisRound: false, consented: true, autoBid: false,
      reputation: { loansAgreed: 0, loansRepaid: 0, loansDefaulted: 0, bidsWon: 1, invitesAccepted: 1, invitesDeclined: 0 },
      latestBid: { id: b.bid_id, round: 1, shareBps: b.share_bps, rateBps: b.rate_bps, status: "ACCEPTED", createdAt: "2026-12-12T01:00:00.000Z" },
    })),
    bids: worked.clearing.bids.map((b) => ({ id: b.bid_id, shopId: b.guarantor_id, shopName: NAMES[b.guarantor_id], round: 1, shareBps: b.share_bps, rateBps: b.rate_bps, status: "ACCEPTED", source: "MANUAL", createdAt: "2026-12-12T01:00:00.000Z" })),
    events: [], consents: [], views: [],
    needsMyBid: false, needsMyConsent: !signed, waitingConsents: signed ? [] : ["E2E Store"],
    ...over,
  };
}

const GATES = ["SIGNED", "TERMS_INTACT", "ENGINE_REPLAY", "CAP", "RATE", "INVOICE", "NOT_FINANCED_TWICE", "SUPPLIER_KYB", "PARTIES_APPROVED", "NO_DEFAULTS"]
  .map((key) => ({ key, en: key, bn: key, ok: true, detail: "ok" }));

function settlement(status: string, plan: object, over: Record<string, unknown> = {}) {
  return {
    loanRequestId: REQ, status, mode: "SANDBOX_LEDGER", modeMeaning: "test ledger", graceDays: 3, termsHash: TERMS,
    amountBdt: 10000, tenorDays: 30, supplierId: "MEGHNA-01", gates: GATES, gatesFrom: status === "AGREED" ? "LIVE" : "AT_PAYOUT",
    supplier: { supplier_id: "MEGHNA-01", name: "Meghna Group Wholesale (Grains & Oils)", wallet: WALLET },
    canRelease: status === "AGREED", canRepay: status === "DISBURSED", disbursement: null, repayments: [],
    disbursedAt: null, graceEndsAt: null, guarantorNames: NAMES, plan, planError: null, ...over,
  };
}
const PAID_OUT = { amountBdt: 10000, supplierName: "Meghna Group Wholesale (Grains & Oils)", payeeWallet: WALLET, receiptHash: RECEIPT, releasedBy: "E2E Store", createdAt: "2026-12-12T02:00:00.000Z" };

async function mockBff(page: Page) {
  let status = "LOCKED";
  const sent: Record<string, unknown> = {};
  const json = (body: unknown, code = 200) => ({ status: code, contentType: "application/json", body: JSON.stringify(body) });
  await page.route(/\/api\/loan-requests$/, (route) => route.fulfill(json({ requests: [view(status)], hasShop: true })));
  await page.route(new RegExp(`/api/loan-requests/${REQ}$`), (route) => {
    if (route.request().method() === "POST") {
      sent.consent = route.request().postDataJSON();
      status = "AGREED";
    }
    return route.fulfill(json({ request: view(status) }));
  });
  await page.route(new RegExp(`/api/loan-requests/${REQ}/settlement$`), (route) =>
    route.fulfill(json({ settlement: status === "AGREED"
      ? settlement("AGREED", worked.plan_before_payout)
      : settlement("DISBURSED", worked.plan_after_payout, { disbursement: PAID_OUT }) })));
  await page.route(new RegExp(`/api/loan-requests/${REQ}/disburse$`), (route) => {
    sent.disburse = route.request().postDataJSON();
    status = "DISBURSED";
    return route.fulfill(json({ settlement: settlement("DISBURSED", worked.plan_after_payout, { disbursement: PAID_OUT }) }, 201));
  });
  await page.route(new RegExp(`/api/loan-requests/${REQ}/repayments$`), (route) => {
    sent.repay = route.request().postDataJSON();
    const p = worked.plan_after_first_payment;
    return route.fulfill(json({ payment: p.payment, settlement: settlement("DISBURSED", p, {
      disbursement: PAID_OUT,
      repayments: [{ id: "r1", amountBdt: p.payment!.amount_bdt, receiptHash: "0x" + "77".repeat(32), split: p.payment, createdAt: "2026-12-13T00:00:00.000Z" }],
    }) }, 201));
  });
  const p1 = worked.plan_after_first_payment;
  await page.route(/\/api\/loan-requests\/ledger$/, (route) => route.fulfill(json({
    mode: "SANDBOX_LEDGER", hasShop: true,
    totals: { borrowedBdt: 10000, payouts: 1, repaidBdt: p1.payment!.amount_bdt, repayments: 1, backed: 0 },
    loans: [{ id: REQ, role: "BORROWER", status: "DISBURSED", borrowerName: "E2E Store", supplierName: PAID_OUT.supplierName, amountBdt: 10000,
      tenorDays: 30, clearedRateBps: 480, myShareBps: null, myFeeBdt: null, paidBdt: p1.paid_bdt, outstandingBdt: p1.outstanding_bdt, payments: 1,
      disbursedAt: PAID_OUT.createdAt, closedAt: null, createdAt: "2026-12-12T00:00:00.000Z" }],
    entries: [
      { id: "r1", at: "2026-12-13T00:00:00.000Z", kind: "REPAYMENT", loanRequestId: REQ, role: "BORROWER", borrowerName: "E2E Store", supplierName: PAID_OUT.supplierName,
        amountBdt: p1.payment!.amount_bdt, principalBdt: p1.payment!.principal_bdt, feesBdt: p1.payment!.fees_bdt, myPartBdt: null, outstandingBdt: p1.outstanding_bdt, receiptHash: "0x" + "77".repeat(32) },
      { id: "d1", at: PAID_OUT.createdAt, kind: "PAYOUT", loanRequestId: REQ, role: "BORROWER", borrowerName: "E2E Store", supplierName: PAID_OUT.supplierName,
        amountBdt: 10000, principalBdt: null, feesBdt: null, myPartBdt: null, outstandingBdt: null, receiptHash: RECEIPT },
    ],
  })));
  return sent;
}

test("the 10k worked example locks at 4.80%, passes Step 3's gates, pays the supplier and takes an instalment", async ({ page, baseURL }) => {
  await fakeSignIn(page, baseURL!);
  const sent = await mockBff(page);
  await page.goto("/");
  await page.getByRole("group", { name: "Interface language" }).getByRole("button", { name: "EN", exact: true }).click();

  // Dashboard hero · the shop's own loan, not the demo: locked at 4.80% by three neighbours, waiting for its signature
  const hero = page.getByTestId("hero-live-ticket");
  await expect(hero).toHaveAttribute("data-status", "LOCKED");
  await expect(page.getByTestId("hero-live-title")).toContainText("4.80%");
  await expect(page.getByTestId("hero-live-title")).toContainText("for 30 days");
  await expect(page.getByTestId("hero-live-title")).toContainText("3 neighboring shops");
  await expect(hero).toContainText("X Rice Store 60%");
  await expect(page.getByTestId("hero-live-signatures")).toContainText("Waiting for: E2E Store");
  await expect(page.getByTestId("hero-live-cta")).toHaveText("Sign the terms");
  await page.getByTestId("hero-live-cta").click();
  await expect(page.getByTestId("bidding-room")).toBeVisible();

  // Step 2 · the group map shows each bid and the engine's verdict
  // The tab carries a "needs you" badge here, so its name only starts with "Peer backing".
  await page.getByRole("navigation", { name: "Primary views" }).getByRole("button", { name: /^Peer backing/ }).click();
  await expect(page.getByTestId("request-status")).toHaveAttribute("data-status", "LOCKED");
  await expect(page.getByTestId("group-hub")).toContainText("4.80% / 5.00% ✓");
  await expect(page.getByTestId("total-rate")).toHaveText("5.00%");
  await page.getByTestId("consent-box").getByRole("button", { name: "Sign these terms" }).click();
  expect(sent.consent).toEqual({ action: "consent", terms_hash: TERMS });
  await expect(page.getByTestId("request-status")).toHaveAttribute("data-status", "AGREED");

  // Step 3 · ten gates, the payee, and how each instalment splits
  await page.getByTestId("open-settlement").click();
  const step3 = page.getByTestId("peer-settlement");
  await expect(step3.getByText("Step 3 · Safety & Payment")).toBeVisible();
  await expect(page.getByTestId("ledger-mode")).toContainText("no real money · not on-chain");
  await expect(page.getByTestId("safety-gates").locator("[data-status=pass]")).toHaveCount(10);
  await expect(page.getByTestId("payout-amount")).toHaveText("৳10,000.00");
  const split = page.getByTestId("installment-split");
  await expect(split).toContainText("৳349.33");
  await expect(split).toContainText("৳333.33");
  for (const fee of ["৳7.00", "৳5.00", "৳4.00"]) await expect(split).toContainText(fee);

  await expect(page.getByTestId("release-payout")).toBeDisabled();
  await page.getByTestId("release-confirm").check();
  await page.getByTestId("release-payout").click();
  expect(sent.disburse).toEqual({ terms_hash: TERMS, confirm: true });
  await expect(page.getByTestId("payout-receipt").locator(`[title="${RECEIPT}"]`)).toBeVisible();
  await expect(page.getByTestId("settle-steps").locator("[aria-current=step]")).toContainText("Repaying");

  // Step 4 · first instalment, split by the engine
  await page.getByRole("button", { name: "Go to repayment" }).click();
  await expect(page.getByTestId("loan-standing")).toHaveAttribute("data-standing", "CURRENT");
  await page.getByTestId("pay-next").click();
  // Nothing is sent until the borrower confirms.
  expect(sent.repay).toBeUndefined();
  await page.getByTestId("confirm-pay-yes").click();
  await expect(page.getByTestId("repay-done")).toContainText("৳349.33 paid from your wallet");
  await expect(page.getByTestId("repay-wallet")).toContainText("Paid from your wallet");
  expect(sent.repay).toEqual({ amount_bdt: 349.33 });
  await expect(page.getByTestId("repayment-history")).toContainText("principal ৳333.33");
  await expect(page.getByTestId("guarantor-split")).toContainText("X Rice Store");
  await expect(page.getByTestId("default-preview")).toBeVisible();

  // Bidding history · the request with its outcome, opening straight into repayment
  await page.getByRole("navigation", { name: "Primary views" }).getByRole("button", { name: "Bidding history", exact: true }).click();
  const bidRow = page.getByTestId("neighbour-history-row");
  await expect(bidRow).toHaveAttribute("data-status", "DISBURSED");
  await expect(bidRow).toContainText("3 backers chosen");
  await expect(bidRow).toContainText("5.00% · 4.80%");
  await bidRow.getByRole("button", { name: "Repayment" }).click();
  await expect(page.getByTestId("repayment-totals")).toBeVisible();

  // History · the payout and the instalment as ledger rows, each with its receipt
  await page.getByRole("navigation", { name: "Primary views" }).getByRole("button", { name: "History", exact: true }).click();
  const history = page.getByTestId("ledger-history");
  await expect(history.getByTestId("history-totals")).toContainText("৳10,000.00");
  await expect(history.getByTestId("history-loan")).toHaveAttribute("data-status", "DISBURSED");
  await expect(history.getByTestId("history-entry")).toHaveCount(2);
  await expect(history.locator("[data-kind=REPAYMENT]")).toContainText("principal ৳333.33");
  await history.getByRole("button", { name: "I backed" }).click();
  await expect(history.getByTestId("history-loan")).toHaveCount(0);
});
