import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AdminContext } from "@/lib/admin/guard";

// Suspension and reinstatement (design §10, §5), mocked locks and transaction. Real-PostgreSQL concurrency for these
// paths is in tests/part4/admin-db (not run in this session: Docker is off).
const m = vi.hoisted(() => ({
  lockProfile: vi.fn(),
  lockDocuments: vi.fn(),
  shopUpdateMany: vi.fn(),
  auditCreate: vi.fn(),
  auditFindFirst: vi.fn(),
  notifyCreateMany: vi.fn(),
}));
const tx = {
  shopProfile: { updateMany: m.shopUpdateMany },
  adminAuditLog: { create: m.auditCreate, findFirst: m.auditFindFirst },
  notification: { createMany: m.notifyCreateMany },
};
vi.mock("@/lib/prisma", () => ({ prisma: { $transaction: (fn: (t: unknown) => unknown) => fn(tx) } }));
vi.mock("@/lib/kyb-documents", () => ({ lockProfile: m.lockProfile, lockDocuments: m.lockDocuments }));
vi.mock("@/lib/auth-context", () => ({ getAuthContext: vi.fn(), createAuthServerClient: vi.fn() }));
vi.mock("@/lib/supabase-server", () => ({ supabaseServer: { rpc: vi.fn() }, isSupabaseAdminConfigured: () => true }));
vi.mock("@/lib/zerotrust", () => ({ endUserIp: async () => undefined }));

const PROFILE = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const SHA = "c".repeat(64);
const META = { requestId: "r1", ip: null, userAgent: null };
const OPS_ORG = "33333333-3333-4333-8333-333333333333";
const ctx = (role: string): AdminContext => ({
  auth: {
    user: { id: "22222222-2222-4222-8222-222222222222", authUserId: "11111111-1111-4111-8111-111111111111", email: "a@ops.test", name: "A" },
    organization: { id: OPS_ORG, name: "Ops" },
    role: "VIEWER",
  },
  adminId: "44444444-4444-4444-8444-444444444444",
  role: role as AdminContext["role"],
  sessionId: "55555555-5555-4555-8555-555555555555",
});
const DOC_IDS: Record<string, string> = {
  TRADE_LICENCE: "d0000000-0000-4000-8000-000000000001",
  NID_FRONT: "d0000000-0000-4000-8000-000000000002",
  NID_BACK: "d0000000-0000-4000-8000-000000000003",
};
const doc = (kind: string, status = "VERIFIED") => ({ id: DOC_IDS[kind], kind, sha256: SHA, status, mimeType: "image/png", sizeBytes: 10 });
const ALL = (status = "VERIFIED") => [doc("TRADE_LICENCE", status), doc("NID_FRONT", status), doc("NID_BACK", status)];

async function err(p: Promise<unknown>) {
  return p.then(() => null, (e: { status?: number; code?: string }) => ({ status: e.status, code: e.code }));
}

beforeEach(() => {
  vi.clearAllMocks();
  m.lockProfile.mockResolvedValue({ id: PROFILE, organizationId: "99999999-9999-4999-8999-999999999999", status: "APPROVED", reviewedAt: null });
  m.lockDocuments.mockResolvedValue(ALL());
  m.shopUpdateMany.mockResolvedValue({ count: 1 });
  m.auditFindFirst.mockResolvedValue({ id: "view" });
  m.auditCreate.mockResolvedValue({});
  m.notifyCreateMany.mockResolvedValue({ count: 1 });
});

async function actions() {
  return import("@/lib/admin/actions/shops");
}

