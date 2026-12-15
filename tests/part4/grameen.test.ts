import { beforeEach, describe, expect, it, vi } from "vitest";
import { Prisma } from "@prisma/client";

// ADR-0009 Grameen features: groups, centre meetings, savings and the group fund, flexible-loan reschedules.
const mocks = vi.hoisted(() => ({
  getAuthContext: vi.fn(),
  python: vi.fn(),
  shopFindUnique: vi.fn(),
  shopFindMany: vi.fn(),
  gmFindFirst: vi.fn(),
  gmFindUnique: vi.fn(),
  gmCreate: vi.fn(),
  gmCreateMany: vi.fn(),
  gmCount: vi.fn(),
  gmUpdate: vi.fn(),
  centreFindUnique: vi.fn(),
  centreCreate: vi.fn(),
  groupCount: vi.fn(),
  groupCreate: vi.fn(),
  groupFindUnique: vi.fn(),
  groupUpdate: vi.fn(),
  fundCreate: vi.fn(),
  fundUpdate: vi.fn(),
  noteCreateMany: vi.fn(),
  noteCreate: vi.fn(),
  meetingCreate: vi.fn(),
  savingsUpsert: vi.fn(),
  savingsUpdate: vi.fn(),
  entryCreate: vi.fn(),
  walletUpdate: vi.fn(),
  walletEntryCreate: vi.fn(),
  lrCount: vi.fn(),
  lrFindUnique: vi.fn(),
  lrUpdateMany: vi.fn(),
  rsCreate: vi.fn(),
  rsFindFirst: vi.fn(),
  rsUpdateMany: vi.fn(),
  voteCreate: vi.fn(),
  voteFindMany: vi.fn(),
  eventCreate: vi.fn(),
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
    groupMember: {
      findFirst: mocks.gmFindFirst, findUnique: mocks.gmFindUnique, findMany: vi.fn().mockResolvedValue([]), create: mocks.gmCreate,
      createMany: mocks.gmCreateMany, count: mocks.gmCount, update: mocks.gmUpdate, upsert: vi.fn(),
    },
    kendraCentre: { findUnique: mocks.centreFindUnique, create: mocks.centreCreate },
    kendraGroup: { count: mocks.groupCount, create: mocks.groupCreate, findUnique: mocks.groupFindUnique, update: mocks.groupUpdate },
    groupFund: { create: mocks.fundCreate, update: mocks.fundUpdate },
    groupFundAdvance: { create: vi.fn(), findMany: vi.fn().mockResolvedValue([]) },
    notification: { createMany: mocks.noteCreateMany, create: mocks.noteCreate },
    centreMeeting: { create: mocks.meetingCreate },
    meetingAttendance: { groupBy: vi.fn().mockResolvedValue([]) },
    savingsAccount: { upsert: mocks.savingsUpsert, update: mocks.savingsUpdate, findUnique: vi.fn().mockResolvedValue(null) },
    savingsEntry: { create: mocks.entryCreate, findMany: vi.fn().mockResolvedValue([]) },
    wallet: { update: mocks.walletUpdate },
    walletEntry: { create: mocks.walletEntryCreate },
    loanRequest: { count: mocks.lrCount, findUnique: mocks.lrFindUnique, updateMany: mocks.lrUpdateMany, findMany: vi.fn().mockResolvedValue([]) },
    loanReschedule: { create: mocks.rsCreate, findFirst: mocks.rsFindFirst, updateMany: mocks.rsUpdateMany, count: vi.fn().mockResolvedValue(0) },
    rescheduleVote: { create: mocks.voteCreate, findMany: mocks.voteFindMany },
    loanDisbursement: { findUnique: vi.fn().mockResolvedValue(null) },
    loanRepayment: { findMany: vi.fn().mockResolvedValue([]), aggregate: vi.fn().mockResolvedValue({ _sum: { amountBdt: null } }) },
    bidEvent: { create: mocks.eventCreate },
    $queryRaw: vi.fn().mockResolvedValue([]),
    $executeRaw: vi.fn().mockResolvedValue(1),
    $transaction: (arg: unknown): unknown =>
      typeof arg === "function" ? (arg as (tx: unknown) => unknown)(client) : Promise.all(arg as Promise<unknown>[]),
  };
  return { prisma: client };
});

