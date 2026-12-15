import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

// /api/profile: own details, edits, KYB document re-upload, password change.
const mocks = vi.hoisted(() => ({
  getAuthContext: vi.fn(),
  shopFindUnique: vi.fn(),
  shopUpdateMany: vi.fn(),
  userUpdate: vi.fn(),
  replaceDoc: vi.fn(),
  docFindFirst: vi.fn(),
  signIn: vi.fn(),
  updateUser: vi.fn(),
}));

vi.mock("@/lib/auth-context", async (orig) => {
  const real = await orig<typeof import("@/lib/auth-context")>();
  const { can } = await import("@/lib/rbac");
  return {
    ...real,
    isAuthConfigured: () => true,
    createAuthServerClient: () => ({ auth: { signInWithPassword: mocks.signIn, updateUser: mocks.updateUser } }),
    requirePermission: async (action: Parameters<typeof can>[1]) => {
      const ctx = await mocks.getAuthContext();
      if (!ctx) throw new real.AuthzError(401, "unauthenticated");
      if (!can(ctx.role, action)) throw new real.AuthzError(403, "forbidden");
      return ctx;
    },
  };
});
// The locked replacement + status policy is proven on real PostgreSQL in admin-db/admin-kyb-races.
vi.mock("@/lib/kyb-documents", () => ({ replaceKybDocument: mocks.replaceDoc }));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    shopProfile: { findUnique: mocks.shopFindUnique, updateMany: mocks.shopUpdateMany },
    user: { update: mocks.userUpdate },
    kybDocument: { findFirst: mocks.docFindFirst },
  },
}));

import { GET, PATCH } from "@/app/api/profile/route";
import { POST as PASSWORD } from "@/app/api/profile/password/route";
import { POST as UPLOAD } from "@/app/api/profile/documents/route";
import { GET as VIEW_DOC } from "@/app/api/profile/documents/[kind]/route";

const ctx = (role = "OWNER") => ({ user: { id: "u1", email: "me@x.test", name: "Me" }, organization: { id: "org", name: "Org" }, role });
const json = (url: string, method: string, body: unknown) =>
  new NextRequest(`http://localhost${url}`, { method, body: JSON.stringify(body) });
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const upload = (kind: string, bytes: Uint8Array<ArrayBuffer> = PNG) => {
  const form = new FormData();
  form.set("kind", kind);
  form.set("document", new File([bytes], "licence.png"));
  return UPLOAD(new NextRequest("http://localhost/api/profile/documents", { method: "POST", body: form }));
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getAuthContext.mockResolvedValue(ctx());
  mocks.shopUpdateMany.mockResolvedValue({ count: 1 });
  mocks.shopFindUnique.mockResolvedValue({
    id: "s1", fullName: "Andrew Watson", dateOfBirth: new Date("1990-01-02"), shopName: "Ma er Doya", community: "KARWAN_BAZAR",
    shopAddress: "12/A", mfsNumber: "01711000111", nidNumber: "1234567890", tradeLicenceNumber: "TL-1", status: "APPROVED",
    reviewNote: null, reviewedAt: null, createdAt: new Date(0),
    documents: [{ kind: "NID_FRONT", status: "VERIFIED", fileName: "f.png", mimeType: "image/png", sizeBytes: 10, createdAt: new Date(0), updatedAt: new Date(0), reviewNote: null, reviewedAt: new Date(0) }],
  });
});

describe("GET /api/profile", () => {
  it("needs a session", async () => {
    mocks.getAuthContext.mockResolvedValue(null);
    expect((await GET()).status).toBe(401);
  });
  it("masks the NID and lists every document kind with its review status", async () => {
    const body = await (await GET()).json();
    expect(body.shop.nidMasked).toBe("•••• 7890");
    expect(JSON.stringify(body)).not.toContain("1234567890");
    expect(body.documents.map((d: { kind: string; status: string | null }) => [d.kind, d.status])).toEqual([
      ["TRADE_LICENCE", null], ["NID_FRONT", "VERIFIED"], ["NID_BACK", null],
    ]);
  });
});

