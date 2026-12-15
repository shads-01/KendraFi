import { beforeEach, describe, expect, it, vi } from "vitest";

// ADR-0008 Option A settlement routes: payout (Step 3), repayments (Step 4), auto-bid, ask again, views, exposure.
const mocks = vi.hoisted(() => ({
  getAuthContext: vi.fn(),
  python: vi.fn(),
  statement: vi.fn(),
  shopFindUnique: vi.fn(),
  shopFindMany: vi.fn(),
  invoiceFindFirst: vi.fn(),
  lrCount: vi.fn(),
  lrCreate: vi.fn(),
  lrFindUnique: vi.fn(),
  lrFindMany: vi.fn(),
  lrUpdateMany: vi.fn(),
  lrGroupBy: vi.fn(),
  gCreate: vi.fn(),
  gGroupBy: vi.fn(),
  bidCreate: vi.fn(),
  bidUpdateMany: vi.fn(),
  bidGroupBy: vi.fn(),
  eventCreate: vi.fn(),
  disbCreate: vi.fn(),
  disbFindUnique: vi.fn(),
  disbAggregate: vi.fn(),
  repayCreate: vi.fn(),
  repayAggregate: vi.fn(),
  repayFindMany: vi.fn(),
  autoUpsert: vi.fn(),
  autoUpdateMany: vi.fn(),
  queryRaw: vi.fn(),
  executeRaw: vi.fn(),
  walletUpdate: vi.fn(),
  walletEntryCreate: vi.fn(),
  noteCreateMany: vi.fn(),
  noteFindMany: vi.fn(),
  noteUpdateMany: vi.fn(),
}));

vi.mock("@/lib/auth-context", async (orig) => {
  const real = await orig<typeof import("@/lib/auth-context")>();
  const { can } = await import("@/lib/rbac");
  return {
    ...real,
    requirePermission: async (action: Parameters<typeof can>[1]) => {
      const ctx = await mocks.getAuthContext();
      if (!ctx) throw new real.AuthzError(401, "unauthenticated");
      if (!can(ctx.role, action)) throw new real.AuthzError(403, "forbidden");
      return ctx;
    },
  };
});
vi.mock("@/lib/zerotrust", () => {
  class PythonBackendError extends Error {
    constructor(public status: number, public upstreamBody = "") {
      super(`python ${status}`);
    }
  }
  return { callPythonBackend: mocks.python, PythonBackendError };
});
vi.mock("@/lib/shop-loan", async (orig) => ({
  ...(await orig<typeof import("@/lib/shop-loan")>()),
  latestStatement: mocks.statement,
}));
// Shop-approval locks are covered by tests/part4/shop-status.test.ts; these suites test the feature paths with
// every shop APPROVED, as their fixtures already are.
vi.mock("@/lib/shop-status", async (orig) => ({
  ...(await orig<typeof import("@/lib/shop-status")>()),
  lockShopsInTx: async () => null,
  assertShopsApprovedInTx: async () => undefined,
}));
vi.mock("@/lib/prisma", () => {
  const client = {
    shopProfile: { findUnique: mocks.shopFindUnique, findMany: mocks.shopFindMany },
    invoiceDocument: { findFirst: mocks.invoiceFindFirst },
    requestDocument: { findMany: vi.fn().mockResolvedValue([]) },
    loanRequest: {
      count: mocks.lrCount, create: mocks.lrCreate, findUnique: mocks.lrFindUnique, findMany: mocks.lrFindMany,
      updateMany: mocks.lrUpdateMany, groupBy: mocks.lrGroupBy,
    },
    guaranteeRequest: { create: mocks.gCreate, groupBy: mocks.gGroupBy },
    guaranteeBid: { create: mocks.bidCreate, updateMany: mocks.bidUpdateMany, groupBy: mocks.bidGroupBy },
    bidEvent: { create: mocks.eventCreate },
    loanDisbursement: { create: mocks.disbCreate, findUnique: mocks.disbFindUnique, aggregate: mocks.disbAggregate },
    loanRepayment: { create: mocks.repayCreate, aggregate: mocks.repayAggregate, findMany: mocks.repayFindMany },
    loanAutoBid: { upsert: mocks.autoUpsert, updateMany: mocks.autoUpdateMany },
    wallet: { update: mocks.walletUpdate },
    walletEntry: { create: mocks.walletEntryCreate },
    notification: { createMany: mocks.noteCreateMany, findMany: mocks.noteFindMany, updateMany: mocks.noteUpdateMany },
    $queryRaw: mocks.queryRaw,
    $executeRaw: mocks.executeRaw,
    groupMember: { findFirst: vi.fn().mockResolvedValue(null) },
    loanReschedule: { findFirst: vi.fn().mockResolvedValue(null), count: vi.fn().mockResolvedValue(0) },
    $transaction: (arg: unknown): unknown =>
      typeof arg === "function" ? (arg as (tx: unknown) => unknown)(client) : Promise.all(arg as Promise<unknown>[]),
  };
  return { prisma: client };
});