import { POST as CREATE_GROUP } from "@/app/api/groups/route";
import { POST as GROUP_ACT } from "@/app/api/groups/[id]/route";
import { POST as MEETING } from "@/app/api/centre/meetings/route";
import { POST as SAVINGS } from "@/app/api/savings/route";
import { POST as RESCHEDULE } from "@/app/api/loan-requests/[id]/reschedule/route";
import { rescheduleHolds } from "@/lib/loan-requests";

const ME = "11111111-1111-4111-8111-111111111111";
const X = "22222222-2222-4222-8222-222222222222";
const Y = "33333333-3333-4333-8333-333333333333";
const OUT = "55555555-5555-4555-8555-555555555555";
const GROUP = "88888888-8888-4888-8888-888888888888";
const CENTRE = "99999999-9999-4999-8999-999999999999";
const REQ = "44444444-4444-4444-8444-444444444444";
const owner = (role = "OWNER") => ({ user: { id: "u" }, organization: { id: "org" }, role });
const shop = (id: string) => ({ id, status: "APPROVED", community: "KARWAN_BAZAR", shopName: `Shop ${id.slice(0, 2)}` });
const post = (fn: (req: Request, p: never) => Promise<Response>, url: string, body: unknown, id?: string) =>
  fn(new Request(`http://localhost${url}`, { method: "POST", body: JSON.stringify(body) }), (id ? { params: Promise.resolve({ id }) } : undefined) as never);
const today = () => new Date().toISOString().slice(0, 10);

const party = (id: string, name: string) => ({ id, shopName: name, shopAddress: "Karwan Bazar" });
const DAY = 86_400_000;
function loan(over: Record<string, unknown> = {}) {
  return {
    id: REQ, borrowerProfileId: ME, amountBdt: 10000, tenorDays: 30, status: "DISBURSED", round: 1, rescheduledCount: 0, originalTenorDays: null,
    disbursedAt: new Date(Date.now() - 20 * DAY), graceEndsAt: new Date(Date.now() + 13 * DAY), termsHash: "0xt", supplierId: "SUP", invoiceId: "inv",
    clearing: { bids: [
      { guarantor_id: X, accepted: true, accepted_share_bps: 6000, fee_bdt: 210 },
      { guarantor_id: Y, accepted: true, accepted_share_bps: 4000, fee_bdt: 214.8 },
    ] },
    borrower: party(ME, "Ma er Doya"),
    guarantees: [
      { id: "g1", status: "ACCEPTED", guarantorProfileId: X, guarantor: party(X, "X Store") },
      { id: "g2", status: "ACCEPTED", guarantorProfileId: Y, guarantor: party(Y, "Y Store") },
    ],
    bids: [], events: [], consents: [], views: [], autoBids: [], appeals: [],
    ...over,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getAuthContext.mockResolvedValue(owner());
  mocks.shopFindUnique.mockImplementation(async (q: { where: { id?: string } }) => (q.where.id ? { shopName: "Shop" } : shop(ME)));
  mocks.shopFindMany.mockImplementation(async (q: { where: { id: { in: string[] } } }) => q.where.id.in.map((id) => ({ id })));
  mocks.gmFindFirst.mockResolvedValue(null);
  mocks.centreFindUnique.mockResolvedValue(null);
  mocks.centreCreate.mockResolvedValue({ id: CENTRE });
  mocks.groupCount.mockResolvedValue(0);
  mocks.groupCreate.mockResolvedValue({ id: GROUP });
  mocks.walletUpdate.mockResolvedValue({ balanceBdt: new Prisma.Decimal("950.00") });
  mocks.walletEntryCreate.mockResolvedValue({ id: "w1" });
  mocks.savingsUpsert.mockResolvedValue({ balanceBdt: new Prisma.Decimal("40.00") });
  mocks.fundUpdate.mockResolvedValue({ balanceBdt: new Prisma.Decimal("10.00") });
  mocks.lrCount.mockResolvedValue(0);
  mocks.lrFindUnique.mockResolvedValue(loan());
  mocks.lrUpdateMany.mockResolvedValue({ count: 1 });
  mocks.rsFindFirst.mockResolvedValue(null);
  mocks.rsCreate.mockResolvedValue({ id: "rs1" });
  mocks.rsUpdateMany.mockResolvedValue({ count: 1 });
  mocks.python.mockImplementation(async (path: string, body: { amount_bdt?: number }) => {
    if (path === "/api/kendra/savings-split") return { amount_bdt: body.amount_bdt, group_fund_bdt: 10, personal_bdt: 40, group_fund_share_bps: 2000 };
    if (path === "/api/kendra/peer-repayment-plan") return { guarantors: [], standing: "CURRENT", schedule: { rows: [] } };
    throw new Error(`unexpected ${path}`);
  });
});

