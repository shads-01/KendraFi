import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AdminContext } from "@/lib/admin/guard";

// Mocked locks/transaction: proves input validation and error-code mapping
// only. Locking, rollback and races are proven in admin-db/admin-kyb-races.
const m = vi.hoisted(() => ({
  lockProfile: vi.fn(),
  lockDocuments: vi.fn(),
  docUpdateMany: vi.fn(),
  shopUpdateMany: vi.fn(),
  auditCreate: vi.fn(),
  auditFindFirst: vi.fn(),
  notifyCreateMany: vi.fn(),
}));

const tx = {
  kybDocument: { updateMany: m.docUpdateMany },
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
const SHA = "b".repeat(64);
const META = { requestId: "r1", ip: null, userAgent: null };
const ADMIN: AdminContext = {
  auth: {
    user: { id: "22222222-2222-4222-8222-222222222222", authUserId: "11111111-1111-4111-8111-111111111111", email: "a@ops.test", name: "A" },
    organization: { id: "33333333-3333-4333-8333-333333333333", name: "Ops" },
    role: "VIEWER",
  },
  adminId: "44444444-4444-4444-8444-444444444444",
  role: "REVIEWER",
  sessionId: "55555555-5555-4555-8555-555555555555",
};
const doc = (kind: string, status = "VERIFIED", sha = SHA) => ({
  id: `d0000000-0000-4000-8000-00000000000${kind.length % 10}`,
  kind,
  sha256: sha,
  status,
  mimeType: "image/png",
  sizeBytes: 10,
});
const ALL = (status = "VERIFIED") => [doc("TRADE_LICENCE", status), doc("NID_FRONT", status), doc("NID_BACK", status)];

async function kyb() {
  return import("@/lib/admin/actions/kyb");
}
async function err(p: Promise<unknown>) {
  return p.then(
    () => null,
    (e: { status?: number; code?: string }) => ({ status: e.status, code: e.code }),
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  m.lockProfile.mockResolvedValue({ id: PROFILE, organizationId: "99999999-9999-4999-8999-999999999999", status: "PENDING_REVIEW", reviewedAt: null });
  m.lockDocuments.mockResolvedValue(ALL());
  m.docUpdateMany.mockResolvedValue({ count: 1 });
  m.shopUpdateMany.mockResolvedValue({ count: 1 });
  m.auditFindFirst.mockResolvedValue({ id: "view" });
  m.auditCreate.mockResolvedValue({});
  m.notifyCreateMany.mockResolvedValue({ count: 1 });
});

describe("reviewKybDocument validation", () => {
  const ok = { decision: "VERIFIED", note: "Clear and legible", expectedSha256: SHA };

  it("bad UUID or unknown kind → 404 before any lock", async () => {
    const { reviewKybDocument } = await kyb();
    expect(await err(reviewKybDocument(ADMIN, "nope", "NID_FRONT", ok, META))).toEqual({ status: 404, code: "not_found" });
    expect(await err(reviewKybDocument(ADMIN, PROFILE, "PASSPORT", ok, META))).toEqual({ status: 404, code: "not_found" });
    expect(m.lockProfile).not.toHaveBeenCalled();
  });

  it("bad decision / hash / note length → 400 invalid_input", async () => {
    const { reviewKybDocument } = await kyb();
    for (const input of [
      { ...ok, decision: "APPROVED" },
      { ...ok, expectedSha256: "xyz" },
      { ...ok, note: "tiny" },
      { ...ok, note: "x".repeat(501) },
      { ...ok, note: undefined },
    ]) {
      expect(await err(reviewKybDocument(ADMIN, PROFILE, "NID_FRONT", input, META))).toEqual({ status: 400, code: "invalid_input" });
    }
    expect(m.lockProfile).not.toHaveBeenCalled();
  });

  it("hash mismatch → 409 document_changed", async () => {
    m.lockDocuments.mockResolvedValue([doc("NID_FRONT", "PENDING_REVIEW", "c".repeat(64))]);
    const { reviewKybDocument } = await kyb();
    expect(await err(reviewKybDocument(ADMIN, PROFILE, "NID_FRONT", ok, META))).toEqual({ status: 409, code: "document_changed" });
    expect(m.docUpdateMany).not.toHaveBeenCalled();
  });

  it("missing view proof → 409 document_changed", async () => {
    m.lockDocuments.mockResolvedValue([doc("NID_FRONT", "PENDING_REVIEW")]);
    m.auditFindFirst.mockResolvedValue(null);
    const { reviewKybDocument } = await kyb();
    expect(await err(reviewKybDocument(ADMIN, PROFILE, "NID_FRONT", ok, META))).toEqual({ status: 409, code: "document_changed" });
  });

  it("already decided document → 409 already_decided", async () => {
    m.lockDocuments.mockResolvedValue([doc("NID_FRONT", "VERIFIED")]);
    const { reviewKybDocument } = await kyb();
    expect(await err(reviewKybDocument(ADMIN, PROFILE, "NID_FRONT", ok, META))).toEqual({ status: 409, code: "already_decided" });
  });
});

describe("decideShop / requestShopChanges error codes and notices", () => {
  it("approve with an unverified document → 409 documents_not_verified", async () => {
    m.lockDocuments.mockResolvedValue([doc("TRADE_LICENCE"), doc("NID_FRONT", "PENDING_REVIEW"), doc("NID_BACK")]);
    const { decideShop } = await kyb();
    expect(await err(decideShop(ADMIN, PROFILE, "APPROVE", "All good here", null, META))).toEqual({ status: 409, code: "documents_not_verified" });
  });

  it("approve an already approved shop → 409 already_decided", async () => {
    m.lockProfile.mockResolvedValue({ id: PROFILE, organizationId: "x", status: "APPROVED", reviewedAt: null });
    const { decideShop } = await kyb();
    expect(await err(decideShop(ADMIN, PROFILE, "APPROVE", "All good here", null, META))).toEqual({ status: 409, code: "already_decided" });
  });

  it("guarded update losing the race → 409 already_decided", async () => {
    m.shopUpdateMany.mockResolvedValue({ count: 0 });
    const { decideShop } = await kyb();
    expect(await err(decideShop(ADMIN, PROFILE, "APPROVE", "All good here", null, META))).toEqual({ status: 409, code: "already_decided" });
    expect(m.notifyCreateMany).not.toHaveBeenCalled();
    expect(m.auditCreate).not.toHaveBeenCalled();
  });

  it("invalid reasons and non-Bangla shop text → 400", async () => {
    const { decideShop, requestShopChanges } = await kyb();
    expect(await err(decideShop(ADMIN, PROFILE, "APPROVE", "no", null, META))).toEqual({ status: 400, code: "invalid_input" });
    expect(await err(decideShop(ADMIN, PROFILE, "APPROVE", "Good enough", "english only", META))).toEqual({ status: 400, code: "invalid_input" });
    expect(await err(decideShop(ADMIN, PROFILE, "DELETE" as never, "Good enough", null, META))).toEqual({ status: 400, code: "invalid_input" });
    expect(await err(requestShopChanges(ADMIN, PROFILE, "", null, META))).toEqual({ status: 400, code: "invalid_input" });
  });

  it("request changes without rejected documents → 409 no_rejected_documents", async () => {
    const { requestShopChanges } = await kyb();
    expect(await err(requestShopChanges(ADMIN, PROFILE, "Please re-upload", null, META))).toEqual({ status: 409, code: "no_rejected_documents" });
  });

  it("approval writes the bilingual SHOP_APPROVED notice and an audit row with the request id", async () => {
    const { decideShop } = await kyb();
    await decideShop(ADMIN, PROFILE, "APPROVE", "All good here", "সব কাগজ ঠিক আছে", META);
    const rows = m.notifyCreateMany.mock.calls[0][0].data;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ profileId: PROFILE, kind: "SHOP_APPROVED" });
    for (const f of ["titleEn", "titleBn", "bodyEn", "bodyBn"]) expect(rows[0][f]).toBeTruthy();
    expect(rows[0].bodyBn).toContain("সব কাগজ ঠিক আছে");
    expect(m.auditCreate.mock.calls[0][0].data).toMatchObject({ action: "SHOP_APPROVE", requestId: "r1", targetId: PROFILE });
  });

  it("rejection writes the SHOP_REJECTED notice", async () => {
    const { decideShop } = await kyb();
    await decideShop(ADMIN, PROFILE, "REJECT", "Licence belongs elsewhere", null, META);
    expect(m.notifyCreateMany.mock.calls[0][0].data[0]).toMatchObject({ kind: "SHOP_REJECTED" });
  });

  it("request changes notifies with only the rejected kinds", async () => {
    m.lockDocuments.mockResolvedValue([doc("TRADE_LICENCE", "REJECTED"), doc("NID_FRONT"), doc("NID_BACK", "REJECTED")]);
    const { requestShopChanges } = await kyb();
    await expect(requestShopChanges(ADMIN, PROFILE, "Please re-upload", null, META)).resolves.toEqual({ rejectedKinds: ["TRADE_LICENCE", "NID_BACK"] });
    const n = m.notifyCreateMany.mock.calls[0][0].data[0];
    expect(n.kind).toBe("KYB_CHANGES_REQUESTED");
    expect(n.bodyEn).toContain("trade licence, NID back");
  });

  it("suspended shop decisions → 409 shop_suspended", async () => {
    m.lockProfile.mockResolvedValue({ id: PROFILE, organizationId: "x", status: "SUSPENDED", reviewedAt: null });
    const { decideShop } = await kyb();
    expect(await err(decideShop(ADMIN, PROFILE, "REJECT", "Some valid reason", null, META))).toEqual({ status: 409, code: "shop_suspended" });
  });
});
