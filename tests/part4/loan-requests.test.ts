import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  getAuthContext: vi.fn(),
  python: vi.fn(),
  statement: vi.fn(),
  shopFindUnique: vi.fn(),
  shopFindMany: vi.fn(),
  invoiceFindFirst: vi.fn(),
  docsFindMany: vi.fn(),
  lrCount: vi.fn(),
  lrCreate: vi.fn(),
  lrFindUnique: vi.fn(),
  lrFindUniqueOrThrow: vi.fn(),
  lrUpdateMany: vi.fn(),
  gCreate: vi.fn(),
  gUpdateMany: vi.fn(),
  gCount: vi.fn(),
  bidUpdateMany: vi.fn(),
  bidCreate: vi.fn(),
  bidUpdate: vi.fn(),
  eventCreate: vi.fn(),
  consentCreate: vi.fn(),
  consentCount: vi.fn(),
  viewUpsert: vi.fn(),
  gmFindFirst: vi.fn(),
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
vi.mock("@/lib/zerotrust", () => ({
  callPythonBackend: mocks.python,
  PythonBackendError: class extends Error {
    status = 500;
  },
}));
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
    requestDocument: { findMany: mocks.docsFindMany },
    loanRequest: {
      count: mocks.lrCount,
      create: mocks.lrCreate,
      findUnique: mocks.lrFindUnique,
      findUniqueOrThrow: mocks.lrFindUniqueOrThrow,
      updateMany: mocks.lrUpdateMany,
      findMany: vi.fn().mockResolvedValue([]),
    },
    guaranteeRequest: { create: mocks.gCreate, updateMany: mocks.gUpdateMany, count: mocks.gCount },
    guaranteeBid: { updateMany: mocks.bidUpdateMany, create: mocks.bidCreate, update: mocks.bidUpdate },
    bidEvent: { create: mocks.eventCreate },
    loanConsent: { create: mocks.consentCreate, count: mocks.consentCount },
    loanRequestView: { upsert: mocks.viewUpsert },
    groupMember: { findFirst: mocks.gmFindFirst },
    loanReschedule: { findFirst: vi.fn().mockResolvedValue(null), count: vi.fn().mockResolvedValue(0) },
    $queryRaw: vi.fn().mockResolvedValue([]),
    $transaction: (arg: unknown): unknown =>
      typeof arg === "function" ? (arg as (tx: unknown) => unknown)(client) : Promise.all(arg as Promise<unknown>[]),
  };
  return { prisma: client };
});

import { POST as CREATE } from "@/app/api/loan-requests/route";
import { POST as ACT } from "@/app/api/loan-requests/[id]/route";
import { POST as BID } from "@/app/api/loan-requests/[id]/bids/route";
import { termsHashOf, type Clearing } from "@/lib/loan-requests";
import { autopilotBid } from "@/lib/loan-autopilot";

const ME = "11111111-1111-4111-8111-111111111111";
const X = "22222222-2222-4222-8222-222222222222";
const Y = "33333333-3333-4333-8333-333333333333";
const OUT = "55555555-5555-4555-8555-555555555555";
const REQ = "44444444-4444-4444-8444-444444444444";
const INVOICE = "66666666-6666-4666-8666-666666666666";
const owner = (role = "OWNER") => ({ user: { id: "u" }, organization: { id: "org" }, role });
const shop = (id: string) => ({ id, status: "APPROVED", community: "KARWAN_BAZAR" });
const party = (id: string, name: string) => ({ id, shopName: name, shopAddress: "Karwan Bazar" });

const body = {
  invoice_id: INVOICE, supplier_id: "SUP-MEGHNA", amount_bdt: 10000, tenor_days: 30, note: "Eid rice stock",
  document_ids: [], guarantor_ids: [X, Y],
};
const create = (b: unknown) =>
  CREATE(new NextRequest("http://localhost/api/loan-requests", { method: "POST", body: JSON.stringify(b), headers: { "Content-Type": "application/json" } }));
const bid = (b: unknown, dry = false) =>
  BID(new Request(`http://localhost/api/loan-requests/${REQ}/bids${dry ? "?dry_run=1" : ""}`, { method: "POST", body: JSON.stringify(b) }), { params: Promise.resolve({ id: REQ }) });
const act = (b: unknown) =>
  ACT(new Request(`http://localhost/api/loan-requests/${REQ}`, { method: "POST", body: JSON.stringify(b) }), { params: Promise.resolve({ id: REQ }) });

