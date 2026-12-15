import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AdminContext } from "@/lib/admin/guard";

// Read-model scoping: every tab, audit scope and dashboard section is gated by the caller's role on the server.
const m = vi.hoisted(() => ({
  shopFindUnique: vi.fn(),
  shopFindMany: vi.fn(),
  walletFindUnique: vi.fn(),
  walletEntryFindMany: vi.fn(),
  auditFindMany: vi.fn(),
  kybDocumentFindMany: vi.fn(),
  notificationFindMany: vi.fn(),
}));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    shopProfile: { findUnique: m.shopFindUnique, findMany: m.shopFindMany, groupBy: vi.fn().mockResolvedValue([]), count: vi.fn().mockResolvedValue(0), findFirst: vi.fn().mockResolvedValue(null) },
    wallet: { findUnique: m.walletFindUnique },
    walletEntry: { findMany: m.walletEntryFindMany },
    adminAuditLog: { findMany: m.auditFindMany },
    notification: { findMany: m.notificationFindMany },
    kybDocument: { findMany: m.kybDocumentFindMany, count: vi.fn().mockResolvedValue(0) },
    loanRequest: { groupBy: vi.fn().mockResolvedValue([]), aggregate: vi.fn().mockResolvedValue({ _sum: { amountBdt: null } }) },
    loanReschedule: { count: vi.fn().mockResolvedValue(0) },
    groupFund: { aggregate: vi.fn().mockResolvedValue({ _sum: { balanceBdt: null } }) },
    $queryRaw: vi.fn().mockResolvedValue([{ n: 0n, open_balance: "0" }]),
  },
}));
vi.mock("@/lib/zerotrust", () => ({ endUserIp: async () => undefined }));

const SHOP = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const OTHER_ADMIN = "66666666-6666-4666-8666-666666666666";
const ADMIN_ID = "44444444-4444-4444-8444-444444444444";
const OPS_ORG = "33333333-3333-4333-8333-333333333333";
const ctx = (role: string): AdminContext => ({
  auth: {
    user: { id: "22222222-2222-4222-8222-222222222222", authUserId: "11111111-1111-4111-8111-111111111111", email: "a@ops.test", name: "A" },
    organization: { id: OPS_ORG, name: "Ops" },
    role: "VIEWER",
  },
  adminId: ADMIN_ID,
  role: role as AdminContext["role"],
  sessionId: "55555555-5555-4555-8555-555555555555",
});
const base = {
  id: SHOP, organizationId: "99999999-9999-4999-8999-999999999999", shopName: "Rahim Stores", fullName: "Rahim", community: "KARWAN_BAZAR",
  status: "APPROVED", reviewNote: null, reviewedAt: null, createdAt: new Date("2026-12-01T00:00:00Z"),
  mfsNumber: "01712345678", nidNumber: "1990123456789", dateOfBirth: new Date("1990-01-02"), shopAddress: "Karwan Bazar", tradeLicenceNumber: "TL-1",
};

async function err(p: Promise<unknown>) {
  return p.then(() => null, (e: { status?: number; code?: string }) => ({ status: e.status, code: e.code }));
}

beforeEach(() => {
  vi.clearAllMocks();
  m.shopFindUnique.mockResolvedValue(base);
  m.walletFindUnique.mockResolvedValue({ cardNumber: "4111222233334444", balanceBdt: { toFixed: () => "1200.50" } });
  m.walletEntryFindMany.mockResolvedValue([]);
  m.auditFindMany.mockResolvedValue([]);
  m.kybDocumentFindMany.mockResolvedValue([]);
  m.notificationFindMany.mockResolvedValue([]);
});

