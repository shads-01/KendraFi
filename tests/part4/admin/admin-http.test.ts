import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextResponse } from "next/server";

// Mocked auth/DB seams: proves the request wrapper's ordering and mappings.
const m = vi.hoisted(() => ({
  getAuthContext: vi.fn(),
  getSession: vi.fn(),
  getAal: vi.fn(),
  grantFindUnique: vi.fn(),
  activityFindUnique: vi.fn(),
  auditCreate: vi.fn(),
  rpc: vi.fn(),
}));

vi.mock("@/lib/auth-context", () => ({
  getAuthContext: m.getAuthContext,
  createAuthServerClient: () => ({
    auth: { getSession: m.getSession, signOut: vi.fn(), mfa: { getAuthenticatorAssuranceLevel: m.getAal } },
  }),
}));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    platformAdmin: { findUnique: m.grantFindUnique },
    adminSessionActivity: { findUnique: m.activityFindUnique, upsert: vi.fn(), updateMany: vi.fn() },
    adminAuditLog: { create: m.auditCreate },
  },
}));
vi.mock("@/lib/supabase-server", () => ({ supabaseServer: { rpc: m.rpc }, isSupabaseAdminConfigured: () => true }));
vi.mock("@/lib/zerotrust", () => ({ endUserIp: async () => undefined }));
vi.mock("next/navigation", () => ({ redirect: vi.fn(), notFound: vi.fn() }));

const ORIGIN = "http://localhost:3000";
const AUTH_USER_ID = "11111111-1111-4111-8111-111111111111";
const ADMIN_ID = "44444444-4444-4444-8444-444444444444";
const AUTH = {
  user: { id: "22222222-2222-4222-8222-222222222222", authUserId: AUTH_USER_ID, email: "s@ops.test", name: "S" },
  organization: { id: "33333333-3333-4333-8333-333333333333", name: "Ops" },
  role: "VIEWER",
};
const enc = (v: object) => Buffer.from(JSON.stringify(v)).toString("base64url");
const TOKEN = `${enc({})}.${enc({ sub: AUTH_USER_ID, session_id: "55555555-5555-4555-8555-555555555555" })}.s`;

async function http() {
  vi.resetModules();
  return import("@/lib/admin/http");
}

function req(method: string, headers: Record<string, string> = {}, body?: string) {
  return new Request(`${ORIGIN}/api/admin/x`, { method, headers, body });
}
const jsonPost = (h: Record<string, string> = {}) =>
  req("POST", { origin: ORIGIN, "content-type": "application/json", ...h }, "{}");

beforeEach(() => {
  vi.clearAllMocks();
  vi.unstubAllEnvs();
  vi.stubEnv("NODE_ENV", "test");
  vi.stubEnv("ADMIN_REQUIRE_MFA", "false");
  vi.stubEnv("KENDRA_ALLOWED_ORIGINS", `${ORIGIN},https://kendrafi.example`);
  m.getAuthContext.mockResolvedValue(AUTH);
  m.getSession.mockResolvedValue({ data: { session: { access_token: TOKEN } }, error: null });
  m.grantFindUnique.mockResolvedValue({ id: ADMIN_ID, role: "SUPPORT", disabledAt: null });
  m.activityFindUnique.mockResolvedValue({ adminId: ADMIN_ID, lastSeenAt: new Date() });
  m.rpc.mockResolvedValue({ data: { allowed: true, count: 1, retry_after: 0 }, error: null });
});
afterEach(() => vi.unstubAllEnvs());

describe("withAdminRoute — auth mapping", () => {
  it("401 when signed out", async () => {
    m.getAuthContext.mockResolvedValue(null);
    const { withAdminRoute } = await http();
    const handler = vi.fn();
    const res = await withAdminRoute(req("GET"), "shop:read", handler);
    expect(res.status).toBe(401);
    expect(handler).not.toHaveBeenCalled();
  });

  it("404 for a non-admin", async () => {
    m.grantFindUnique.mockResolvedValue(null);
    const { withAdminRoute } = await http();
    expect((await withAdminRoute(req("GET"), "shop:read", vi.fn())).status).toBe(404);
  });

  it("403 for a role lacking the action", async () => {
    const { withAdminRoute } = await http();
    const res = await withAdminRoute(req("GET"), "kyb:review", vi.fn());
    expect(res.status).toBe(403);
    expect((await res.json()).error).toBe("forbidden");
  });

  it("429 with Retry-After when rate limited", async () => {
    m.rpc.mockResolvedValue({ data: { allowed: false, count: 120, retry_after: 12 }, error: null });
    const { withAdminRoute } = await http();
    const handler = vi.fn();
    const res = await withAdminRoute(req("GET"), "shop:read", handler);
    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toBe("12");
    expect(handler).not.toHaveBeenCalled();
  });
});