function requestRow(over: Record<string, unknown> = {}) {
  return {
    id: REQ, borrowerProfileId: ME, amountBdt: 10000, tenorDays: 30, purpose: "Eid rice stock", invoiceId: INVOICE,
    supplierId: "SUP-MEGHNA", documentIds: [], status: "BIDDING", totalRateBps: 500, rateBand: "B/LOW",
    rateReasons: ["DSCR 1.70 → band B: 500 bps"], rateDscr: 1.7, rateEngineVersion: "rate-table/1.2", rateInputsHash: "0xabc",
    round: 1, roundDeadline: new Date(Date.now() + 3_600_000), clearedRateBps: null, clearing: null, termsHash: null,
    expiresAt: new Date(Date.now() + 7_200_000), createdAt: new Date(), updatedAt: new Date(),
    borrower: party(ME, "Ma er Doya"),
    guarantees: [
      { id: "g1", status: "ACCEPTED", guarantorProfileId: X, respondedAt: new Date(), guarantor: party(X, "X Store") },
      { id: "g2", status: "ACCEPTED", guarantorProfileId: Y, respondedAt: new Date(), guarantor: party(Y, "Y Store") },
    ],
    bids: [], events: [], consents: [], views: [], autoBids: [], appeals: [],
    appealOfId: null, appealNote: null, disbursedAt: null, graceEndsAt: null, closedAt: null,
    ...over,
  };
}
const clearing = (over: Partial<Clearing> = {}): Clearing => ({
  status: "DEFICIT", round: 1, covered_bps: 6000, weighted_rate_bps: 350, total_rate_bps: 500, borrower_interest_bdt: 210,
  amount_bdt: 10000, next_round_hint: { deficit_bps: 4000 }, version: "rate-table/1.2",
  bids: [{ bid_id: "preview", guarantor_id: X, share_bps: 6000, rate_bps: 350, accepted_share_bps: 6000, accepted: true, amount_bdt: 6000, fee_bdt: 210, weighted_contribution_bps: 210 }],
  ...over,
});

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getAuthContext.mockResolvedValue(owner());
  mocks.shopFindUnique.mockResolvedValue(shop(ME));
  mocks.shopFindMany.mockResolvedValue([{ id: X }, { id: Y }]);
  mocks.invoiceFindFirst.mockResolvedValue({ id: INVOICE });
  mocks.docsFindMany.mockResolvedValue([]);
  mocks.lrCount.mockResolvedValue(0);
  mocks.statement.mockResolvedValue({ shop_ref: "shop-ref-0001", c_sub_bdt: 500, transfers: [] });
  mocks.lrCreate.mockResolvedValue({ id: REQ });
  mocks.lrFindUnique.mockResolvedValue(requestRow());
  mocks.lrFindUniqueOrThrow.mockResolvedValue(requestRow({ status: "INVITING", round: 0 }));
  mocks.lrUpdateMany.mockResolvedValue({ count: 1 });
  mocks.bidUpdateMany.mockResolvedValue({ count: 0 });
  mocks.gmFindFirst.mockResolvedValue(null);
});

describe("POST /api/loan-requests", () => {
  it("needs a signed-in owner or admin", async () => {
    mocks.getAuthContext.mockResolvedValue(null);
    expect((await create(body)).status).toBe(401);
    mocks.getAuthContext.mockResolvedValue(owner("MEMBER"));
    expect((await create(body)).status).toBe(403);
    expect(mocks.lrCreate).not.toHaveBeenCalled();
  });

  it("needs 2–4 distinct neighbours and never the borrower itself", async () => {
    expect((await create({ ...body, guarantor_ids: [X] })).status).toBe(400);
    expect((await create({ ...body, guarantor_ids: [X, ME] })).status).toBe(400);
  });

  it("refuses a request the rate engine cannot price, with its reasons", async () => {
    mocks.python.mockResolvedValue({ eligible: false, total_rate_bps: null, reasons: ["DSCR 1.10 is below the 1.25 floor."], dscr: 1.1, cv: 0.2 });
    const res = await create(body);
    expect(res.status).toBe(422);
    expect((await res.json()).reasons).toEqual(["DSCR 1.10 is below the 1.25 floor."]);
    expect(mocks.lrCreate).not.toHaveBeenCalled();
  });

  it("stores the engine's rate, invites each neighbour against the request and logs it", async () => {
    mocks.python.mockResolvedValue({ eligible: true, total_rate_bps: 500, band: "B/LOW", reasons: ["r"], dscr: 1.7, cv: 0.2, inputs_hash: "0xabc", version: "rate-table/1.2", risk_status: "VERIFIED" });
    const res = await create(body);
    expect(res.status).toBe(201);
    expect(mocks.lrCreate.mock.calls[0][0].data.totalRateBps).toBe(500);
    expect(mocks.gCreate).toHaveBeenCalledTimes(2);
    expect(mocks.gCreate.mock.calls[0][0].data.loanRequestId).toBe(REQ);
    expect(mocks.eventCreate.mock.calls.map((c) => c[0].data.type)).toEqual(["RATE_SET", "INVITED", "INVITED"]);
  });

  it("ADR-0009: refuses an amount above the engine's loan ceiling, and a borrower blocked after a default", async () => {
    const ceiling = { version: "rate-table/1.2", cycle: 1, ceiling_bdt: 5000, next_if_on_time_bdt: 7500, max_ceiling_bdt: 500000, blocked: false, steps: [] };
    mocks.python.mockImplementation(async (path: string) => (path === "/api/kendra/loan-ceiling" ? ceiling : null));
    const res = await create(body);
    expect(res.status).toBe(422);
    expect(await res.json()).toMatchObject({ error: "ABOVE_LOAN_CEILING", ceiling: { ceiling_bdt: 5000 } });
    mocks.python.mockImplementation(async (path: string) => (path === "/api/kendra/loan-ceiling" ? { ...ceiling, ceiling_bdt: 50000, blocked: true } : null));
    expect((await create(body)).status).toBe(403);
    expect(mocks.lrCreate).not.toHaveBeenCalled();
    const sent = mocks.python.mock.calls.find((c) => c[0] === "/api/kendra/loan-ceiling")![1];
    expect(sent).toEqual({ outcomes: [] });
  });

  it("ADR-0009: a borrower in an active group picks guarantors from that group", async () => {
    mocks.gmFindFirst.mockResolvedValue({ group: { members: [{ profileId: ME }, { profileId: X }] } });
    const res = await create(body);
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("guarantor_not_in_group");
    expect(mocks.lrCreate).not.toHaveBeenCalled();
  });

  it("allows one open request per borrower", async () => {
    mocks.lrCount.mockResolvedValue(1);
    expect((await create(body)).status).toBe(409);
  });
});