describe("PATCH /api/profile", () => {
  it("validates every field", async () => {
    const res = await PATCH(json("/api/profile", "PATCH", { name: "A", mfsNumber: "123" }));
    expect(res.status).toBe(400);
    expect((await res.json()).fields).toEqual({ name: "invalid_name", mfsNumber: "invalid_mfs_number" });
  });
  it("saves shop details for the owner, normalising the number", async () => {
    expect((await PATCH(json("/api/profile", "PATCH", { name: "Andrew W", shopName: "Ma er Doya 2", mfsNumber: "+8801711000222" }))).status).toBe(200);
    expect(mocks.shopUpdateMany.mock.calls[0][0]).toEqual({ where: { organizationId: "org" }, data: { shopName: "Ma er Doya 2", mfsNumber: "01711000222" } });
    expect(mocks.userUpdate.mock.calls[0][0]).toEqual({ where: { id: "u1" }, data: { name: "Andrew W" } });
  });
  it("a viewer may rename themselves but not the shop", async () => {
    mocks.getAuthContext.mockResolvedValue(ctx("VIEWER"));
    expect((await PATCH(json("/api/profile", "PATCH", { name: "Viewer Name" }))).status).toBe(200);
    expect((await PATCH(json("/api/profile", "PATCH", { shopName: "Hijack" }))).status).toBe(403);
    expect(mocks.shopUpdateMany).not.toHaveBeenCalled();
  });
});

describe("POST /api/profile/documents", () => {
  it("replaces the file through the locked KYB replacement and reports the shop status", async () => {
    mocks.shopFindUnique.mockResolvedValue({ id: "s1" });
    mocks.replaceDoc.mockResolvedValue({ shopStatus: "PENDING_REVIEW" });
    const res = await upload("TRADE_LICENCE");
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ ok: true, kind: "TRADE_LICENCE", status: "PENDING_REVIEW", shopStatus: "PENDING_REVIEW" });
    const [profileId, kind, file] = mocks.replaceDoc.mock.calls[0];
    expect(profileId).toBe("s1");
    expect(kind).toBe("TRADE_LICENCE");
    expect(file).toMatchObject({ mimeType: "image/png", fileName: "licence.png", sizeBytes: PNG.length });
    expect(file.sha256).toMatch(/^[0-9a-f]{64}$/);
  });
  it("refuses unknown kinds, non-image files and viewers", async () => {
    mocks.shopFindUnique.mockResolvedValue({ id: "s1" });
    expect((await upload("PASSPORT")).status).toBe(400);
    expect((await upload("NID_BACK", new Uint8Array([0x4d, 0x5a, 0, 0]))).status).toBe(400);
    mocks.getAuthContext.mockResolvedValue(ctx("VIEWER"));
    expect((await upload("NID_BACK")).status).toBe(403);
    expect(mocks.replaceDoc).not.toHaveBeenCalled();
  });
  it("serves the owner's own file only, never cached", async () => {
    mocks.docFindFirst.mockResolvedValue({ data: Buffer.from(PNG), mimeType: "image/png" });
    const res = await VIEW_DOC(new Request("http://localhost"), { params: Promise.resolve({ kind: "NID_FRONT" }) });
    expect(res.headers.get("Cache-Control")).toBe("private, no-store");
    expect(mocks.docFindFirst.mock.calls[0][0].where).toEqual({ kind: "NID_FRONT", profile: { organizationId: "org" } });
  });
});

describe("POST /api/profile/password", () => {
  const change = (body: unknown) => PASSWORD(json("/api/profile/password", "POST", body));
  it("checks the current password before changing it", async () => {
    mocks.signIn.mockResolvedValue({ error: { message: "bad" } });
    const res = await change({ currentPassword: "old-pass-1", newPassword: "new-pass-22" });
    expect(res.status).toBe(401);
    expect(mocks.signIn).toHaveBeenCalledWith({ email: "me@x.test", password: "old-pass-1" });
    expect(mocks.updateUser).not.toHaveBeenCalled();
  });
  it("refuses short or unchanged passwords", async () => {
    expect((await change({ currentPassword: "old-pass-1", newPassword: "short" })).status).toBe(400);
    expect((await change({ currentPassword: "same-pass-1", newPassword: "same-pass-1" })).status).toBe(400);
  });
  it("changes it when the current one matches", async () => {
    mocks.signIn.mockResolvedValue({ error: null });
    mocks.updateUser.mockResolvedValue({ error: null });
    expect((await change({ currentPassword: "old-pass-1", newPassword: "new-pass-22" })).status).toBe(200);
    expect(mocks.updateUser).toHaveBeenCalledWith({ password: "new-pass-22" });
  });
});