import { POST as DISBURSE } from "@/app/api/loan-requests/[id]/disburse/route";
import { POST as REPAY } from "@/app/api/loan-requests/[id]/repayments/route";
import { DELETE as AUTO_OFF, PUT as AUTO } from "@/app/api/loan-requests/[id]/auto-bid/route";
import { POST as ACT } from "@/app/api/loan-requests/[id]/route";
import { GET as SETTLEMENT } from "@/app/api/loan-requests/[id]/settlement/route";
import { GET as EXPOSURE } from "@/app/api/guarantees/exposure/route";
import { GET as LEDGER } from "@/app/api/loan-requests/ledger/route";
import { POST as SIM_DEFAULT } from "@/app/api/loan-requests/[id]/default/route";
import { GET as DEFAULTS } from "@/app/api/loan-requests/defaults/route";
import { GET as NOTES, POST as NOTES_READ } from "@/app/api/notifications/route";
import { PythonBackendError } from "@/lib/zerotrust";
import { Prisma } from "@prisma/client";
import { termsHashOf, type Clearing } from "@/lib/loan-requests";

const ME = "11111111-1111-4111-8111-111111111111";
const X = "22222222-2222-4222-8222-222222222222";
const Y = "33333333-3333-4333-8333-333333333333";
const OUT = "55555555-5555-4555-8555-555555555555";
const REQ = "44444444-4444-4444-8444-444444444444";
const NEW = "77777777-7777-4777-8777-777777777777";
const INVOICE = "66666666-6666-4666-8666-666666666666";
const WALLET = "0x71C0000000000000000000000000000000000A91";
const owner = (role = "OWNER") => ({ user: { id: "u" }, organization: { id: "org" }, role });
const shop = (id: string) => ({ id, status: "APPROVED", community: "KARWAN_BAZAR" });
const party = (id: string, name: string) => ({ id, shopName: name, shopAddress: "Karwan Bazar" });
const params = { params: Promise.resolve({ id: REQ }) };
const json = (url: string, method: string, body?: unknown) =>
  new Request(`http://localhost/api/loan-requests/${REQ}${url}`, { method, body: body === undefined ? undefined : JSON.stringify(body) });

const LOCKED: Clearing = {
  status: "LOCKED", round: 1, covered_bps: 10000, weighted_rate_bps: 425, total_rate_bps: 500, borrower_interest_bdt: 425,
  amount_bdt: 10000, next_round_hint: null, version: "rate-table/1.2",
  bids: [
    { bid_id: "b1", guarantor_id: X, share_bps: 6000, rate_bps: 350, accepted_share_bps: 6000, accepted: true, amount_bdt: 6000, fee_bdt: 210, weighted_contribution_bps: 210 },
    { bid_id: "b2", guarantor_id: Y, share_bps: 4000, rate_bps: 537, accepted_share_bps: 4000, accepted: true, amount_bdt: 4000, fee_bdt: 214.8, weighted_contribution_bps: 214 },
  ],
};
const base = { id: REQ, amountBdt: 10000, tenorDays: 30, totalRateBps: 500 };
const TERMS = termsHashOf(base as never, LOCKED);

function row(over: Record<string, unknown> = {}) {
  return {
    ...base, borrowerProfileId: ME, purpose: "Eid rice stock", invoiceId: INVOICE, supplierId: "SUP-MEGHNA", documentIds: [],
    status: "AGREED", rateBand: "B/LOW", rateReasons: [], rateDscr: 1.7, rateEngineVersion: "rate-table/1.2", rateInputsHash: "0xabc",
    round: 1, roundDeadline: null, clearedRateBps: 425, clearing: LOCKED, termsHash: TERMS,
    expiresAt: new Date(Date.now() + 3_600_000), createdAt: new Date(), updatedAt: new Date(),
    appealOfId: null, appealNote: null, disbursedAt: null, graceEndsAt: null, closedAt: null,
    borrower: party(ME, "Ma er Doya"),
    guarantees: [
      { id: "g1", status: "ACCEPTED", guarantorProfileId: X, respondedAt: new Date(), guarantor: party(X, "X Store") },
      { id: "g2", status: "ACCEPTED", guarantorProfileId: Y, respondedAt: new Date(), guarantor: party(Y, "Y Store") },
    ],
    bids: [
      { id: "b1", loanRequestId: REQ, guarantorProfileId: X, round: 1, shareBps: 6000, rateBps: 350, status: "ACCEPTED", source: "MANUAL", createdAt: new Date(1) },
      { id: "b2", loanRequestId: REQ, guarantorProfileId: Y, round: 1, shareBps: 4000, rateBps: 537, status: "ACCEPTED", source: "MANUAL", createdAt: new Date(2) },
    ],
    events: [],
    consents: [ME, X, Y].map((p) => ({ profileId: p, termsHash: TERMS, role: p === ME ? "BORROWER" : "GUARANTOR", createdAt: new Date() })),
    views: [], autoBids: [], appeals: [],
    ...over,
  };
}

