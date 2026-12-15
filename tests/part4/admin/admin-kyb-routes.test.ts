import { beforeEach, describe, expect, it, vi } from "vitest";

// Mocked guard and actions: proves each KYB route requires its action, enforces
// same-origin on mutations, validates input and passes action errors through.
const m = vi.hoisted(() => ({
  requireAdmin: vi.fn(),
  rateLimit: vi.fn(),
  reviewKybDocument: vi.fn(),
  decideShop: vi.fn(),
  requestShopChanges: vi.fn(),
  viewKybDocument: vi.fn(),
  kybQueue: vi.fn(),
  revealPii: vi.fn(),
}));

vi.mock("@/lib/admin/guard", async (orig) => {
  const real = await orig<typeof import("@/lib/admin/guard")>();
  return {
    ...real,
    requireAdmin: m.requireAdmin,
    adminRateLimit: m.rateLimit,
  };
});
vi.mock("@/lib/admin/actions/kyb", () => ({
  reviewKybDocument: m.reviewKybDocument,
  decideShop: m.decideShop,
  requestShopChanges: m.requestShopChanges,
  viewKybDocument: m.viewKybDocument,
}));
vi.mock("@/lib/admin/queries/shops", () => ({ kybQueue: m.kybQueue, revealPii: m.revealPii }));
vi.mock("@/lib/prisma", () => ({ prisma: {} }));
vi.mock("@/lib/zerotrust", () => ({ endUserIp: async () => undefined }));

const ORIGIN = "http://localhost:3000";
const SHA = "e".repeat(64);
const PROFILE = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const ADMIN = {
  auth: {
    user: { id: "u", authUserId: "a", email: "e", name: null },
    organization: { id: "o", name: "Ops" },
    role: "VIEWER",
  },
  adminId: "44444444-4444-4444-8444-444444444444",
  role: "REVIEWER",
  sessionId: "s",
};

async function forbidden() {
  const { AdminError } = await import("@/lib/admin/guard");
  return new AdminError(403, "forbidden");
}