describe("shopDetail tab gating", () => {
  it("a REVIEWER is refused the wallet tab (ledger:read) before any wallet read", async () => {
    const { shopDetail } = await import("@/lib/admin/queries/shops");
    expect(await err(shopDetail(SHOP, "wallet", ctx("REVIEWER")))).toEqual({ status: 403, code: "forbidden" });
    expect(m.walletFindUnique).not.toHaveBeenCalled();
  });

  it("a SUPPORT sees the activity tab only for their own rows (audit:read_own)", async () => {
    const { shopDetail } = await import("@/lib/admin/queries/shops");
    await shopDetail(SHOP, "activity", ctx("SUPPORT"));
    expect(m.auditFindMany.mock.calls[0][0].where).toMatchObject({ adminId: ADMIN_ID });
  });

  it("the wallet tab returns the card's last four digits and exact balance, never the full card number", async () => {
    const { shopDetail } = await import("@/lib/admin/queries/shops");
    const r = await shopDetail(SHOP, "wallet", ctx("SUPPORT"));
    expect(r).toMatchObject({ tab: "wallet", wallet: { cardLast4: "4444", balanceBdt: "1200.50", mode: "TEST_LEDGER" } });
    expect(JSON.stringify(r)).not.toContain("4111222233334444");
  });

  it("the profile tab masks NID, MFS and date of birth", async () => {
    const { shopDetail } = await import("@/lib/admin/queries/shops");
    const r = (await shopDetail(SHOP, "profile", ctx("REVIEWER"))) as { profile: Record<string, string> };
    expect(r.profile.nidMasked).not.toContain("1990123456");
    expect(JSON.stringify(r)).not.toContain("1990123456789");
    expect(JSON.stringify(r)).not.toContain("01712345678");
  });

  it("an unknown tab is a 400 and an own-organisation shop is a 403", async () => {
    const { shopDetail } = await import("@/lib/admin/queries/shops");
    expect(await err(shopDetail(SHOP, "secrets", ctx("SUPER_ADMIN")))).toEqual({ status: 400, code: "invalid_input" });
    m.shopFindUnique.mockResolvedValue({ ...base, organizationId: OPS_ORG });
    expect(await err(shopDetail(SHOP, "profile", ctx("SUPER_ADMIN")))).toEqual({ status: 403, code: "own_shop" });
  });
});

describe("audit scope", () => {
  it("a REVIEWER (audit:read_own only) is limited to their own rows", async () => {
    const { auditList } = await import("@/lib/admin/queries/audit");
    await auditList({}, ctx("REVIEWER"), null);
    expect(m.auditFindMany.mock.calls[0][0].where).toMatchObject({ adminId: ADMIN_ID });
  });

  it("a REVIEWER asking for another admin's rows is refused", async () => {
    const { auditList } = await import("@/lib/admin/queries/audit");
    expect(await err(auditList({ adminId: OTHER_ADMIN }, ctx("REVIEWER"), null))).toEqual({ status: 403, code: "forbidden" });
  });

  it("an AUDITOR (audit:read) sees all rows and may filter by admin", async () => {
    const { auditList } = await import("@/lib/admin/queries/audit");
    await auditList({ adminId: OTHER_ADMIN }, ctx("AUDITOR"), null);
    expect(m.auditFindMany.mock.calls[0][0].where).toMatchObject({ adminId: OTHER_ADMIN });
  });

  it("a malformed cursor is a 400", async () => {
    const { auditList } = await import("@/lib/admin/queries/audit");
    expect(await err(auditList({}, ctx("SUPER_ADMIN"), "%%%"))).toEqual({ status: 400, code: "invalid_cursor" });
  });
});

describe("dashboard scope", () => {
  it("SUPPORT gets shop, loan and ledger sections but no KYB queue counts", async () => {
    const { dashboardSummary } = await import("@/lib/admin/queries/dashboard");
    const summary = await dashboardSummary(ctx("SUPPORT"));
    expect(summary.ledger).toBe("TEST_LEDGER");
    expect(summary.kyb).toBeUndefined();
    expect(summary.shops).toBeDefined();
    expect(summary.loans?.disbursedPrincipalBdt).toBe("0.00");
    expect(summary.groupFund?.totalFundBalanceBdt).toBe("0.00");
  });

  it("REVIEWER gets KYB counts; the backlog count is a number, not a computed figure", async () => {
    const { dashboardSummary } = await import("@/lib/admin/queries/dashboard");
    const summary = await dashboardSummary(ctx("REVIEWER"));
    expect(summary.kyb).toBeDefined();
    expect(typeof summary.kyb?.backlog).toBe("number");
  });
});
