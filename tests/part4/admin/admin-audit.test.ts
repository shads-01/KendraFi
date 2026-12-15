import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Prisma } from "@prisma/client";
import type { AdminContext } from "@/lib/admin/guard";

// Mocked transaction client: proves row shaping and failure propagation. That a
// failed audit rolls back the mutation is proven against real PostgreSQL in
// tests/part4/admin-db (Tasks 6/11).
vi.mock("@/lib/prisma", () => ({ prisma: {} }));
vi.mock("@/lib/auth-context", () => ({ getAuthContext: vi.fn(), createAuthServerClient: vi.fn() }));
vi.mock("@/lib/supabase-server", () => ({ supabaseServer: { rpc: vi.fn() }, isSupabaseAdminConfigured: () => true }));
vi.mock("@/lib/zerotrust", () => ({ endUserIp: async () => undefined }));

const create = vi.fn();
const findFirst = vi.fn();
const tx = { adminAuditLog: { create, findFirst } } as unknown as Prisma.TransactionClient;

const ADMIN: AdminContext = {
  auth: {
    user: { id: "22222222-2222-4222-8222-222222222222", authUserId: "11111111-1111-4111-8111-111111111111", email: "s@ops.test", name: "S" },
    organization: { id: "33333333-3333-4333-8333-333333333333", name: "Ops" },
    role: "VIEWER",
  },
  adminId: "44444444-4444-4444-8444-444444444444",
  role: "REVIEWER",
  sessionId: "55555555-5555-4555-8555-555555555555",
};
const DOC = "66666666-6666-4666-8666-666666666666";
const REQ = { requestId: "req-x", ip: null, userAgent: null };
const SHA = "a".repeat(64);

beforeEach(() => {
  vi.clearAllMocks();
  create.mockResolvedValue({});
});

async function audit() {
  return import("@/lib/admin/audit");
}

describe("writeAudit", () => {
  it("records actor, role and request metadata for an admin", async () => {
    const { writeAudit } = await audit();
    await writeAudit(tx, ADMIN, {
      action: "SHOP_APPROVE",
      targetType: "shop_profile",
      targetId: DOC,
      reason: "All good here",
      request: { requestId: "req-1", ip: "203.0.113.7", userAgent: "UA" },
    });
    expect(create).toHaveBeenCalledTimes(1);
    expect(create.mock.calls[0][0].data).toMatchObject({
      adminId: ADMIN.adminId,
      userId: ADMIN.auth.user.id,
      adminRole: "REVIEWER",
      action: "SHOP_APPROVE",
      targetType: "shop_profile",
      targetId: DOC,
      reason: "All good here",
      requestId: "req-1",
      ip: "203.0.113.7",
      userAgent: "UA",
    });
  });

  it("refuses an admin-actor row without request metadata", async () => {
    const { writeAudit } = await audit();
    await expect(writeAudit(tx, ADMIN, { action: "SHOP_APPROVE" })).rejects.toThrow(/request metadata/);
    expect(create).not.toHaveBeenCalled();
  });

  it("records SYSTEM actors with null admin and user", async () => {
    const { writeAudit } = await audit();
    await writeAudit(tx, { kind: "SYSTEM" }, { action: "ADMIN_BOOTSTRAP" });
    expect(create.mock.calls[0][0].data).toMatchObject({ adminId: null, userId: null, adminRole: null });
  });

  it("keeps only changed fields in before/after", async () => {
    const { writeAudit } = await audit();
    await writeAudit(tx, ADMIN, {
      action: "SHOP_SUSPEND",
      before: { status: "APPROVED", shopName: "Rahim Store", reviewNote: null },
      after: { status: "SUSPENDED", shopName: "Rahim Store", reviewNote: "x" },
      request: REQ,
    });
    const data = create.mock.calls[0][0].data;
    expect(data.before).toEqual({ status: "APPROVED", reviewNote: null });
    expect(data.after).toEqual({ status: "SUSPENDED", reviewNote: "x" });
  });

  it("treats Dates by value when diffing", async () => {
    const { writeAudit } = await audit();
    const t = "2026-12-15T00:00:00.000Z";
    await writeAudit(tx, ADMIN, {
      action: "DOC_REVIEW",
      before: { reviewedAt: new Date(t), status: "PENDING_REVIEW" },
      after: { reviewedAt: new Date(t), status: "VERIFIED" },
      request: REQ,
    });
    const data = create.mock.calls[0][0].data;
    expect(data.before).toEqual({ status: "PENDING_REVIEW" });
  });

  it("refuses to store raw bytes anywhere in the row", async () => {
    const { writeAudit } = await audit();
    await expect(
      writeAudit(tx, ADMIN, { action: "DOC_VIEW", meta: { data: Buffer.from("secret") }, request: REQ }),
    ).rejects.toThrow(/bytes/);
    await expect(
      writeAudit(tx, ADMIN, { action: "DOC_REVIEW", after: { nested: { d: new Uint8Array([1]) } }, request: REQ }),
    ).rejects.toThrow(/bytes/);
    await expect(writeAudit(tx, ADMIN, { action: "DOC_VIEW", meta: { a: new ArrayBuffer(2) }, request: REQ })).rejects.toThrow(/bytes/);
    let deep: Record<string, unknown> = { leaf: 1 };
    for (let i = 0; i < 12; i++) deep = { d: deep };
    await expect(writeAudit(tx, ADMIN, { action: "DOC_VIEW", meta: deep, request: REQ })).rejects.toThrow(/nested/);
    expect(create).not.toHaveBeenCalled();
  });

  it("rejects an unknown action code", async () => {
    const { writeAudit } = await audit();
    await expect(writeAudit(tx, ADMIN, { action: "SHOP_DELETE", request: REQ })).rejects.toThrow(/action/);
  });

  it("propagates an insert failure to the caller (the rollback itself is proven in admin-db)", async () => {
    create.mockRejectedValue(new Error("append-only"));
    const { writeAudit } = await audit();
    await expect(writeAudit(tx, ADMIN, { action: "SHOP_REJECT", request: REQ })).rejects.toThrow("append-only");
  });
});

describe("hasDocumentView", () => {
  it("queries the same admin, action DOC_VIEW, document id and current hash", async () => {
    findFirst.mockResolvedValue({ id: "x" });
    const { hasDocumentView } = await audit();
    await expect(hasDocumentView(tx, ADMIN.adminId, DOC, SHA)).resolves.toBe(true);
    expect(findFirst.mock.calls[0][0].where).toEqual({
      adminId: ADMIN.adminId,
      action: "DOC_VIEW",
      targetType: "kyb_document",
      targetId: DOC,
      meta: { path: ["sha256"], equals: SHA },
    });
  });

  it("false when no matching row (other admin / other hash / other document)", async () => {
    findFirst.mockResolvedValue(null);
    const { hasDocumentView } = await audit();
    await expect(hasDocumentView(tx, ADMIN.adminId, DOC, SHA)).resolves.toBe(false);
  });

  it("false without querying for malformed ids or hashes", async () => {
    const { hasDocumentView } = await audit();
    await expect(hasDocumentView(tx, "nope", DOC, SHA)).resolves.toBe(false);
    await expect(hasDocumentView(tx, ADMIN.adminId, DOC, "zz")).resolves.toBe(false);
    expect(findFirst).not.toHaveBeenCalled();
  });
});