describe("POST /api/groups (start a group)", () => {
  const create = (b: unknown) => post(CREATE_GROUP as never, "/api/groups", b);

  it("needs a signed-in owner or admin", async () => {
    mocks.getAuthContext.mockResolvedValue(null);
    expect((await create({ name: "Rice Lane", member_ids: [X] })).status).toBe(401);
    mocks.getAuthContext.mockResolvedValue(owner("MEMBER"));
    expect((await create({ name: "Rice Lane", member_ids: [X] })).status).toBe(403);
  });

  it("validates the name and 1–4 distinct members, never the chair", async () => {
    expect((await create({ name: "ab", member_ids: [X] })).status).toBe(400);
    expect((await create({ name: "Rice Lane", member_ids: [] })).status).toBe(400);
    expect((await create({ name: "Rice Lane", member_ids: [X, Y, OUT, REQ, GROUP] })).status).toBe(400);
    expect((await create({ name: "Rice Lane", member_ids: [ME] })).status).toBe(400);
    expect(mocks.groupCreate).not.toHaveBeenCalled();
  });

  it("refuses a shop already in a group, and members who are not free in the community", async () => {
    mocks.gmFindFirst.mockResolvedValue({ groupId: GROUP, group: { status: "ACTIVE" } });
    expect((await create({ name: "Rice Lane", member_ids: [X] })).status).toBe(409);
    mocks.gmFindFirst.mockResolvedValue(null);
    mocks.shopFindMany.mockResolvedValue([]);
    expect((await create({ name: "Rice Lane", member_ids: [X] })).status).toBe(400);
    expect(mocks.groupCreate).not.toHaveBeenCalled();
  });

  it("makes the centre, the group with its chair and fund, invites and notifies", async () => {
    const res = await create({ name: "  Rice   Lane ", member_ids: [X, Y] });
    expect(res.status).toBe(201);
    expect(mocks.centreCreate.mock.calls[0][0].data).toMatchObject({ community: "KARWAN_BAZAR", name: "Karwan Bazar Kendra", chiefProfileId: ME });
    expect(mocks.groupCreate.mock.calls[0][0].data).toMatchObject({ centreId: CENTRE, name: "Rice Lane", chairProfileId: ME });
    expect(mocks.gmCreate.mock.calls[0][0].data).toMatchObject({ profileId: ME, role: "CHAIR", status: "ACTIVE" });
    expect(mocks.gmCreateMany.mock.calls[0][0].data).toEqual([{ groupId: GROUP, profileId: X }, { groupId: GROUP, profileId: Y }]);
    expect(mocks.fundCreate).toHaveBeenCalledWith({ data: { groupId: GROUP } });
    expect(mocks.noteCreateMany.mock.calls[0][0].data.map((n: { profileId: string; kind: string }) => [n.profileId, n.kind])).toEqual([[X, "GROUP_INVITE"], [Y, "GROUP_INVITE"]]);
  });

  it("refuses when the centre already has the most groups", async () => {
    mocks.groupCount.mockResolvedValue(8);
    expect((await create({ name: "Rice Lane", member_ids: [X] })).status).toBe(409);
  });
});