const plan = (over: Record<string, unknown> = {}) => ({
  version: "rate-table/1.2", principal_bdt: 10000, interest_bdt: 424.8, gross_bdt: 10424.8, paid_bdt: 347.49, outstanding_bdt: 10077.31,
  principal_repaid_bdt: 333.33, interest_paid_bdt: 14.16, principal_outstanding_bdt: 9666.67, installment_count: 30,
  installment: { amount_bdt: 347.49, principal_bdt: 333.33, fees_bdt: [7, 7.16] },
  guarantors: [], schedule: { rows: [], next_due_bdt: 347.49, next_due_at: null }, default_preview: [],
  standing: "CURRENT", arrears_bdt: 0, expected_paid_bdt: 0, due_at: null, grace_days: 3, grace_ends_at: null,
  payment: { amount_bdt: 347.49, principal_bdt: 333.33, fees_bdt: [7, 7.16] }, ...over,
});

/** The engine and the KYB list, by endpoint. */
function engine(overrides: Record<string, unknown> = {}) {
  mocks.python.mockImplementation(async (path: string) => {
    if (path in overrides) {
      const v = overrides[path];
      if (v instanceof Error) throw v;
      return v;
    }
    if (path === "/api/kendra/clear-bids") return LOCKED;
    if (path === "/api/kendra/suppliers") return { suppliers: [{ supplier_id: "SUP-MEGHNA", name: "Meghna Wholesale", wallet: WALLET }] };
    if (path === "/api/kendra/peer-repayment-plan") return plan();
    if (path === "/api/kendra/loan-ceiling") return { version: "rate-table/1.2", cycle: 1, ceiling_bdt: 50000, next_if_on_time_bdt: 75000, max_ceiling_bdt: 500000, blocked: false, steps: [] };
    if (path === "/api/kendra/peer-exposure") return { totals: { stake_bdt: 6000, at_risk_bdt: 0, fee_bdt: 210, fee_earned_bdt: 0 }, by_stage: {}, avg_30d_inflow_bdt: null, at_risk_to_30d_inflow: null };
    if (path === "/api/kendra/rate-quote") return { eligible: true, total_rate_bps: 500, band: "B/LOW", reasons: [], dscr: 1.7, cv: 0.2, inputs_hash: "0xdef", version: "rate-table/1.2", risk_status: "VERIFIED" };
    throw new Error(`unexpected ${path}`);
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getAuthContext.mockResolvedValue(owner());
  mocks.shopFindUnique.mockResolvedValue(shop(ME));
  mocks.shopFindMany.mockImplementation(async (q: { where: { id: { in: string[] } } }) => q.where.id.in.map((id) => ({ id, status: "APPROVED" })));
  mocks.invoiceFindFirst.mockResolvedValue({ id: INVOICE, extraction: { total_amount_bdt: 12000, supplier_id: "SUP-MEGHNA" }, reader: "GEMINI_2_5_FLASH" });
  mocks.lrCount.mockResolvedValue(0);
  mocks.lrFindUnique.mockResolvedValue(row());
  mocks.lrUpdateMany.mockResolvedValue({ count: 1 });
  mocks.lrFindMany.mockResolvedValue([]);
  mocks.lrGroupBy.mockResolvedValue([]);
  mocks.gGroupBy.mockResolvedValue([]);
  mocks.bidGroupBy.mockResolvedValue([]);
  mocks.bidUpdateMany.mockResolvedValue({ count: 0 });
  mocks.disbFindUnique.mockResolvedValue(null);
  mocks.repayFindMany.mockResolvedValue([]);
  mocks.repayAggregate.mockResolvedValue({ _sum: { amountBdt: null }, _count: { _all: 0 } });
  mocks.disbAggregate.mockResolvedValue({ _sum: { amountBdt: null }, _count: { _all: 0 } });
  mocks.statement.mockResolvedValue({ shop_ref: "s", c_sub_bdt: 500, transfers: [] });
  mocks.executeRaw.mockResolvedValue(1);
  mocks.walletUpdate.mockResolvedValue({ balanceBdt: new Prisma.Decimal("5000.00") });
  mocks.walletEntryCreate.mockResolvedValue({ id: "e1" });
  engine();
});

/** The wallet entries written in this test, as [profileId, kind, amount]. */
const walletPosts = () =>
  mocks.walletEntryCreate.mock.calls.map((c) => [c[0].data.profileId, c[0].data.kind, Number(c[0].data.amountBdt)]);

describe("POST /api/loan-requests/:id/disburse (Step 3)", () => {
  const disburse = (body: unknown) => DISBURSE(json("/disburse", "POST", body), params);

  it("needs a signed-in owner or admin", async () => {
    mocks.getAuthContext.mockResolvedValue(null);
    expect((await disburse({ terms_hash: TERMS, confirm: true })).status).toBe(401);
    mocks.getAuthContext.mockResolvedValue(owner("MEMBER"));
    expect((await disburse({ terms_hash: TERMS, confirm: true })).status).toBe(403);
  });

  it("validates the terms hash and the explicit confirmation", async () => {
    expect((await disburse({ terms_hash: "nope", confirm: true })).status).toBe(400);
    expect((await disburse({ terms_hash: TERMS })).status).toBe(400);
  });

  it("is not found for an outsider and refused for a guarantor", async () => {
    mocks.shopFindUnique.mockResolvedValue(shop(OUT));
    expect((await disburse({ terms_hash: TERMS, confirm: true })).status).toBe(404);
    mocks.shopFindUnique.mockResolvedValue(shop(X));
    expect((await disburse({ terms_hash: TERMS, confirm: true })).status).toBe(403);
  });

  it("refuses before everyone has signed (not AGREED)", async () => {
    mocks.lrFindUnique.mockResolvedValue(row({ status: "LOCKED" }));
    expect((await disburse({ terms_hash: TERMS, confirm: true })).status).toBe(409);
  });

  it("pays nothing when a safety gate fails, and says which", async () => {
    mocks.invoiceFindFirst.mockResolvedValue({ id: INVOICE, extraction: { total_amount_bdt: 5000, supplier_id: "SUP-MEGHNA" } });
    const res = await disburse({ terms_hash: TERMS, confirm: true });
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.error).toBe("SAFETY_GATE_FAILED");
    expect(body.gates.find((g: { key: string }) => g.key === "INVOICE").ok).toBe(false);
    expect(mocks.disbCreate).not.toHaveBeenCalled();
  });

  it("refuses an invoice another request already financed", async () => {
    mocks.lrCount.mockImplementation(async (q: { where: { invoiceId?: string } }) => (q.where.invoiceId ? 1 : 0));
    const body = await (await disburse({ terms_hash: TERMS, confirm: true })).json();
    expect(body.gates.find((g: { key: string }) => g.key === "NOT_FINANCED_TWICE").ok).toBe(false);
  });

  it("refuses when the stored terms no longer hash to what was signed", async () => {
    mocks.lrFindUnique.mockResolvedValue(row({ clearing: { ...LOCKED, borrower_interest_bdt: 1 } }));
    const body = await (await disburse({ terms_hash: TERMS, confirm: true })).json();
    expect(body.gates.find((g: { key: string }) => g.key === "TERMS_INTACT").ok).toBe(false);
  });

  it("with every gate passing, records the payout to the KYB supplier in the test ledger", async () => {
    mocks.lrFindUnique.mockResolvedValueOnce(row()).mockResolvedValueOnce(row()).mockResolvedValue(row({ status: "DISBURSED", disbursedAt: new Date() }));
    const res = await disburse({ terms_hash: TERMS, confirm: true });
    expect(res.status).toBe(201);
    const data = mocks.disbCreate.mock.calls[0][0].data;
    expect(data).toMatchObject({ loanRequestId: REQ, supplierId: "SUP-MEGHNA", payeeWallet: WALLET, mode: "SANDBOX_LEDGER", termsHash: TERMS });
    expect(data.receiptHash).toMatch(/^0x[0-9a-f]{64}$/);
    expect(data.gates.every((g: { ok: boolean }) => g.ok)).toBe(true);
    expect(mocks.lrUpdateMany.mock.calls[0][0]).toMatchObject({ where: { id: REQ, status: "AGREED" }, data: { status: "DISBURSED" } });
    expect(mocks.eventCreate.mock.calls.at(-1)![0].data.type).toBe("DISBURSED");
    // The loan lands in the borrower's wallet and goes straight on to the supplier.
    expect(walletPosts()).toEqual([[ME, "LOAN_IN", 10000], [ME, "SUPPLIER_OUT", 10000]]);
  });
});