describe("POST /api/loan-requests/:id/bids", () => {
  it("is not found for a shop outside the group and forbidden for the borrower", async () => {
    mocks.shopFindUnique.mockResolvedValue(shop(OUT));
    expect((await bid({ share_bps: 6000, rate_bps: 350 })).status).toBe(404);
    mocks.shopFindUnique.mockResolvedValue(shop(ME));
    expect((await bid({ share_bps: 6000, rate_bps: 350 })).status).toBe(403);
  });

  it("rejects a share over the pack cap and a rate over the ceiling", async () => {
    mocks.shopFindUnique.mockResolvedValue(shop(X));
    expect((await bid({ share_bps: 6100, rate_bps: 350 })).status).toBe(400);
    expect((await bid({ share_bps: 6000, rate_bps: 2100 })).status).toBe(400);
  });

  it("refuses a bid once the round is closed", async () => {
    mocks.shopFindUnique.mockResolvedValue(shop(X));
    mocks.lrFindUnique.mockResolvedValue(requestRow({ status: "LOCKED" }));
    expect((await bid({ share_bps: 6000, rate_bps: 350 })).status).toBe(409);
  });

  it("dry run returns the engine's preview and stores nothing", async () => {
    mocks.shopFindUnique.mockResolvedValue(shop(X));
    mocks.python.mockResolvedValue(clearing());
    const res = await bid({ share_bps: 6000, rate_bps: 350 }, true);
    expect(res.status).toBe(200);
    expect((await res.json()).preview.covered_bps).toBe(6000);
    expect(mocks.python.mock.calls[0][0]).toBe("/api/kendra/clear-bids");
    expect(mocks.bidCreate).not.toHaveBeenCalled();
  });

  it("a member's bid supersedes its earlier one and is logged", async () => {
    mocks.shopFindUnique.mockResolvedValue(shop(X));
    mocks.bidUpdateMany.mockResolvedValueOnce({ count: 1 }).mockResolvedValue({ count: 0 });
    mocks.python.mockResolvedValue(clearing());
    const res = await bid({ share_bps: 6000, rate_bps: 350 });
    expect(res.status).toBe(201);
    expect(mocks.bidCreate.mock.calls[0][0].data).toMatchObject({ guarantorProfileId: X, round: 1, shareBps: 6000, rateBps: 350 });
    expect(mocks.eventCreate.mock.calls[0][0].data.type).toBe("BID_EDITED");
  });
});

describe("POST /api/loan-requests/:id consent", () => {
  it("only signs the exact locked terms", async () => {
    const c = clearing({ status: "LOCKED", covered_bps: 10000, bids: [{ ...clearing().bids[0], guarantor_id: X }] });
    mocks.lrFindUnique.mockResolvedValue(requestRow({ status: "LOCKED", clearing: c, termsHash: "0xterms" }));
    expect((await act({ action: "consent", terms_hash: "0xother" })).status).toBe(409);
    mocks.consentCount.mockResolvedValue(1);
    expect((await act({ action: "consent", terms_hash: "0xterms" })).status).toBe(200);
    expect(mocks.consentCreate.mock.calls[0][0].data).toMatchObject({ profileId: ME, role: "BORROWER", termsHash: "0xterms" });
  });
});