function json(method: string, body: unknown = {}, headers: Record<string, string> = {}) {
  return new Request(`${ORIGIN}/x`, {
    method,
    headers: { origin: ORIGIN, "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.unstubAllEnvs();
  vi.stubEnv("NODE_ENV", "test");
  vi.stubEnv("ADMIN_REQUIRE_MFA", "false");
  vi.stubEnv("KENDRA_ALLOWED_ORIGINS", ORIGIN);
  m.requireAdmin.mockResolvedValue(ADMIN);
  m.rateLimit.mockResolvedValue(undefined);
  m.reviewKybDocument.mockResolvedValue({ kind: "NID_FRONT", status: "VERIFIED" });
  m.decideShop.mockResolvedValue({ status: "APPROVED" });
  m.requestShopChanges.mockResolvedValue({ rejectedKinds: ["NID_FRONT"] });
  m.kybQueue.mockResolvedValue({ items: [], nextCursor: null });
});

describe("queue", () => {
  it("requires kyb:read and returns the queue with no-store", async () => {
    const route = await import("@/app/api/admin/shops/route");
    const res = await route.GET(new Request(`${ORIGIN}/api/admin/shops?view=pending`));
    expect(res.status).toBe(200);
    expect(m.requireAdmin).toHaveBeenCalledWith("kyb:read", expect.any(Object));
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(m.kybQueue).toHaveBeenCalledWith(expect.objectContaining({ view: "pending" }), null);
  });

  it("unknown view → 400 and no query", async () => {
    const route = await import("@/app/api/admin/shops/route");
    const res = await route.GET(new Request(`${ORIGIN}/api/admin/shops?view=everything`));
    expect(res.status).toBe(400);
    expect(m.kybQueue).not.toHaveBeenCalled();
  });

  it("non-admin → 404 from the guard", async () => {
    const { AdminError } = await import("@/lib/admin/guard");
    m.requireAdmin.mockRejectedValue(new AdminError(404, "not_found"));
    const route = await import("@/app/api/admin/shops/route");
    const res = await route.GET(new Request(`${ORIGIN}/api/admin/shops`));
    expect(res.status).toBe(404);
  });
});

describe("review", () => {
  const url = `${ORIGIN}/api/admin/shops/${PROFILE}/documents/NID_FRONT/review`;
  const params = { params: Promise.resolve({ id: PROFILE, kind: "NID_FRONT" }) };

  it("requires kyb:review and forwards validated fields", async () => {
    const route = await import("@/app/api/admin/shops/[id]/documents/[kind]/review/route");
    const res = await route.POST(json("POST", { decision: "VERIFIED", note: "Clear and legible", expectedSha256: SHA }) as never, params);
    expect(res.status).toBe(200);
    expect(m.requireAdmin.mock.calls[0][0]).toBe("kyb:review");
    expect(m.reviewKybDocument.mock.calls[0][1]).toBe(PROFILE);
    expect(m.reviewKybDocument.mock.calls[0][2]).toBe("NID_FRONT");
    expect(m.reviewKybDocument.mock.calls[0][3]).toEqual({ decision: "VERIFIED", note: "Clear and legible", expectedSha256: SHA });
    void url;
  });

  it("a cross-site POST is rejected before the guard", async () => {
    const route = await import("@/app/api/admin/shops/[id]/documents/[kind]/review/route");
    const res = await route.POST(
      json("POST", { decision: "VERIFIED", note: "Clear and legible", expectedSha256: SHA }, { origin: "https://evil.example" }) as never,
      params,
    );
    expect(res.status).toBe(403);
    expect(m.requireAdmin).not.toHaveBeenCalled();
    expect(m.reviewKybDocument).not.toHaveBeenCalled();
  });

  it("a stale hash maps to 409 document_changed", async () => {
    const { AdminError } = await import("@/lib/admin/guard");
    m.reviewKybDocument.mockRejectedValue(new AdminError(409, "document_changed"));
    const route = await import("@/app/api/admin/shops/[id]/documents/[kind]/review/route");
    const res = await route.POST(json("POST", { decision: "VERIFIED", note: "Clear and legible", expectedSha256: SHA }) as never, params);
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe("document_changed");
  });

  it("reviewers who lack kyb:review get 403 from the guard", async () => {
    m.requireAdmin.mockRejectedValue(await forbidden());
    const route = await import("@/app/api/admin/shops/[id]/documents/[kind]/review/route");
    const res = await route.POST(json("POST", { decision: "VERIFIED", note: "Clear and legible", expectedSha256: SHA }) as never, params);
    expect(res.status).toBe(403);
    expect(m.reviewKybDocument).not.toHaveBeenCalled();
  });
});

describe("decisions", () => {
  const params = { params: Promise.resolve({ id: PROFILE }) };

  it("approve calls APPROVE; confirmReview calls CONFIRM_REVIEW", async () => {
    const route = await import("@/app/api/admin/shops/[id]/approve/route");
    await route.POST(json("POST", { reason: "All documents check out" }) as never, params);
    expect(m.decideShop.mock.calls[0][1]).toBe(PROFILE);
    expect(m.decideShop.mock.calls[0][2]).toBe("APPROVE");
    await route.POST(json("POST", { reason: "Confirmed after review", confirmReview: true }) as never, params);
    expect(m.decideShop.mock.calls[1][2]).toBe("CONFIRM_REVIEW");
  });

  it("reject uses decide permission and forwards reasonBn", async () => {
    const route = await import("@/app/api/admin/shops/[id]/reject/route");
    await route.POST(json("POST", { reason: "Licence belongs elsewhere", reasonBn: "লাইসেন্স অন্য দোকানের" }) as never, params);
    expect(m.requireAdmin.mock.calls[0][0]).toBe("kyb:decide");
    expect(m.decideShop.mock.calls[0][2]).toBe("REJECT");
    expect(m.decideShop.mock.calls[0][4]).toBe("লাইসেন্স অন্য দোকানের");
  });

  it("request-changes returns the rejected kinds", async () => {
    const route = await import("@/app/api/admin/shops/[id]/request-changes/route");
    const res = await route.POST(json("POST", { reason: "Please re-upload" }) as never, params);
    expect(await res.json()).toEqual({ rejectedKinds: ["NID_FRONT"] });
  });

  it("a non-JSON mutation is refused with 415 before any action", async () => {
    const route = await import("@/app/api/admin/shops/[id]/reject/route");
    const res = await route.POST(
      new Request(`${ORIGIN}/x`, { method: "POST", headers: { origin: ORIGIN, "content-type": "text/plain" }, body: "x" }) as never,
      params,
    );
    expect(res.status).toBe(415);
    expect(m.decideShop).not.toHaveBeenCalled();
  });

  it("malformed JSON → 400 invalid_input", async () => {
    const route = await import("@/app/api/admin/shops/[id]/reject/route");
    const res = await route.POST(
      new Request(`${ORIGIN}/x`, { method: "POST", headers: { origin: ORIGIN, "content-type": "application/json" }, body: "{bad" }) as never,
      params,
    );
    expect(res.status).toBe(400);
    expect(m.decideShop).not.toHaveBeenCalled();
  });
});

describe("document stream", () => {
  const params = { params: Promise.resolve({ id: PROFILE, kind: "NID_FRONT" }) };

  it("requires kyb:read_document and returns bytes with safe headers", async () => {
    m.viewKybDocument.mockResolvedValue({
      id: "d1",
      kind: "NID_FRONT",
      mimeType: "image/png",
      sizeBytes: 3,
      sha256: SHA,
      fileName: "x.png",
      data: Buffer.from([1, 2, 3]),
    });
    const route = await import("@/app/api/admin/shops/[id]/documents/[kind]/route");
    const res = await route.GET(new Request(`${ORIGIN}/x`) as never, params);
    expect(m.requireAdmin.mock.calls[0][0]).toBe("kyb:read_document");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/png");
    expect(res.headers.get("content-disposition")).toBe('inline; filename="nid_front.png"');
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("x-frame-options")).toBe("SAMEORIGIN");
    expect(res.headers.get("content-security-policy")).toContain("frame-ancestors 'self'");
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("x-document-sha256")).toBe(SHA);
    expect(Buffer.from(await res.arrayBuffer())).toEqual(Buffer.from([1, 2, 3]));
  });

  it("auditor (no kyb:read_document) → 403 and no bytes are read", async () => {
    m.requireAdmin.mockRejectedValue(await forbidden());
    const route = await import("@/app/api/admin/shops/[id]/documents/[kind]/route");
    const res = await route.GET(new Request(`${ORIGIN}/x`) as never, params);
    expect(res.status).toBe(403);
    expect(m.viewKybDocument).not.toHaveBeenCalled();
  });
});

describe("reveal", () => {
  const params = { params: Promise.resolve({ id: PROFILE }) };

  it("uses the reveal bucket and returns one field", async () => {
    m.revealPii.mockResolvedValue("1990123456789");
    const route = await import("@/app/api/admin/shops/[id]/reveal/route");
    const res = await route.POST(json("POST", { field: "nid", reason: "Verifying the NID photo" }) as never, params);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ field: "nid", value: "1990123456789" });
    expect(m.rateLimit).toHaveBeenCalledWith("reveal", ADMIN.adminId);
  });

  it("auditor cannot reveal", async () => {
    m.requireAdmin.mockRejectedValue(await forbidden());
    const route = await import("@/app/api/admin/shops/[id]/reveal/route");
    const res = await route.POST(json("POST", { field: "nid", reason: "Verifying the NID photo" }) as never, params);
    expect(res.status).toBe(403);
    expect(m.revealPii).not.toHaveBeenCalled();
  });
});