describe("POST /api/loan-requests/:id/repayments (Step 4)", () => {
  const repay = (body: unknown) => REPAY(json("/repayments", "POST", body), params);
  beforeEach(() => mocks.lrFindUnique.mockResolvedValue(row({ status: "DISBURSED", disbursedAt: new Date() })));

  it("validates the amount", async () => {
    expect((await repay({ amount_bdt: -1 })).status).toBe(400);
    expect((await repay({ amount_bdt: 1.234 })).status).toBe(400);
    expect((await repay({ amount_bdt: "100" })).status).toBe(400);
  });

  it("only the borrower repays, only while the loan is paid out", async () => {
    mocks.shopFindUnique.mockResolvedValue(shop(X));
    expect((await repay({ amount_bdt: 100 })).status).toBe(403);
    mocks.shopFindUnique.mockResolvedValue(shop(ME));
    mocks.lrFindUnique.mockResolvedValue(row({ status: "AGREED" }));
    expect((await repay({ amount_bdt: 100 })).status).toBe(409);
  });

  it("asks the engine to split the payment and stores its split with a receipt", async () => {
    const res = await repay({ amount_bdt: 347.49 });
    expect(res.status).toBe(201);
    const call = mocks.python.mock.calls.find((c) => c[0] === "/api/kendra/peer-repayment-plan");
    expect(call![1]).toMatchObject({ paid_bdt: 0, payment_bdt: 347.49 });
    expect(mocks.queryRaw).toHaveBeenCalled();
    expect(mocks.repayCreate.mock.calls[0][0].data).toMatchObject({ loanRequestId: REQ, mode: "SANDBOX_LEDGER", paidByProfileId: ME });
    expect((await res.json()).payment.principal_bdt).toBe(333.33);
    expect(walletPosts()).toEqual([[ME, "REPAY_OUT", 347.49]]);
    expect(mocks.walletUpdate.mock.calls[0][0].where).toMatchObject({ profileId: ME, balanceBdt: { gte: expect.anything() } });
  });

  it("is refused when the wallet balance is short, and nothing is recorded", async () => {
    mocks.walletUpdate.mockRejectedValue(new Prisma.PrismaClientKnownRequestError("no row", { code: "P2025", clientVersion: "test" }));
    const res = await repay({ amount_bdt: 347.49 });
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe("insufficient_balance");
    expect(mocks.repayCreate).not.toHaveBeenCalled();
  });

  it("the last payment marks the loan REPAID", async () => {
    engine({ "/api/kendra/peer-repayment-plan": plan({
      standing: "REPAID", outstanding_bdt: 0,
      guarantors: [
        { guarantor_id: X, accepted_share_bps: 6000, fee_bdt: 210, fee_earned_bdt: 210, fee_pending_bdt: 0, at_risk_bdt: 0 },
        { guarantor_id: Y, accepted_share_bps: 4000, fee_bdt: 214.8, fee_earned_bdt: 214.8, fee_pending_bdt: 0, at_risk_bdt: 0 },
      ],
    }) });
    await repay({ amount_bdt: 10424.8 });
    expect(mocks.lrUpdateMany.mock.calls[0][0]).toMatchObject({ data: { status: "REPAID" } });
    expect(walletPosts()).toEqual([[ME, "REPAY_OUT", 10424.8], [X, "FEE_IN", 210], [Y, "FEE_IN", 214.8]]);
  });

  it("refuses more than is still owed", async () => {
    engine({ "/api/kendra/peer-repayment-plan": new PythonBackendError(400, "") });
    expect((await repay({ amount_bdt: 99999 })).status).toBe(400);
    expect(mocks.repayCreate).not.toHaveBeenCalled();
  });
});