describe("POST /api/groups/:id (answer, invite)", () => {
  const act = (b: unknown) => post(GROUP_ACT as never, `/api/groups/${GROUP}`, b, GROUP);
  const invited = (over: Record<string, unknown> = {}) => ({
    id: "m1", groupId: GROUP, profileId: ME, status: "INVITED", invitedAt: new Date(),
    group: { id: GROUP, name: "Rice Lane", status: "FORMING", chairProfileId: X }, ...over,
  });

  it("rejects unknown actions", async () => {
    expect((await act({ action: "delete" })).status).toBe(400);
  });

  it("accepting brings the group to its minimum and makes it ACTIVE; the chair is told", async () => {
    mocks.gmFindUnique.mockResolvedValue(invited());
    mocks.gmCount.mockResolvedValueOnce(2).mockResolvedValueOnce(3);
    const res = await act({ action: "accept" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, groupStatus: "ACTIVE" });
    expect(mocks.gmUpdate.mock.calls[0][0].data).toMatchObject({ status: "ACTIVE" });
    expect(mocks.groupUpdate.mock.calls[0][0].data).toMatchObject({ status: "ACTIVE" });
    expect(mocks.noteCreateMany.mock.calls[0][0].data[0]).toMatchObject({ profileId: X, kind: "GROUP_JOINED" });
  });

  it("an expired or answered invitation cannot be used; a full group cannot take more", async () => {
    mocks.gmFindUnique.mockResolvedValue(invited({ invitedAt: new Date(Date.now() - 73 * 3_600_000) }));
    expect((await act({ action: "accept" })).status).toBe(409);
    mocks.gmFindUnique.mockResolvedValue(invited({ status: "ACTIVE" }));
    expect((await act({ action: "decline" })).status).toBe(409);
    mocks.gmFindUnique.mockResolvedValue(invited());
    mocks.gmCount.mockResolvedValue(5);
    expect((await act({ action: "accept" })).status).toBe(409);
    expect(mocks.gmUpdate).not.toHaveBeenCalled();
  });

  it("only the chair invites more", async () => {
    mocks.groupFindUnique.mockResolvedValue({ id: GROUP, name: "Rice Lane", chairProfileId: X, members: [] });
    expect((await act({ action: "invite", member_ids: [Y] })).status).toBe(403);
  });
});

describe("POST /api/centre/meetings", () => {
  const meet = (b: unknown) => post(MEETING as never, "/api/centre/meetings", b);
  const centre = (chief = ME) => ({
    id: CENTRE, chiefProfileId: chief,
    groups: [{ chairProfileId: chief, members: [{ profileId: ME }, { profileId: X }, { profileId: Y }] }],
  });

  it("validates the day and the attendance list", async () => {
    expect((await meet({ held_on: "2099-01-01", present_ids: [] })).status).toBe(400);
    expect((await meet({ held_on: "13-12-2026", present_ids: [] })).status).toBe(400);
    expect((await meet({ held_on: today(), present_ids: ["x"] })).status).toBe(400);
  });

  it("only the centre chief or a group chair records it", async () => {
    mocks.centreFindUnique.mockResolvedValue(centre(OUT));
    expect((await meet({ held_on: today(), present_ids: [] })).status).toBe(403);
  });

  it("records every active member as present or absent", async () => {
    mocks.centreFindUnique.mockResolvedValue(centre());
    mocks.meetingCreate.mockResolvedValue({ id: "mt1" });
    expect((await meet({ held_on: today(), present_ids: [ME, X] })).status).toBe(201);
    expect(mocks.meetingCreate.mock.calls[0][0].data.attendance.create).toEqual([
      { profileId: ME, present: true }, { profileId: X, present: true }, { profileId: Y, present: false },
    ]);
    expect((await meet({ held_on: today(), present_ids: [OUT] })).status).toBe(400);
    mocks.meetingCreate.mockRejectedValue(new Prisma.PrismaClientKnownRequestError("dup", { code: "P2002", clientVersion: "test" }));
    expect((await meet({ held_on: today(), present_ids: [] })).status).toBe(409);
  });
});

