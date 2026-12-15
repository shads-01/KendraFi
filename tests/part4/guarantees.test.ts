import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  getAuthContext: vi.fn(),
  shopFindUnique: vi.fn(),
  shopFindMany: vi.fn(),
  gFindMany: vi.fn(),
  gCreate: vi.fn(),
  gFindUnique: vi.fn(),
  gFindUniqueOrThrow: vi.fn(),
  gUpdateMany: vi.fn(),
}));
// The real permission matrix decides; only the session lookup is faked.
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
// Shop-approval locks are covered by tests/part4/shop-status.test.ts; these suites test the feature paths with
// every shop APPROVED, as their fixtures already are.
vi.mock("@/lib/shop-status", async (orig) => ({
  ...(await orig<typeof import("@/lib/shop-status")>()),
  lockShopsInTx: async () => null,
  assertShopsApprovedInTx: async () => undefined,
}));
vi.mock("@/lib/prisma", () => {
  const client: Record<string, unknown> = {
    shopProfile: { findUnique: mocks.shopFindUnique, findMany: mocks.shopFindMany },
    guaranteeRequest: {
      findMany: mocks.gFindMany,
      create: mocks.gCreate,
      findUnique: mocks.gFindUnique,
      findUniqueOrThrow: mocks.gFindUniqueOrThrow,
      updateMany: mocks.gUpdateMany,
    },
    $transaction: (arg: unknown): unknown =>
      typeof arg === "function" ? (arg as (tx: unknown) => unknown)(client) : Promise.all(arg as Promise<unknown>[]),
  };
  return { prisma: client };
});

import { GET, POST } from "@/app/api/guarantees/route";
import { PATCH } from "@/app/api/guarantees/[id]/route";

const ME = "11111111-1111-4111-8111-111111111111";
const G1 = "22222222-2222-4222-8222-222222222222";
const G2 = "33333333-3333-4333-8333-333333333333";
const REQ = "44444444-4444-4444-8444-444444444444";
const owner = (role = "OWNER") => ({ user: { id: "u" }, organization: { id: "org-me" }, role });
const party = (id: string, name: string) => ({ id, shopName: name, fullName: `${name} Owner`, shopAddress: "Karwan Bazar" });
const row = (over: Record<string, unknown> = {}) => ({
  id: REQ, amountBdt: { toString: () => "30000" }, tenorDays: 30, message: "Eid rice stock", status: "PENDING",
  responseNote: null, createdAt: new Date("2026-12-12T00:00:00Z"), respondedAt: null,
  borrower: party(ME, "Ma er Doya"), guarantor: party(G1, "Kamal Rice Agency"), ...over,
});

const post = (body: unknown) =>
  POST(new NextRequest("http://localhost/api/guarantees", { method: "POST", body: JSON.stringify(body), headers: { "Content-Type": "application/json" } }));
const patch = (body: unknown, id = REQ) =>
  PATCH(new Request(`http://localhost/api/guarantees/${id}`, { method: "PATCH", body: JSON.stringify(body) }), { params: Promise.resolve({ id }) });
const ask = { guarantor_ids: [G1, G2], amount_bdt: 30000, tenor_days: 30, message: "Eid rice stock" };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getAuthContext.mockResolvedValue(owner());
  mocks.shopFindUnique.mockResolvedValue({ id: ME, status: "APPROVED", community: "KARWAN_BAZAR" });
  mocks.shopFindMany.mockResolvedValue([{ id: G1 }, { id: G2 }]);
  mocks.gFindMany.mockResolvedValue([]);
  mocks.gCreate.mockImplementation(({ data }) => Promise.resolve(row({ guarantor: party(data.guarantorProfileId, "G") })));
});