describe("PUT/DELETE /api/loan-requests/:id/auto-bid", () => {
  const put = (body: unknown) => AUTO(json("/auto-bid", "PUT", body), params);

  it("is for accepted members only, inside the pack limits", async () => {
    expect((await put({ share_bps: 3000, rate_bps: 400 })).status).toBe(403);
    mocks.shopFindUnique.mockResolvedValue(shop(X));
    expect((await put({ share_bps: 6100, rate_bps: 400 })).status).toBe(400);
  });

  it("saves the rule and bids AUTO for a member who has not bid this round", async () => {
    mocks.shopFindUnique.mockResolvedValue(shop(X));
    const bidding = row({ status: "BIDDING", bids: [], clearing: null, roundDeadline: new Date(Date.now() + 3_600_000) });
    mocks.lrFindUnique.mockResolvedValueOnce(bidding)
      .mockResolvedValueOnce({ ...bidding, autoBids: [{ profileId: X, maxShareBps: 3000, minRateBps: 400, active: true }] })
      .mockResolvedValue(bidding);
    engine({ "/api/kendra/clear-bids": { ...LOCKED, status: "DEFICIT", covered_bps: 3000 } });
    mocks.lrCount.mockResolvedValue(1);
    const res = await put({ share_bps: 3000, rate_bps: 400 });
    expect(res.status).toBe(200);
    expect(mocks.autoUpsert.mock.calls[0][0].create).toMatchObject({ profileId: X, maxShareBps: 3000, minRateBps: 400 });
    expect(mocks.bidCreate.mock.calls[0][0].data).toMatchObject({ guarantorProfileId: X, source: "AUTO", shareBps: 3000, rateBps: 400 });
    expect(mocks.eventCreate.mock.calls[0][0].data.type).toBe("AUTO_BID");
  });

  it("DELETE turns the rule off", async () => {
    mocks.shopFindUnique.mockResolvedValue(shop(X));
    mocks.lrFindUnique.mockResolvedValue(row({ status: "BIDDING" }));
    expect((await AUTO_OFF(json("/auto-bid", "DELETE"), params)).status).toBe(200);
    expect(mocks.autoUpdateMany.mock.calls[0][0].data).toEqual({ active: false });
  });
});