describe("POST /api/savings", () => {
  const save = (b: unknown) => post(SAVINGS as never, "/api/savings", b);

  it("validates the action and the amount limits", async () => {
    expect((await save({ action: "steal", amount_bdt: 50 })).status).toBe(400);
    expect((await save({ action: "deposit", amount_bdt: 49.99 })).status).toBe(400);
    expect((await save({ action: "deposit", amount_bdt: 10000.01 })).status).toBe(400);
  });

  it("deposits only in an active group", async () => {
    expect((await save({ action: "deposit", amount_bdt: 50 })).status).toBe(409);
    mocks.gmFindFirst.mockResolvedValue({ groupId: GROUP, group: { status: "FORMING", name: "Rice Lane" } });
    expect((await save({ action: "deposit", amount_bdt: 50 })).status).toBe(409);
    expect(mocks.walletEntryCreate).not.toHaveBeenCalled();
  });

  it("takes the deposit from the wallet and splits it as the engine says", async () => {
    mocks.gmFindFirst.mockResolvedValue({ groupId: GROUP, group: { status: "ACTIVE", name: "Rice Lane" } });
    const res = await save({ action: "deposit", amount_bdt: 50 });
    expect(res.status).toBe(201);
    expect(mocks.walletEntryCreate.mock.calls[0][0].data).toMatchObject({ profileId: ME, kind: "SAVINGS_OUT" });
    expect(Number(mocks.walletEntryCreate.mock.calls[0][0].data.amountBdt)).toBe(50);
    const entries = mocks.entryCreate.mock.calls.map((c) => [c[0].data.account, c[0].data.kind, Number(c[0].data.amountBdt)]);
    expect(entries).toEqual([["PERSONAL", "DEPOSIT", 40], ["GROUP_FUND", "FUND_IN", 10]]);
  });

  it("savings are locked while the shop repays a loan", async () => {
    mocks.lrCount.mockResolvedValue(1);
    expect((await save({ action: "withdraw", amount_bdt: 10 })).status).toBe(409);
    expect(mocks.savingsUpdate).not.toHaveBeenCalled();
  });

  it("cannot withdraw more than is saved", async () => {
    mocks.savingsUpdate.mockRejectedValue(new Prisma.PrismaClientKnownRequestError("no row", { code: "P2025", clientVersion: "test" }));
    const res = await save({ action: "withdraw", amount_bdt: 10 });
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe("insufficient_savings");
    expect(mocks.walletEntryCreate).not.toHaveBeenCalled();
  });
});