describe("POST /api/guarantees", () => {
  it("needs a signed-in owner or admin", async () => {
    mocks.getAuthContext.mockResolvedValue(null);
    expect((await post(ask)).status).toBe(401);
    mocks.getAuthContext.mockResolvedValue(owner("MEMBER"));
    expect((await post(ask)).status).toBe(403);
    expect(mocks.gCreate).not.toHaveBeenCalled();
  });

  it("refuses bad input before touching the database", async () => {
    expect(await (await post({ ...ask, guarantor_ids: [] })).json()).toEqual({ error: "invalid_guarantors" });
    expect(await (await post({ ...ask, guarantor_ids: [G1, G2, ME, REQ, "55555555-5555-4555-8555-555555555555"] })).json()).toEqual({ error: "invalid_guarantors" });
    expect(await (await post({ ...ask, amount_bdt: 10 })).json()).toEqual({ error: "invalid_amount" });
    expect(await (await post({ ...ask, tenor_days: 3 })).json()).toEqual({ error: "invalid_tenor" });
    expect(await (await post({ ...ask, message: "hi" })).json()).toEqual({ error: "invalid_message" });
    expect(mocks.shopFindMany).not.toHaveBeenCalled();
  });

  it("only approved shops of the caller's own community, never itself", async () => {
    expect(await (await post({ ...ask, guarantor_ids: [ME] })).json()).toEqual({ error: "cannot_guarantee_self" });
    mocks.shopFindMany.mockResolvedValue([{ id: G1 }]); // G2 is elsewhere or not approved
    expect((await post(ask)).status).toBe(400);
    expect(mocks.shopFindMany.mock.calls[0][0].where).toEqual({ id: { in: [G1, G2] }, community: "KARWAN_BAZAR", status: "APPROVED" });
    mocks.shopFindUnique.mockResolvedValue({ id: ME, status: "PENDING_REVIEW", community: "KARWAN_BAZAR" });
    expect((await post(ask)).status).toBe(403);
    expect(mocks.gCreate).not.toHaveBeenCalled();
  });

  it("one open request per guarantor and at most four open at once", async () => {
    mocks.gFindMany.mockResolvedValue([{ guarantorProfileId: G1 }]);
    const dup = await post(ask);
    expect(dup.status).toBe(409);
    expect(await dup.json()).toEqual({ error: "already_pending", guarantor_ids: [G1] });
    mocks.gFindMany.mockResolvedValue([1, 2, 3].map((i) => ({ guarantorProfileId: `x-${i}` })));
    expect((await (await post(ask)).json()).error).toBe("too_many_pending");
    expect(mocks.gCreate).not.toHaveBeenCalled();
  });

  it("creates one pending request per guarantor, from the caller's own shop", async () => {
    const res = await post(ask);
    expect(res.status).toBe(201);
    expect((await res.json()).requests).toHaveLength(2);
    expect(mocks.gCreate.mock.calls.map((c) => c[0].data)).toEqual([
      { borrowerProfileId: ME, guarantorProfileId: G1, amountBdt: 30000, tenorDays: 30, message: "Eid rice stock" },
      { borrowerProfileId: ME, guarantorProfileId: G2, amountBdt: 30000, tenorDays: 30, message: "Eid rice stock" },
    ]);
  });
});

describe("GET /api/guarantees", () => {
  it("returns the shop's sent and received requests with only public shop details", async () => {
    mocks.gFindMany.mockResolvedValueOnce([row()]).mockResolvedValueOnce([]);
    const body = await (await GET()).json();
    expect(mocks.gFindMany.mock.calls[0][0].where).toEqual({ borrowerProfileId: ME });
    expect(mocks.gFindMany.mock.calls[1][0].where).toEqual({ guarantorProfileId: ME });
    expect(body.sent[0]).toMatchObject({ amountBdt: 30000, status: "PENDING", guarantor: { shopName: "Kamal Rice Agency", ownerName: "Kamal Rice Agency Owner" } });
    expect(JSON.stringify(body)).not.toMatch(/nid|mfs|email/i);
  });

  it("an account without a shop has no requests", async () => {
    mocks.shopFindUnique.mockResolvedValue(null);
    expect(await (await GET()).json()).toEqual({ sent: [], received: [], hasShop: false });
  });
});

describe("PATCH /api/guarantees/:id", () => {
  beforeEach(() => {
    mocks.gFindUnique.mockResolvedValue({ borrowerProfileId: G2, guarantorProfileId: ME, status: "PENDING" });
    mocks.gUpdateMany.mockResolvedValue({ count: 1 });
    mocks.gFindUniqueOrThrow.mockResolvedValue(row({ status: "ACCEPTED" }));
  });

  it("the asked shop accepts, atomically and only while pending", async () => {
    const res = await patch({ action: "accept", note: "Happy to back you" });
    expect(res.status).toBe(200);
    expect(mocks.gUpdateMany.mock.calls[0][0]).toMatchObject({
      where: { id: REQ, status: "PENDING" },
      data: { status: "ACCEPTED", responseNote: "Happy to back you" },
    });
  });

  it("a second answer finds nothing pending", async () => {
    mocks.gUpdateMany.mockResolvedValue({ count: 0 });
    expect((await patch({ action: "decline" })).status).toBe(409);
  });

  it("only the asked shop answers, only the asking shop cancels, strangers see nothing", async () => {
    expect((await patch({ action: "cancel" })).status).toBe(403); // ME is the guarantor here
    mocks.gFindUnique.mockResolvedValue({ borrowerProfileId: ME, guarantorProfileId: G1, status: "PENDING" });
    expect((await patch({ action: "accept" })).status).toBe(403); // a borrower cannot accept its own request
    expect((await patch({ action: "cancel" })).status).toBe(200);
    mocks.gFindUnique.mockResolvedValue({ borrowerProfileId: G1, guarantorProfileId: G2, status: "PENDING" });
    expect((await patch({ action: "accept" })).status).toBe(404);
    expect((await patch({ action: "accept" }, "../x")).status).toBe(404);
    expect(await (await patch({ action: "approve" })).json()).toEqual({ error: "invalid_action" });
  });

  it("members and viewers cannot answer", async () => {
    mocks.getAuthContext.mockResolvedValue(owner("VIEWER"));
    expect((await patch({ action: "accept" })).status).toBe(403);
    expect(mocks.gUpdateMany).not.toHaveBeenCalled();
  });
});