describe("POST /api/loan-requests/:id {action: appeal}", () => {
  const appeal = (body: unknown) => ACT(json("", "POST", { action: "appeal", ...(body as object) }), params);

  it("needs a real note and an ended request", async () => {
    mocks.lrFindUnique.mockResolvedValue(row({ status: "NO_DEAL" }));
    expect((await appeal({ note: "again" })).status).toBe(400);
    mocks.lrFindUnique.mockResolvedValue(row({ status: "BIDDING" }));
    expect((await appeal({ note: "I lowered the amount" })).status).toBe(409);
  });

  it("only once per request, only by the borrower", async () => {
    mocks.lrFindUnique.mockResolvedValue(row({ status: "NO_DEAL", appeals: [{ id: NEW, status: "INVITING", createdAt: new Date() }] }));
    expect((await appeal({ note: "I lowered the amount" })).status).toBe(409);
    mocks.shopFindUnique.mockResolvedValue(shop(X));
    expect((await appeal({ note: "I lowered the amount" })).status).toBe(403);
  });

  it("creates a linked, re-priced request on the same invoice and logs it on both", async () => {
    mocks.lrFindUnique.mockResolvedValueOnce(row({ status: "NO_DEAL" })).mockResolvedValue(row({ id: NEW, status: "INVITING", appealOfId: REQ }));
    mocks.lrCreate.mockResolvedValue({ id: NEW });
    const res = await appeal({ note: "I lowered the amount", amount_bdt: 8000 });
    expect(res.status).toBe(201);
    expect(mocks.lrCreate.mock.calls[0][0].data).toMatchObject({ amountBdt: expect.anything(), invoiceId: INVOICE, appealOfId: REQ, appealNote: "I lowered the amount" });
    expect(Number(mocks.lrCreate.mock.calls[0][0].data.amountBdt)).toBe(8000);
    const types = mocks.eventCreate.mock.calls.map((c) => [c[0].data.loanRequestId, c[0].data.type]);
    expect(types).toContainEqual([REQ, "APPEALED"]);
    expect(types).toContainEqual([NEW, "APPEAL_OF"]);
    expect(mocks.gCreate).toHaveBeenCalledTimes(2);
  });
});

describe("GET settlement and exposure", () => {
  it("settlement is 404 for anyone outside the deal", async () => {
    mocks.shopFindUnique.mockResolvedValue(shop(OUT));
    expect((await SETTLEMENT(json("/settlement", "GET"), params)).status).toBe(404);
  });

  it("settlement shows live gates and the test-ledger mode to the borrower", async () => {
    const res = await SETTLEMENT(json("/settlement", "GET"), params);
    expect(res.status).toBe(200);
    const { settlement } = await res.json();
    expect(settlement.gates.filter((g: { ok: boolean }) => !g.ok)).toEqual([]);
    expect(settlement).toMatchObject({ mode: "SANDBOX_LEDGER", gatesFrom: "LIVE", canRelease: true, canRepay: false });
    expect(settlement.gates).toHaveLength(10);
  });

  it("exposure sums the caller's stakes through the engine", async () => {
    mocks.shopFindUnique.mockResolvedValue(shop(X));
    mocks.lrFindMany.mockResolvedValue([{ ...row(), borrower: { shopName: "Ma er Doya" } }]);
    const res = await EXPOSURE();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.items[0]).toMatchObject({ borrowerName: "Ma er Doya", stage: "AGREED", stakeBdt: 6000, feeBdt: 210 });
    expect(mocks.python.mock.calls.find((c) => c[0] === "/api/kendra/peer-exposure")![1].items).toHaveLength(1);
  });
});