describe("withAdminRoute — CSRF and content type", () => {
  for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
    it(`${method} without Origin → 403 bad_origin before auth or handler`, async () => {
      const { withAdminRoute } = await http();
      const handler = vi.fn();
      const res = await withAdminRoute(req(method, { "content-type": "application/json" }, "{}"), "shop:read", handler);
      expect(res.status).toBe(403);
      expect((await res.json()).error).toBe("bad_origin");
      expect(handler).not.toHaveBeenCalled();
      expect(m.getAuthContext).not.toHaveBeenCalled();
    });

    it(`${method} with a foreign Origin → 403`, async () => {
      const { withAdminRoute } = await http();
      const res = await withAdminRoute(
        req(method, { origin: "https://kendrafi.example.evil.com", "content-type": "application/json" }, "{}"),
        "shop:read",
        vi.fn(),
      );
      expect(res.status).toBe(403);
    });
  }

  it("second configured origin is accepted", async () => {
    const { withAdminRoute } = await http();
    const res = await withAdminRoute(jsonPost({ origin: "https://kendrafi.example" }), "shop:suspend", async () => ({ ok: 1 }));
    expect(res.status).toBe(200);
  });

  it("GET needs no Origin", async () => {
    const { withAdminRoute } = await http();
    expect((await withAdminRoute(req("GET"), "shop:read", async () => ({ ok: true }))).status).toBe(200);
  });

  it("mutation without JSON content type → 415", async () => {
    const { withAdminRoute } = await http();
    const handler = vi.fn();
    const res = await withAdminRoute(req("POST", { origin: ORIGIN, "content-type": "text/plain" }, "x"), "shop:suspend", handler);
    expect(res.status).toBe(415);
    expect(handler).not.toHaveBeenCalled();
  });

  it("readJson rejects malformed and non-object bodies with 400", async () => {
    const { withAdminRoute, readJson } = await http();
    for (const body of ["{oops", "[1,2]", "null", "\"str\""]) {
      const r = req("POST", { origin: ORIGIN, "content-type": "application/json" }, body);
      const res = await withAdminRoute(r, "shop:suspend", async () => readJson(r));
      expect(res.status, body).toBe(400);
      expect((await res.json()).error).toBe("invalid_input");
    }
  });
});

describe("withAdminRoute — rate-limit buckets", () => {
  const scope = () => m.rpc.mock.calls.map((c) => c[1]);

  it("reads use 120/min", async () => {
    const { withAdminRoute } = await http();
    await withAdminRoute(req("GET"), "shop:read", async () => ({}));
    expect(scope()).toContainEqual({ p_scope_key: `admin:read:${ADMIN_ID}`, p_limit: 120, p_window_seconds: 60 });
  });

  it("mutations use 30/min", async () => {
    const { withAdminRoute } = await http();
    await withAdminRoute(jsonPost(), "shop:suspend", async () => ({}));
    expect(scope()).toContainEqual({ p_scope_key: `admin:mutation:${ADMIN_ID}`, p_limit: 30, p_window_seconds: 60 });
  });

  it("reveals use 5/min", async () => {
    const { withAdminRoute } = await http();
    await withAdminRoute(jsonPost(), "pii:reveal", async () => ({}), { bucket: "reveal" });
    expect(scope()).toContainEqual({ p_scope_key: `admin:reveal:${ADMIN_ID}`, p_limit: 5, p_window_seconds: 60 });
  });

  it("MFA attempts use 5/min", async () => {
    const { withAdminRoute } = await http();
    await withAdminRoute(jsonPost(), "mfa:manage", async () => ({}), { bucket: "mfa", allowAal1: true });
    expect(scope()).toContainEqual({ p_scope_key: `admin:mfa:${ADMIN_ID}`, p_limit: 5, p_window_seconds: 60 });
  });
});

describe("withAdminRoute — responses", () => {
  it("wraps plain results as JSON with no-store and a request id", async () => {
    const { withAdminRoute } = await http();
    const res = await withAdminRoute(req("GET"), "shop:read", async () => ({ hello: "world" }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ hello: "world" });
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("x-request-id")).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("adds no-store and request id to a handler's own NextResponse", async () => {
    const { withAdminRoute } = await http();
    const res = await withAdminRoute(req("GET"), "shop:read", async () => new NextResponse("bytes", { status: 200 }));
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("x-request-id")).toBeTruthy();
  });

  it("reuses a valid incoming x-request-id and replaces an unsafe one", async () => {
    const { withAdminRoute } = await http();
    const good = "abcdefab-cdef-4abc-8def-abcdefabcdef";
    const r1 = await withAdminRoute(req("GET", { "x-request-id": good }), "shop:read", async (_c, id) => ({ id }));
    expect(r1.headers.get("x-request-id")).toBe(good);
    expect((await r1.json()).id).toBe(good);
    const r2 = await withAdminRoute(req("GET", { "x-request-id": "<script>x</script>" }), "shop:read", async () => ({}));
    expect(r2.headers.get("x-request-id")).not.toContain("script");
  });

  it("maps handler AdminErrors (409) to the JSON error shape", async () => {
    const { withAdminRoute } = await http();
    const { AdminError } = await import("@/lib/admin/guard");
    const res = await withAdminRoute(jsonPost(), "shop:suspend", async () => {
      throw new AdminError(409, "already_decided");
    });
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.error).toBe("already_decided");
    expect(body.requestId).toBe(res.headers.get("x-request-id"));
    expect(res.headers.get("cache-control")).toBe("no-store");
  });

  it("unexpected handler errors become 500 internal_error", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { withAdminRoute } = await http();
    const res = await withAdminRoute(req("GET"), "shop:read", async () => {
      throw new Error("boom");
    });
    expect(res.status).toBe(500);
    expect((await res.json()).error).toBe("internal_error");
  });
});

describe("requestMeta", () => {
  it("captures request id, first forwarded hop and a bounded user agent", async () => {
    const { requestMeta } = await http();
    const meta = requestMeta(
      req("GET", { "x-forwarded-for": "198.51.100.4, 10.0.0.1", "user-agent": "U".repeat(2000) }),
      "rid",
    );
    expect(meta.requestId).toBe("rid");
    expect(meta.ip).toBe("198.51.100.4");
    expect(meta.userAgent).toHaveLength(512);
  });

  it("nulls when headers are absent", async () => {
    const { requestMeta } = await http();
    expect(requestMeta(req("GET"), "rid")).toEqual({ requestId: "rid", ip: null, userAgent: null });
  });
});