describe("termsHashOf", () => {
  it("does not depend on the order the engine listed the bids", () => {
    const a = clearing({ status: "LOCKED", bids: [
      { ...clearing().bids[0], bid_id: "1", guarantor_id: X },
      { ...clearing().bids[0], bid_id: "2", guarantor_id: Y, rate_bps: 600 },
    ] });
    const b = { ...a, bids: [...a.bids].reverse() };
    const row = { id: REQ, amountBdt: 10000, tenorDays: 30, totalRateBps: 500 } as unknown as Parameters<typeof termsHashOf>[0];
    expect(termsHashOf(row, a)).toBe(termsHashOf(row, b));
    expect(termsHashOf(row, a)).toMatch(/^0x[0-9a-f]{64}$/);
  });
});

describe("demo autopilot", () => {
  const ap = () => act({ action: "autopilot" });

  it("is an unknown action unless DEMO_AUTOPILOT is on, and is the borrower's only", async () => {
    vi.stubEnv("DEMO_AUTOPILOT", "false");
    expect((await ap()).status).toBe(400);
    vi.stubEnv("DEMO_AUTOPILOT", "true");
    mocks.shopFindUnique.mockResolvedValue(shop(X));
    expect((await ap()).status).toBe(403);
    expect(mocks.bidCreate).not.toHaveBeenCalled();
    vi.unstubAllEnvs();
  });

  it("bids for the next member as an AUTO bid, logged as autopilot", async () => {
    vi.stubEnv("DEMO_AUTOPILOT", "true");
    mocks.python.mockResolvedValue(clearing());
    const res = await ap();
    expect(res.status).toBe(200);
    expect((await res.json()).step).toBe("BID");
    expect(mocks.bidCreate.mock.calls[0][0].data).toMatchObject({ guarantorProfileId: X, round: 1, shareBps: 5000, source: "AUTO" });
    expect(mocks.eventCreate.mock.calls[0][0].data).toMatchObject({ actorKind: "SYSTEM", type: "BID_PLACED", actorProfileId: X });
    expect(mocks.eventCreate.mock.calls[0][0].data.payload).toMatchObject({ autopilot: true });
    vi.unstubAllEnvs();
  });

  it("signs locked terms for the next unsigned party, marked autopilot", async () => {
    vi.stubEnv("DEMO_AUTOPILOT", "true");
    const c = clearing({ status: "LOCKED", covered_bps: 10000, bids: [{ ...clearing().bids[0], guarantor_id: X }] });
    mocks.lrFindUnique.mockResolvedValue(requestRow({ status: "LOCKED", clearing: c, termsHash: "0xterms" }));
    mocks.consentCount.mockResolvedValue(1);
    const res = await ap();
    expect(res.status).toBe(200);
    expect(mocks.consentCreate.mock.calls[0][0].data).toMatchObject({ profileId: ME, role: "BORROWER", termsHash: "0xterms" });
    expect(mocks.eventCreate.mock.calls[0][0].data.payload).toMatchObject({ autopilot: true });
    vi.unstubAllEnvs();
  });
});

describe("autopilotBid", () => {
  it("round 1 splits 100% within the pack limits and bids over the total rate", () => {
    for (const count of [2, 3, 4]) {
      const bids = [...Array(count)].map((_, index) => autopilotBid({ index, count, round: 1, totalRateBps: 450, ceilingBps: null, lastRateBps: null }));
      expect(bids.reduce((s, b) => s + b.shareBps, 0)).toBe(10000);
      for (const b of bids) {
        expect(b.shareBps).toBeLessThanOrEqual(6000);
        expect(b.shareBps).toBeGreaterThanOrEqual(500);
        expect(b.rateBps).toBeGreaterThan(450);
        expect(b.rateBps).toBeLessThanOrEqual(2000);
      }
    }
  });

  it("from round 2 reprices to the engine's ceiling, never above its last rate", () => {
    expect(autopilotBid({ index: 1, count: 3, round: 2, totalRateBps: 450, ceilingBps: 450, lastRateBps: 1225 }).rateBps).toBe(450);
    expect(autopilotBid({ index: 1, count: 3, round: 2, totalRateBps: 450, ceilingBps: 900, lastRateBps: 600 }).rateBps).toBe(600);
    expect(autopilotBid({ index: 0, count: 2, round: 2, totalRateBps: 450, ceilingBps: null, lastRateBps: 1000 }).rateBps).toBe(450);
  });
});