describe("GET /api/loan-requests/ledger (History)", () => {
  const paidOut = (over: Record<string, unknown> = {}) => row({
    status: "DISBURSED", disbursedAt: new Date("2026-12-01T00:00:00Z"),
    disbursement: { id: "d1", amountBdt: 10000, supplierName: "Meghna Wholesale", receiptHash: "0xpay", createdAt: new Date("2026-12-01T00:00:00Z") },
    repayments: [{ id: "r1", amountBdt: 347.49, receiptHash: "0xrep", createdAt: new Date("2026-12-02T00:00:00Z"),
      plan: { payment: { amount_bdt: 347.49, principal_bdt: 333.33, fees_bdt: [7, 7.16] }, paid_bdt: 347.49, outstanding_bdt: 10077.31 } }],
    events: [], ...over,
  });

  it("needs a signed-in user", async () => {
    mocks.getAuthContext.mockResolvedValue(null);
    expect((await LEDGER()).status).toBe(401);
  });

  it("is empty without a shop", async () => {
    mocks.shopFindUnique.mockResolvedValue(null);
    expect(await (await LEDGER()).json()).toMatchObject({ entries: [], hasShop: false });
  });

  it("gives the borrower its payout, repayments and Postgres totals, newest first", async () => {
    mocks.lrFindMany.mockResolvedValueOnce([]).mockResolvedValueOnce([paidOut()]);
    mocks.disbAggregate.mockResolvedValue({ _sum: { amountBdt: 10000 }, _count: { _all: 1 } });
    mocks.repayAggregate.mockResolvedValue({ _sum: { amountBdt: 347.49 }, _count: { _all: 1 } });
    const body = await (await LEDGER()).json();
    expect(body.mode).toBe("SANDBOX_LEDGER");
    expect(body.entries.map((e: { kind: string }) => e.kind)).toEqual(["REPAYMENT", "PAYOUT"]);
    expect(body.entries[0]).toMatchObject({ role: "BORROWER", principalBdt: 333.33, myPartBdt: null, receiptHash: "0xrep" });
    expect(body.loans[0]).toMatchObject({ role: "BORROWER", paidBdt: 347.49, outstandingBdt: 10077.31, payments: 1 });
    expect(body.totals).toMatchObject({ borrowedBdt: 10000, payouts: 1, repaidBdt: 347.49, backed: 0 });
  });

  it("gives a backer its own fee and its share of a default, and skips loans it was not chosen for", async () => {
    mocks.shopFindUnique.mockResolvedValue(shop(Y));
    const defaulted = paidOut({ status: "DEFAULTED", events: [{ id: "e1", createdAt: new Date("2026-12-20T00:00:00Z"),
      payload: { outstanding_bdt: 9000, at_risk: [{ guarantor_id: X, at_risk_bdt: 5200 }, { guarantor_id: Y, at_risk_bdt: 3466.67 }] } }] });
    const notChosen = paidOut({ id: NEW, clearing: { ...LOCKED, bids: [LOCKED.bids[0]] } });
    mocks.lrFindMany.mockResolvedValueOnce([]).mockResolvedValueOnce([defaulted, notChosen]);
    const body = await (await LEDGER()).json();
    expect(body.loans).toHaveLength(1);
    expect(body.loans[0]).toMatchObject({ role: "GUARANTOR", myShareBps: 4000, myFeeBdt: 214.8 });
    const byKind = Object.fromEntries(body.entries.map((e: { kind: string }) => [e.kind, e]));
    expect(byKind.REPAYMENT.myPartBdt).toBe(7.16);
    expect(byKind.DEFAULT).toMatchObject({ myPartBdt: 3466.67, amountBdt: 9000 });
    expect(body.totals.backed).toBe(1);
  });
});

