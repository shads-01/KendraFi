import { beforeEach, describe, expect, it, vi } from "vitest";
import { Prisma } from "@prisma/client";
import { NextRequest } from "next/server";

// Shop wallet routes (test ledger): view, top-up, cash-out, transfer, recipient lookup.
const mocks = vi.hoisted(() => ({
  getAuthContext: vi.fn(),
  shopFindUnique: vi.fn(),
  shopFindFirst: vi.fn(),
  executeRaw: vi.fn(),
  walletUpdate: vi.fn(),
  walletFindUniqueOrThrow: vi.fn(),
  entryCreate: vi.fn(),
  entryFindUnique: vi.fn(),
  entryFindUniqueOrThrow: vi.fn(),
  entryFindMany: vi.fn(),
  entryGroupBy: vi.fn(),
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
vi.mock("@/lib/prisma", () => {
  const client = {
    shopProfile: { findUnique: mocks.shopFindUnique, findFirst: mocks.shopFindFirst },
    wallet: { update: mocks.walletUpdate, findUniqueOrThrow: mocks.walletFindUniqueOrThrow },
    walletEntry: {
      create: mocks.entryCreate, findUnique: mocks.entryFindUnique, findUniqueOrThrow: mocks.entryFindUniqueOrThrow,
      findMany: mocks.entryFindMany, groupBy: mocks.entryGroupBy,
    },
    $executeRaw: mocks.executeRaw,
    $transaction: (fn: (tx: unknown) => unknown) => fn(client),
  };
  return { prisma: client };
});

import { GET as WALLET } from "@/app/api/wallet/route";
import { POST as TOPUP } from "@/app/api/wallet/topup/route";
import { POST as CASHOUT } from "@/app/api/wallet/cashout/route";
import { POST as TRANSFER } from "@/app/api/wallet/transfer/route";
import { GET as RECIPIENT } from "@/app/api/wallet/recipient/route";
import { cardNumberFor, parseMoney } from "@/lib/wallet";

const ME = "11111111-1111-4111-8111-111111111111";
const YOU = "22222222-2222-4222-8222-222222222222";
const owner = (role = "OWNER") => ({ user: { id: "u", email: "me@x.test" }, organization: { id: "org" }, role });
const req = (url: string, body?: unknown) =>
  new NextRequest(`http://localhost${url}`, body === undefined ? undefined : { method: "POST", body: JSON.stringify(body) });
const KEY = "0b7c1c2e-1111-4111-8111-aaaaaaaaaaaa";
const topup = (over: Record<string, unknown> = {}) =>
  TOPUP(req("/api/wallet/topup", { channel: "BKASH", msisdn: "01711000111", amountBdt: 500, idempotencyKey: KEY, ...over }));
const entryRow = (over: Record<string, unknown> = {}) => ({
  id: "e1", kind: "TOPUP", direction: "IN", amountBdt: new Prisma.Decimal("500"), balanceAfterBdt: new Prisma.Decimal("500"),
  channel: "BKASH", msisdn: "01711000111", loanRequestId: null, reference: "SBX-1", note: null, createdAt: new Date(0), counterparty: null, ...over,
});

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getAuthContext.mockResolvedValue(owner());
  mocks.shopFindUnique.mockResolvedValue({ id: ME, status: "APPROVED", community: "KARWAN_BAZAR" });
  mocks.executeRaw.mockResolvedValue(1);
  mocks.walletUpdate.mockResolvedValue({ balanceBdt: new Prisma.Decimal("500") });
  mocks.entryCreate.mockResolvedValue({ id: "e1" });
  mocks.entryFindUnique.mockResolvedValue(null);
  mocks.entryFindUniqueOrThrow.mockResolvedValue(entryRow());
  mocks.walletFindUniqueOrThrow.mockResolvedValue({ cardNumber: "9123456789012345", balanceBdt: new Prisma.Decimal("500"), createdAt: new Date(0) });
  mocks.entryFindMany.mockResolvedValue([entryRow()]);
  mocks.entryGroupBy.mockResolvedValue([{ direction: "IN", _sum: { amountBdt: new Prisma.Decimal("500") }, _count: { _all: 1 } }]);
});

describe("wallet helpers", () => {
  it("wallet numbers are 16 digits, stable, start with 9", () => {
    expect(cardNumberFor(ME)).toMatch(/^9\d{15}$/);
    expect(cardNumberFor(ME)).toBe(cardNumberFor(ME));
    expect(cardNumberFor(ME)).not.toBe(cardNumberFor(YOU));
  });
  it("amounts are whole paisa inside the limits", () => {
    expect(parseMoney(500)).toBe(500);
    expect(parseMoney("12.50")).toBe(12.5);
    expect(parseMoney(9.99)).toBeNull();
    expect(parseMoney(50000.01)).toBeNull();
    expect(parseMoney(10.001)).toBeNull();
    expect(parseMoney("1e3")).toBeNull();
    expect(parseMoney(NaN)).toBeNull();
  });
});

describe("GET /api/wallet", () => {
  it("needs a session", async () => {
    mocks.getAuthContext.mockResolvedValue(null);
    expect((await WALLET(req("/api/wallet"))).status).toBe(401);
  });
  it("returns the balance, totals and history, with the phone number masked", async () => {
    const body = await (await WALLET(req("/api/wallet"))).json();
    expect(body.wallet).toMatchObject({ cardNumber: "9123456789012345", balanceBdt: 500, mode: "SANDBOX_LEDGER" });
    expect(body.totals).toEqual({ inBdt: 500, outBdt: 0, count: 1 });
    expect(body.entries[0]).toMatchObject({ kind: "TOPUP", amountBdt: 500, msisdn: "01•••••••111" });
  });
  it("rejects a malformed cursor", async () => {
    expect((await WALLET(req("/api/wallet?cursor=abc"))).status).toBe(400);
  });
  it("a viewer can read", async () => {
    mocks.getAuthContext.mockResolvedValue(owner("VIEWER"));
    expect((await WALLET(req("/api/wallet"))).status).toBe(200);
  });
});

describe("POST /api/wallet/topup and /cashout", () => {
  it("only owners/admins of a verified shop move money", async () => {
    mocks.getAuthContext.mockResolvedValue(owner("VIEWER"));
    expect((await topup()).status).toBe(403);
    mocks.getAuthContext.mockResolvedValue(owner());
    mocks.shopFindUnique.mockResolvedValue({ id: ME, status: "PENDING_REVIEW" });
    expect((await topup()).status).toBe(403);
  });
  it("validates channel, number, amount and idempotency key", async () => {
    for (const bad of [{ channel: "PAYPAL" }, { msisdn: "123" }, { amountBdt: 5 }, { amountBdt: 1.234 }, { idempotencyKey: "x" }]) {
      expect((await topup(bad)).status).toBe(400);
    }
    expect(mocks.entryCreate).not.toHaveBeenCalled();
  });
  it("credits the wallet and records a TOPUP entry", async () => {
    const res = await topup();
    expect(res.status).toBe(201);
    expect(mocks.walletUpdate.mock.calls[0][0]).toMatchObject({ where: { profileId: ME }, data: { balanceBdt: { increment: expect.anything() } } });
    expect(mocks.entryCreate.mock.calls[0][0].data).toMatchObject({ profileId: ME, kind: "TOPUP", direction: "IN", channel: "BKASH", msisdn: "01711000111", idempotencyKey: KEY });
    expect(mocks.entryCreate.mock.calls[0][0].data.reference).toMatch(/^SBX-[0-9A-F]{10}$/);
  });
  it("a retried request with the same key returns the first result and moves nothing", async () => {
    mocks.entryFindUnique.mockResolvedValue(entryRow());
    const res = await topup();
    expect(res.status).toBe(200);
    expect((await res.json()).replayed).toBe(true);
    expect(mocks.walletUpdate).not.toHaveBeenCalled();
  });
  it("cash-out is a conditional debit and is refused when the balance is short", async () => {
    mocks.walletUpdate.mockRejectedValue(new Prisma.PrismaClientKnownRequestError("none", { code: "P2025", clientVersion: "t" }));
    const res = await CASHOUT(req("/api/wallet/cashout", { channel: "NAGAD", msisdn: "01811000111", amountBdt: 900, idempotencyKey: KEY }));
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe("insufficient_balance");
    expect(mocks.walletUpdate.mock.calls[0][0].where).toMatchObject({ profileId: ME, balanceBdt: { gte: expect.anything() } });
    expect(mocks.entryCreate).not.toHaveBeenCalled();
  });
});

describe("POST /api/wallet/transfer and GET /recipient", () => {
  const send = (over: Record<string, unknown> = {}) =>
    TRANSFER(req("/api/wallet/transfer", { to: "9123 4567 8901 2345", amountBdt: 250, note: "rice", idempotencyKey: KEY, ...over }));

  it("finds the recipient by wallet number, without exposing its id", async () => {
    mocks.shopFindFirst.mockResolvedValue({ id: YOU, shopName: "Rahim Store", community: "KARWAN_BAZAR" });
    const body = await (await RECIPIENT(req("/api/wallet/recipient?q=9123456789012345"))).json();
    expect(body.recipient).toEqual({ shopName: "Rahim Store", community: "KARWAN_BAZAR", cardLast4: "2345" });
    expect(mocks.shopFindFirst.mock.calls[0][0].where).toMatchObject({ wallet: { cardNumber: "9123456789012345" }, status: "APPROVED" });
  });
  it("rejects junk, unknown and self recipients", async () => {
    expect((await send({ to: "hello" })).status).toBe(400);
    mocks.shopFindFirst.mockResolvedValue(null);
    expect((await send()).status).toBe(404);
    mocks.shopFindFirst.mockResolvedValue({ id: ME, shopName: "Me", community: "KARWAN_BAZAR" });
    expect((await send()).status).toBe(400);
  });
  it("debits the sender and credits the receiver under one reference", async () => {
    mocks.shopFindFirst.mockResolvedValue({ id: YOU, shopName: "Rahim Store", community: "KARWAN_BAZAR" });
    const res = await send({ to: "rahim@x.test" });
    expect(res.status).toBe(201);
    const posts = mocks.entryCreate.mock.calls.map((c) => c[0].data);
    expect(posts.map((p) => [p.profileId, p.kind, p.counterpartyProfileId])).toEqual([[ME, "TRANSFER_OUT", YOU], [YOU, "TRANSFER_IN", ME]]);
    expect(posts[0].reference).toBe(posts[1].reference);
    expect(posts[1].idempotencyKey).toBeNull();
    expect((await res.json()).recipient).not.toHaveProperty("id");
  });
  it("a short balance cancels the whole transfer", async () => {
    mocks.shopFindFirst.mockResolvedValue({ id: YOU, shopName: "Rahim Store", community: "KARWAN_BAZAR" });
    mocks.walletUpdate.mockRejectedValue(new Prisma.PrismaClientKnownRequestError("none", { code: "P2025", clientVersion: "t" }));
    expect((await send()).status).toBe(409);
  });
});