describe("POST /api/loan-requests/:id/reschedule (flexible loan)", () => {
  const rs = (b: unknown) => post(RESCHEDULE as never, `/api/loan-requests/${REQ}/reschedule`, b, REQ);
  const pending = (votes: { profileId: string; approve: boolean }[] = []) => ({
    id: "rs1", loanRequestId: REQ, requestedByProfileId: ME, extraDays: 14, reason: "flood", status: "PENDING",
    voteDeadline: new Date(Date.now() + 3_600_000), votes,
  });

  it("validates the days and the reason", async () => {
    expect((await rs({ action: "request", extra_days: 3, reason: "flood closed the market" })).status).toBe(400);
    expect((await rs({ action: "request", extra_days: 14, reason: "no" })).status).toBe(400);
    expect((await rs({ action: "vote" })).status).toBe(400);
  });

  it("only the borrower asks, before grace ends, once per loan", async () => {
    mocks.shopFindUnique.mockImplementation(async (q: { where: { id?: string } }) => (q.where.id ? { shopName: "Shop" } : shop(X)));
    expect((await rs({ action: "request", extra_days: 14, reason: "flood closed the market" })).status).toBe(403);
    mocks.shopFindUnique.mockImplementation(async (q: { where: { id?: string } }) => (q.where.id ? { shopName: "Shop" } : shop(ME)));
    mocks.lrFindUnique.mockResolvedValue(loan({ graceEndsAt: new Date(Date.now() - 1000) }));
    expect((await rs({ action: "request", extra_days: 14, reason: "flood closed the market" })).status).toBe(409);
    mocks.lrFindUnique.mockResolvedValue(loan({ rescheduledCount: 1 }));
    expect((await rs({ action: "request", extra_days: 14, reason: "flood closed the market" })).status).toBe(409);
    expect(mocks.rsCreate).not.toHaveBeenCalled();
  });

  it("opens a vote, logs it and asks every guarantor", async () => {
    const res = await rs({ action: "request", extra_days: 14, reason: "flood closed the market" });
    expect(res.status).toBe(201);
    expect(mocks.rsCreate.mock.calls[0][0].data).toMatchObject({ loanRequestId: REQ, extraDays: 14, reason: "flood closed the market" });
    expect(mocks.eventCreate.mock.calls[0][0].data).toMatchObject({ type: "RESCHEDULE_REQUESTED", actorProfileId: ME });
    expect(mocks.noteCreateMany.mock.calls[0][0].data.map((n: { profileId: string; kind: string }) => [n.profileId, n.kind])).toEqual([[X, "RESCHEDULE_VOTE"], [Y, "RESCHEDULE_VOTE"]]);
  });

  it("only an accepted guarantor votes; one no rejects and the schedule stays", async () => {
    expect((await rs({ action: "vote", approve: true })).status).toBe(403);
    mocks.shopFindUnique.mockImplementation(async (q: { where: { id?: string } }) => (q.where.id ? { shopName: "Shop" } : shop(X)));
    mocks.rsFindFirst.mockResolvedValue(pending());
    mocks.voteFindMany.mockResolvedValue([{ profileId: X, approve: false }]);
    expect((await rs({ action: "vote", approve: false, note: "too long" })).status).toBe(201);
    expect(mocks.rsUpdateMany.mock.calls[0][0].data).toMatchObject({ status: "REJECTED" });
    expect(mocks.lrUpdateMany).not.toHaveBeenCalled();
  });

  it("when every guarantor agrees, the tenor grows and grace moves with it", async () => {
    mocks.shopFindUnique.mockImplementation(async (q: { where: { id?: string } }) => (q.where.id ? { shopName: "Shop" } : shop(Y)));
    mocks.rsFindFirst.mockResolvedValue(pending([{ profileId: X, approve: true }]));
    mocks.voteFindMany.mockResolvedValue([{ profileId: X, approve: true }, { profileId: Y, approve: true }]);
    const l = loan();
    mocks.lrFindUnique.mockResolvedValue(l);
    expect((await rs({ action: "vote", approve: true })).status).toBe(201);
    expect(mocks.rsUpdateMany.mock.calls[0][0].data).toMatchObject({ status: "APPROVED" });
    const upd = mocks.lrUpdateMany.mock.calls[0][0];
    expect(upd.where).toMatchObject({ id: REQ, status: "DISBURSED", rescheduledCount: 0 });
    expect(upd.data).toMatchObject({ tenorDays: 44, originalTenorDays: 30, rescheduledCount: { increment: 1 } });
    expect(upd.data.graceEndsAt.getTime()).toBe(l.disbursedAt.getTime() + 47 * DAY);
    expect(mocks.eventCreate.mock.calls.map((c) => c[0].data.type)).toContain("RESCHEDULED");
  });

  it("a guarantor cannot vote twice", async () => {
    mocks.shopFindUnique.mockImplementation(async (q: { where: { id?: string } }) => (q.where.id ? { shopName: "Shop" } : shop(X)));
    mocks.rsFindFirst.mockResolvedValue(pending([{ profileId: X, approve: true }]));
    expect((await rs({ action: "vote", approve: true })).status).toBe(409);
  });
});

describe("an open reschedule vote holds the default", () => {
  it("holds while the vote is open; an expired vote is closed and the default goes ahead", async () => {
    mocks.rsFindFirst.mockResolvedValue({ id: "rs1", requestedByProfileId: ME, extraDays: 14, voteDeadline: new Date(Date.now() + 1000) });
    expect(await rescheduleHolds(REQ, 1)).toBe(true);
    expect(mocks.rsUpdateMany).not.toHaveBeenCalled();
    mocks.rsFindFirst.mockResolvedValue({ id: "rs1", requestedByProfileId: ME, extraDays: 14, voteDeadline: new Date(Date.now() - 1000) });
    expect(await rescheduleHolds(REQ, 1)).toBe(false);
    expect(mocks.rsUpdateMany.mock.calls[0][0].data).toMatchObject({ status: "EXPIRED" });
    expect(mocks.noteCreate.mock.calls[0][0].data).toMatchObject({ profileId: ME, kind: "RESCHEDULE_EXPIRED" });
  });
});