describe("loan default: guarantee call, fine, notifications", () => {
  const GRACE_END = new Date(Date.now() - 1000);
  const paidOut = (over: Record<string, unknown> = {}) => row({ status: "DISBURSED", disbursedAt: new Date(Date.now() - 40 * 86_400_000), graceEndsAt: GRACE_END, ...over });
  const SETTLED = {
    version: "rate-table/1.2", fine_bps: 200, outstanding_bdt: 10077.31, principal_outstanding_bdt: 9666.67,
    called_bdt: 9666.67, collected_bdt: 7800, shortfall_bdt: 1866.67,
    fine: { fine_bdt: 201.55, collected_bdt: 100, unpaid_bdt: 101.55 },
    guarantors: [
      { guarantor_id: X, accepted_share_bps: 6000, called_bdt: 5800, collected_bdt: 5800, shortfall_bdt: 0, fee_lost_bdt: 203, fine_share_bdt: 60 },
      { guarantor_id: Y, accepted_share_bps: 4000, called_bdt: 3866.67, collected_bdt: 2000, shortfall_bdt: 1866.67, fee_lost_bdt: 207.64, fine_share_bdt: 40 },
    ],
  };
  const inDefault = () => engine({
    "/api/kendra/peer-repayment-plan": plan({ standing: "DEFAULT", guarantors: [
      { guarantor_id: X, accepted_share_bps: 6000, fee_bdt: 210, fee_earned_bdt: 7, fee_pending_bdt: 203, at_risk_bdt: 5800 },
      { guarantor_id: Y, accepted_share_bps: 4000, fee_bdt: 214.8, fee_earned_bdt: 7.16, fee_pending_bdt: 207.64, at_risk_bdt: 3866.67 },
    ] }),
    "/api/kendra/peer-default": SETTLED,
  });
  const balances = () => mocks.queryRaw.mockImplementation(async (strings: TemplateStringsArray) =>
    strings.join("").includes("FROM wallets")
      ? [{ profile_id: ME, balance_bdt: 100 }, { profile_id: X, balance_bdt: 9000 }, { profile_id: Y, balance_bdt: 2000 }]
      : []);
  const simulate = () => SIM_DEFAULT(json("/default", "POST", {}), params);

  it("the demo button is off unless DEMO_AUTOPILOT, and only the borrower may use it", async () => {
    vi.stubEnv("DEMO_AUTOPILOT", "false");
    expect((await simulate()).status).toBe(400);
    vi.stubEnv("DEMO_AUTOPILOT", "true");
    mocks.lrFindUnique.mockResolvedValue(paidOut());
    mocks.getAuthContext.mockResolvedValue(null);
    expect((await simulate()).status).toBe(401);
    mocks.getAuthContext.mockResolvedValue(owner());
    mocks.shopFindUnique.mockResolvedValue(shop(OUT));
    expect((await simulate()).status).toBe(404);
    mocks.shopFindUnique.mockResolvedValue(shop(X));
    expect((await simulate()).status).toBe(403);
    mocks.shopFindUnique.mockResolvedValue(shop(ME));
    mocks.lrFindUnique.mockResolvedValue(row());
    expect((await simulate()).status).toBe(409);
    expect(mocks.walletEntryCreate).not.toHaveBeenCalled();
    vi.unstubAllEnvs();
  });

  it("calls each guarantee up to the wallet balance, fines the borrower, pays the fine on, notifies everyone", async () => {
    vi.stubEnv("DEMO_AUTOPILOT", "true");
    mocks.lrFindUnique.mockResolvedValue(paidOut());
    inDefault();
    balances();
    const res = await simulate();
    expect(res.status).toBe(201);
    expect(mocks.lrUpdateMany.mock.calls[0][0]).toMatchObject({ where: { status: "DISBURSED" }, data: { status: "DEFAULTED" } });
    const sent = mocks.python.mock.calls.find((c) => c[0] === "/api/kendra/peer-default")![1];
    expect(sent).toMatchObject({ guarantor_balances_bdt: { [X]: 9000, [Y]: 2000 }, borrower_balance_bdt: 100 });
    expect(walletPosts()).toEqual([[X, "GUARANTEE_CALL", 5800], [Y, "GUARANTEE_CALL", 2000], [ME, "FINE_OUT", 100], [X, "FINE_IN", 60], [Y, "FINE_IN", 40]]);
    const ev = mocks.eventCreate.mock.calls.find((c) => c[0].data.type === "DEFAULTED")![0].data;
    expect(ev.payload).toMatchObject({ settlement: SETTLED, demo: true, autopilot: true });
    const notes = mocks.noteCreateMany.mock.calls[0][0].data;
    expect(notes.map((n: { profileId: string; kind: string }) => [n.profileId, n.kind])).toEqual([[ME, "LOAN_DEFAULTED"], [X, "GUARANTEE_CALLED"], [Y, "GUARANTEE_CALLED"]]);
    expect(notes[2].bodyEn).toContain("৳1,866.67 short");
    vi.unstubAllEnvs();
  });

  it("past grace, any read runs the same default (not marked demo)", async () => {
    mocks.lrFindUnique.mockResolvedValue(paidOut());
    inDefault();
    balances();
    expect((await SETTLEMENT(json("/settlement", "GET"), params)).status).toBe(200);
    const ev = mocks.eventCreate.mock.calls.find((c) => c[0].data.type === "DEFAULTED")![0].data;
    expect(ev.payload.demo).toBeUndefined();
    expect(mocks.noteCreateMany).toHaveBeenCalledTimes(1);
  });

  it("does nothing while the engine says the loan is not in default", async () => {
    vi.stubEnv("DEMO_AUTOPILOT", "true");
    mocks.lrFindUnique.mockResolvedValue(paidOut());
    expect((await simulate()).status).toBe(409);
    expect(mocks.lrUpdateMany).not.toHaveBeenCalled();
    vi.unstubAllEnvs();
  });

  it("the Defaults page lists the caller's defaulted loans with its own part", async () => {
    mocks.shopFindUnique.mockResolvedValue(shop(Y));
    const defaulted = paidOut({ status: "DEFAULTED", disbursement: { supplierName: "Meghna Wholesale" },
      events: [{ id: "e1", createdAt: new Date(), payload: { settlement: SETTLED } }] });
    mocks.lrFindMany.mockResolvedValueOnce([]).mockResolvedValueOnce([defaulted]);
    const body = await (await DEFAULTS()).json();
    expect(body).toMatchObject({ fineBps: 200, hasShop: true });
    expect(body.items[0]).toMatchObject({ role: "GUARANTOR", borrowerName: "Ma er Doya", mine: { collected_bdt: 2000, shortfall_bdt: 1866.67, name: "Y Store" } });
    mocks.getAuthContext.mockResolvedValue(null);
    expect((await DEFAULTS()).status).toBe(401);
  });

  it("notifications are the caller's own; read_all is the only action", async () => {
    mocks.noteFindMany.mockResolvedValue([{ id: "n1", kind: "GUARANTEE_CALLED", titleEn: "t", titleBn: "ত", bodyEn: "b", bodyBn: "ব", loanRequestId: REQ, readAt: null, createdAt: new Date() }]);
    const body = await (await NOTES()).json();
    expect(body.items[0]).toMatchObject({ id: "n1", read: false });
    expect(mocks.noteFindMany.mock.calls[0][0].where).toEqual({ profileId: ME });
    const post = (b: unknown) => NOTES_READ(new Request("http://localhost/api/notifications", { method: "POST", body: JSON.stringify(b) }));
    expect((await post({ action: "delete" })).status).toBe(400);
    mocks.noteUpdateMany.mockResolvedValue({ count: 1 });
    expect(await (await post({ action: "read_all" })).json()).toEqual({ updated: 1 });
    expect(mocks.noteUpdateMany.mock.calls[0][0].where).toMatchObject({ profileId: ME, readAt: null });
    mocks.getAuthContext.mockResolvedValue(null);
    expect((await NOTES()).status).toBe(401);
  });
});