describe("suspendShop", () => {
  it("SUPPORT suspends an APPROVED shop: guarded update, audit row and notice", async () => {
    const { suspendShop } = await actions();
    const r = await suspendShop(ctx("SUPPORT"), PROFILE, "Repeated late filings", null, META);
    expect(r).toEqual({ status: "SUSPENDED" });
    expect(m.shopUpdateMany).toHaveBeenCalledWith({ where: { id: PROFILE, status: "APPROVED" }, data: { status: "SUSPENDED" } });
    expect(m.auditCreate.mock.calls[0][0].data).toMatchObject({ action: "SHOP_SUSPEND", targetId: PROFILE, reason: "Repeated late filings" });
    expect(m.notifyCreateMany).toHaveBeenCalled();
  });

  it("a REVIEWER cannot suspend (403 before any read)", async () => {
    const { suspendShop } = await actions();
    expect(await err(suspendShop(ctx("REVIEWER"), PROFILE, "Repeated late filings", null, META))).toEqual({ status: 403, code: "forbidden" });
    expect(m.lockProfile).not.toHaveBeenCalled();
  });

  it("only an APPROVED shop can be suspended; others get 409 not_approved", async () => {
    m.lockProfile.mockResolvedValue({ id: PROFILE, organizationId: "99999999-9999-4999-8999-999999999999", status: "PENDING_REVIEW", reviewedAt: null });
    const { suspendShop } = await actions();
    expect(await err(suspendShop(ctx("SUPPORT"), PROFILE, "Repeated late filings", null, META))).toEqual({ status: 409, code: "not_approved" });
    expect(m.shopUpdateMany).not.toHaveBeenCalled();
  });

  it("a lost race (guarded update matches nothing) is a 409, not a silent success", async () => {
    m.shopUpdateMany.mockResolvedValue({ count: 0 });
    const { suspendShop } = await actions();
    expect(await err(suspendShop(ctx("SUPER_ADMIN"), PROFILE, "Repeated late filings", null, META))).toEqual({ status: 409, code: "not_approved" });
    expect(m.auditCreate).not.toHaveBeenCalled();
  });

  it("own-organisation shops are refused", async () => {
    m.lockProfile.mockResolvedValue({ id: PROFILE, organizationId: OPS_ORG, status: "APPROVED", reviewedAt: null });
    const { suspendShop } = await actions();
    expect(await err(suspendShop(ctx("SUPER_ADMIN"), PROFILE, "Repeated late filings", null, META))).toEqual({ status: 403, code: "own_shop" });
  });

  it("a short or unsafe reason is a 400 before any lock", async () => {
    const { suspendShop } = await actions();
    expect(await err(suspendShop(ctx("SUPPORT"), PROFILE, "no", null, META))).toEqual({ status: 400, code: "invalid_input" });
    expect(m.lockProfile).not.toHaveBeenCalled();
  });
});

describe("reinstateShop", () => {
  const SUSPENDED = { id: PROFILE, organizationId: "99999999-9999-4999-8999-999999999999", status: "SUSPENDED", reviewedAt: null };

  it("SUPER_ADMIN reinstates a SUSPENDED shop with all three VERIFIED and viewed documents", async () => {
    m.lockProfile.mockResolvedValue(SUSPENDED);
    const { reinstateShop } = await actions();
    expect(await reinstateShop(ctx("SUPER_ADMIN"), PROFILE, "Filings are now current", null, META)).toEqual({ status: "APPROVED" });
    expect(m.shopUpdateMany).toHaveBeenCalledWith({ where: { id: PROFILE, status: "SUSPENDED" }, data: { status: "APPROVED" } });
    expect(m.auditCreate.mock.calls[0][0].data).toMatchObject({ action: "SHOP_REINSTATE" });
  });

  it("SUPPORT cannot reinstate (403)", async () => {
    m.lockProfile.mockResolvedValue(SUSPENDED);
    const { reinstateShop } = await actions();
    expect(await err(reinstateShop(ctx("SUPPORT"), PROFILE, "Filings are now current", null, META))).toEqual({ status: 403, code: "forbidden" });
  });

  it("an APPROVED shop cannot be reinstated (409 not_suspended)", async () => {
    const { reinstateShop } = await actions();
    expect(await err(reinstateShop(ctx("SUPER_ADMIN"), PROFILE, "Filings are now current", null, META))).toEqual({ status: 409, code: "not_suspended" });
  });

  it("a document that is not VERIFIED blocks reinstatement", async () => {
    m.lockProfile.mockResolvedValue(SUSPENDED);
    m.lockDocuments.mockResolvedValue([doc("TRADE_LICENCE"), doc("NID_FRONT", "PENDING_REVIEW"), doc("NID_BACK")]);
    const { reinstateShop } = await actions();
    expect(await err(reinstateShop(ctx("SUPER_ADMIN"), PROFILE, "Filings are now current", null, META))).toEqual({ status: 409, code: "documents_not_verified" });
    expect(m.shopUpdateMany).not.toHaveBeenCalled();
  });

  it("the reinstating admin must have viewed every current hash (design §9 proof rule)", async () => {
    m.lockProfile.mockResolvedValue(SUSPENDED);
    m.auditFindFirst.mockResolvedValue(null);
    const { reinstateShop } = await actions();
    expect(await err(reinstateShop(ctx("SUPER_ADMIN"), PROFILE, "Filings are now current", null, META))).toEqual({ status: 409, code: "documents_not_viewed" });
    expect(m.shopUpdateMany).not.toHaveBeenCalled();
  });
});
