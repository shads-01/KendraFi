import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Mocked seams only: these tests prove the guard's decision logic and error
// mapping. Real sessions/MFA are proven by the real-auth admin E2E (Task 12).
const m = vi.hoisted(() => ({
  getAuthContext: vi.fn(),
  getSession: vi.fn(),
  signOut: vi.fn(),
  getAal: vi.fn(),
  grantFindUnique: vi.fn(),
  activityFindUnique: vi.fn(),
  activityUpsert: vi.fn(),
  activityUpdateMany: vi.fn(),
  auditCreate: vi.fn(),
  executeRaw: vi.fn(),
  rpc: vi.fn(),
}));

vi.mock("@/lib/auth-context", () => ({
  getAuthContext: m.getAuthContext,
  createAuthServerClient: () => ({
    auth: {
      getSession: m.getSession,
      signOut: m.signOut,
      mfa: { getAuthenticatorAssuranceLevel: m.getAal },
    },
  }),
}));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    platformAdmin: { findUnique: m.grantFindUnique },
    adminSessionActivity: {
      findUnique: m.activityFindUnique,
      upsert: m.activityUpsert,
      updateMany: m.activityUpdateMany,
    },
    adminAuditLog: { create: m.auditCreate },
    $executeRaw: m.executeRaw,
  },
}));
vi.mock("@/lib/supabase-server", () => ({
  supabaseServer: { rpc: m.rpc },
  isSupabaseAdminConfigured: () => true,
}));
vi.mock("@/lib/zerotrust", () => ({ endUserIp: async () => "203.0.113.7" }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`REDIRECT:${url}`);
  },
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
}));

const AUTH_USER_ID = "11111111-1111-4111-8111-111111111111";
const PUBLIC_USER_ID = "22222222-2222-4222-8222-222222222222";
const ORG_ID = "33333333-3333-4333-8333-333333333333";
const ADMIN_ID = "44444444-4444-4444-8444-444444444444";
const SESSION_A = "55555555-5555-4555-8555-555555555555";
const SESSION_B = "66666666-6666-4666-8666-666666666666";

const AUTH = {
  user: { id: PUBLIC_USER_ID, authUserId: AUTH_USER_ID, email: "staff@ops.test", name: "Staff" },
  organization: { id: ORG_ID, name: "KendraFi Operations" },
  role: "VIEWER",
};

function b64url(value: object): string {
  return Buffer.from(JSON.stringify(value)).toString("base64url");
}
function jwt(payload: Record<string, unknown>): string {
  return `${b64url({ alg: "HS256", typ: "JWT" })}.${b64url(payload)}.signature`;
}
function sessionFor(payload: Record<string, unknown>) {
  return { data: { session: { access_token: jwt(payload) } }, error: null };
}

async function load() {
  vi.resetModules();
  return import("@/lib/admin/guard");
}

function minutesAgo(n: number): Date {
  return new Date(Date.now() - n * 60_000);
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.unstubAllEnvs();
  vi.stubEnv("NODE_ENV", "test");
  vi.stubEnv("ADMIN_REQUIRE_MFA", "false");
  m.getAuthContext.mockResolvedValue(AUTH);
  m.getSession.mockResolvedValue(sessionFor({ sub: AUTH_USER_ID, session_id: SESSION_A, aal: "aal1" }));
  m.getAal.mockResolvedValue({ data: { currentLevel: "aal1", nextLevel: "aal1" }, error: null });
  m.grantFindUnique.mockResolvedValue({ id: ADMIN_ID, role: "REVIEWER", disabledAt: null });
  m.activityFindUnique.mockResolvedValue({ adminId: ADMIN_ID, lastSeenAt: minutesAgo(5) });
  m.activityUpsert.mockResolvedValue({});
  m.activityUpdateMany.mockResolvedValue({ count: 1 });
  m.auditCreate.mockResolvedValue({});
  m.executeRaw.mockResolvedValue(1);
  m.signOut.mockResolvedValue({ error: null });
  m.rpc.mockResolvedValue({ data: { allowed: true, count: 1, retry_after: 0 }, error: null });
});

afterEach(() => {
  vi.unstubAllEnvs();
});

async function expectAdminError(p: Promise<unknown>, status: number, code: string) {
  const { AdminError } = await import("@/lib/admin/guard");
  const err = await p.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(AdminError);
  expect((err as InstanceType<typeof AdminError>).status).toBe(status);
  expect((err as InstanceType<typeof AdminError>).code).toBe(code);
}

describe("requireAdmin — identity resolution", () => {
  it("signed out / unresolvable user → 401 unauthenticated", async () => {
    m.getAuthContext.mockResolvedValue(null);
    const g = await load();
    await expectAdminError(g.requireAdmin("shop:read"), 401, "unauthenticated");
    expect(m.grantFindUnique).not.toHaveBeenCalled();
  });

  it("resolves getAuthContext exactly once", async () => {
    const g = await load();
    await g.requireAdmin("shop:read");
    expect(m.getAuthContext).toHaveBeenCalledTimes(1);
  });

  it("missing cookie session → 401", async () => {
    m.getSession.mockResolvedValue({ data: { session: null }, error: null });
    const g = await load();
    await expectAdminError(g.requireAdmin("shop:read"), 401, "unauthenticated");
  });

  it("missing JWT session_id → 401", async () => {
    m.getSession.mockResolvedValue(sessionFor({ sub: AUTH_USER_ID }));
    const g = await load();
    await expectAdminError(g.requireAdmin("shop:read"), 401, "unauthenticated");
  });

  it("non-UUID JWT session_id → 401", async () => {
    m.getSession.mockResolvedValue(sessionFor({ sub: AUTH_USER_ID, session_id: "not-a-uuid" }));
    const g = await load();
    await expectAdminError(g.requireAdmin("shop:read"), 401, "unauthenticated");
  });

  it("malformed access token → 401", async () => {
    m.getSession.mockResolvedValue({ data: { session: { access_token: "garbage" } }, error: null });
    const g = await load();
    await expectAdminError(g.requireAdmin("shop:read"), 401, "unauthenticated");
  });

  it("JWT sub not equal to the context authUserId → 401", async () => {
    m.getSession.mockResolvedValue(
      sessionFor({ sub: "99999999-9999-4999-8999-999999999999", session_id: SESSION_A }),
    );
    const g = await load();
    await expectAdminError(g.requireAdmin("shop:read"), 401, "unauthenticated");
    expect(m.grantFindUnique).not.toHaveBeenCalled();
  });
});

describe("requireAdmin — platform grant", () => {
  it("shop-only account (no grant) → 404 not_found", async () => {
    m.grantFindUnique.mockResolvedValue(null);
    const g = await load();
    await expectAdminError(g.requireAdmin("shop:read"), 404, "not_found");
  });

  it("looks the grant up by public users.id, never by the auth UUID", async () => {
    const g = await load();
    await g.requireAdmin("shop:read");
    expect(m.grantFindUnique.mock.calls[0][0].where).toEqual({ userId: PUBLIC_USER_ID });
  });

  it("disabled grant → 404 not_found", async () => {
    m.grantFindUnique.mockResolvedValue({ id: ADMIN_ID, role: "SUPER_ADMIN", disabledAt: new Date() });
    const g = await load();
    await expectAdminError(g.requireAdmin("shop:read"), 404, "not_found");
  });

  it("unknown stored role → 404 not_found (fail closed)", async () => {
    m.grantFindUnique.mockResolvedValue({ id: ADMIN_ID, role: "OWNER", disabledAt: null });
    const g = await load();
    await expectAdminError(g.requireAdmin("shop:read"), 404, "not_found");
  });

  it("non-admin denial writes one ADMIN_ACCESS_DENIED row with admin_id null and the public user_id", async () => {
    m.grantFindUnique.mockResolvedValue(null);
    const g = await load();
    await expectAdminError(g.requireAdmin("shop:read"), 404, "not_found");
    expect(m.auditCreate).toHaveBeenCalledTimes(1);
    const data = m.auditCreate.mock.calls[0][0].data;
    expect(data).toMatchObject({ action: "ADMIN_ACCESS_DENIED", adminId: null, userId: PUBLIC_USER_ID });
    expect(JSON.stringify(data)).not.toContain(AUTH.user.email);
  });

  it("denied-access logging is throttled to once per user per minute", async () => {
    m.grantFindUnique.mockResolvedValue(null);
    m.rpc.mockResolvedValue({ data: { allowed: false, count: 1, retry_after: 42 }, error: null });
    const g = await load();
    await expectAdminError(g.requireAdmin("shop:read"), 404, "not_found");
    expect(m.auditCreate).not.toHaveBeenCalled();
    const [fn, args] = m.rpc.mock.calls[0];
    expect(fn).toBe("check_rate_limit_atomic");
    expect(args).toEqual({ p_scope_key: `admin:denied:${PUBLIC_USER_ID}`, p_limit: 1, p_window_seconds: 60 });
  });

  it("a failing denial log never turns the 404 into anything else", async () => {
    m.grantFindUnique.mockResolvedValue(null);
    m.auditCreate.mockRejectedValue(new Error("db down"));
    const g = await load();
    await expectAdminError(g.requireAdmin("shop:read"), 404, "not_found");
  });
});

describe("requireAdmin — authorization", () => {
  it("wrong role for the action → 403 forbidden", async () => {
    // REVIEWER lacks ledger:read per the matrix.
    const g = await load();
    await expectAdminError(g.requireAdmin("ledger:read"), 403, "forbidden");
  });

  it("valid admin returns the full context, never flattening auth identity", async () => {
    const g = await load();
    const ctx = await g.requireAdmin("kyb:review");
    expect(ctx).toEqual({ auth: AUTH, adminId: ADMIN_ID, role: "REVIEWER", sessionId: SESSION_A });
    expect(ctx.auth.user.authUserId).toBe(AUTH_USER_ID);
    expect(ctx.auth.organization.id).toBe(ORG_ID);
  });
});

describe("requireAdmin — per-session idle", () => {
  it("first valid use of a session creates its activity row", async () => {
    m.activityFindUnique.mockResolvedValue(null);
    const g = await load();
    await g.requireAdmin("shop:read");
    expect(m.activityUpsert).toHaveBeenCalledTimes(1);
    const arg = m.activityUpsert.mock.calls[0][0];
    expect(arg.where).toEqual({ sessionId: SESSION_A });
    expect(arg.create).toMatchObject({ sessionId: SESSION_A, adminId: ADMIN_ID });
  });

  it("activity under 30 minutes is accepted", async () => {
    m.activityFindUnique.mockResolvedValue({ adminId: ADMIN_ID, lastSeenAt: minutesAgo(29) });
    const g = await load();
    await expect(g.requireAdmin("shop:read")).resolves.toMatchObject({ sessionId: SESSION_A });
  });

  it("activity older than 30 minutes → 401 session_idle and revokes only this session", async () => {
    m.activityFindUnique.mockResolvedValue({ adminId: ADMIN_ID, lastSeenAt: minutesAgo(31) });
    const g = await load();
    await expectAdminError(g.requireAdmin("shop:read"), 401, "session_idle");
    expect(m.signOut).toHaveBeenCalledWith({ scope: "local" });
    expect(m.activityUpdateMany).not.toHaveBeenCalled();
  });

  it("idle state is per session: an idle session A does not affect fresh session B", async () => {
    m.activityFindUnique.mockImplementation(async ({ where }: { where: { sessionId: string } }) =>
      where.sessionId === SESSION_A
        ? { adminId: ADMIN_ID, lastSeenAt: minutesAgo(45) }
        : { adminId: ADMIN_ID, lastSeenAt: minutesAgo(2) },
    );
    const g = await load();
    await expectAdminError(g.requireAdmin("shop:read"), 401, "session_idle");
    m.getSession.mockResolvedValue(sessionFor({ sub: AUTH_USER_ID, session_id: SESSION_B }));
    await expect(g.requireAdmin("shop:read")).resolves.toMatchObject({ sessionId: SESSION_B });
    // Touching B never writes A.
    for (const call of m.activityUpdateMany.mock.calls) {
      expect(call[0].where.sessionId).toBe(SESSION_B);
    }
  });

  it("touches within one minute do not write", async () => {
    m.activityFindUnique.mockResolvedValue({ adminId: ADMIN_ID, lastSeenAt: new Date(Date.now() - 20_000) });
    const g = await load();
    await g.requireAdmin("shop:read");
    await g.requireAdmin("shop:read");
    expect(m.activityUpdateMany).not.toHaveBeenCalled();
    expect(m.activityUpsert).not.toHaveBeenCalled();
  });

  it("a touch after one minute is a guarded update (no write when another request already touched)", async () => {
    m.activityFindUnique.mockResolvedValue({ adminId: ADMIN_ID, lastSeenAt: minutesAgo(3) });
    const g = await load();
    await g.requireAdmin("shop:read");
    expect(m.activityUpdateMany).toHaveBeenCalledTimes(1);
    const arg = m.activityUpdateMany.mock.calls[0][0];
    expect(arg.where.sessionId).toBe(SESSION_A);
    expect(arg.where.lastSeenAt.lt).toBeInstanceOf(Date);
  });

  it("a concurrent first touch (P2002 on upsert) is tolerated", async () => {
    m.activityFindUnique.mockResolvedValue(null);
    m.activityUpsert.mockRejectedValue(Object.assign(new Error("unique"), { code: "P2002" }));
    const g = await load();
    await expect(g.requireAdmin("shop:read")).resolves.toMatchObject({ sessionId: SESSION_A });
  });

  it("other upsert failures propagate", async () => {
    m.activityFindUnique.mockResolvedValue(null);
    m.activityUpsert.mockRejectedValue(new Error("db down"));
    const g = await load();
    await expect(g.requireAdmin("shop:read")).rejects.toThrow("db down");
  });

  it("the touch guard compares against exactly now − 60s", async () => {
    vi.useFakeTimers();
    try {
      const now = new Date("2026-12-15T12:00:00.000Z");
      vi.setSystemTime(now);
      m.activityFindUnique.mockResolvedValue({ adminId: ADMIN_ID, lastSeenAt: new Date(now.getTime() - 60_000) });
      const g = await load();
      await g.requireAdmin("shop:read");
      const arg = m.activityUpdateMany.mock.calls[0][0];
      expect(arg.where.lastSeenAt.lt.getTime()).toBe(now.getTime() - 60_000);
      expect(arg.data.lastSeenAt.getTime()).toBe(now.getTime());
      m.activityUpdateMany.mockClear();
      m.activityFindUnique.mockResolvedValue({ adminId: ADMIN_ID, lastSeenAt: new Date(now.getTime() - 59_999) });
      await g.requireAdmin("shop:read");
      expect(m.activityUpdateMany).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("exactly 30 minutes idle is still accepted; one millisecond more is idle", async () => {
    vi.useFakeTimers();
    try {
      const now = new Date("2026-12-15T12:00:00.000Z");
      vi.setSystemTime(now);
      m.activityFindUnique.mockResolvedValue({ adminId: ADMIN_ID, lastSeenAt: new Date(now.getTime() - 30 * 60_000) });
      const g = await load();
      await expect(g.requireAdmin("shop:read")).resolves.toBeTruthy();
      m.activityFindUnique.mockResolvedValue({ adminId: ADMIN_ID, lastSeenAt: new Date(now.getTime() - 30 * 60_000 - 1) });
      await expectAdminError(g.requireAdmin("shop:read"), 401, "session_idle");
    } finally {
      vi.useRealTimers();
    }
  });

  it("a session row owned by another admin grant → 401", async () => {
    m.activityFindUnique.mockResolvedValue({
      adminId: "77777777-7777-4777-8777-777777777777",
      lastSeenAt: minutesAgo(1),
    });
    const g = await load();
    await expectAdminError(g.requireAdmin("shop:read"), 401, "unauthenticated");
  });
});

describe("disableAdminSessions", () => {
  it("revokes every Auth session by authUserId, never the public user id", async () => {
    const g = await load();
    await g.disableAdminSessions(AUTH_USER_ID);
    expect(m.executeRaw).toHaveBeenCalledTimes(1);
    const call = m.executeRaw.mock.calls[0];
    const sql = (call[0] as TemplateStringsArray).join("?");
    expect(sql).toMatch(/DELETE FROM auth\.sessions WHERE user_id = \?::uuid/);
    expect(call.slice(1)).toEqual([AUTH_USER_ID]);
    expect(call.slice(1)).not.toContain(PUBLIC_USER_ID);
  });

  it("rejects a non-UUID auth id without touching the database", async () => {
    const g = await load();
    await expect(g.disableAdminSessions("not-a-uuid")).rejects.toThrow();
    expect(m.executeRaw).not.toHaveBeenCalled();
  });

  it("a disabled grant is denied immediately on the next request", async () => {
    const g = await load();
    await expect(g.requireAdmin("shop:read")).resolves.toBeTruthy();
    m.grantFindUnique.mockResolvedValue({ id: ADMIN_ID, role: "REVIEWER", disabledAt: new Date() });
    await expectAdminError(g.requireAdmin("shop:read"), 404, "not_found");
  });
});

describe("getAdminContext", () => {
  it("returns null instead of throwing for non-admins", async () => {
    m.grantFindUnique.mockResolvedValue(null);
    const g = await load();
    await expect(g.getAdminContext()).resolves.toBeNull();
  });

  it("never writes ADMIN_ACCESS_DENIED rows (probing is not an access attempt)", async () => {
    m.grantFindUnique.mockResolvedValue(null);
    const g = await load();
    await g.getAdminContext();
    m.grantFindUnique.mockResolvedValue({ id: ADMIN_ID, role: "REVIEWER", disabledAt: null });
    await g.getAdminContext("ledger:read");
    expect(m.auditCreate).not.toHaveBeenCalled();
  });

  it("returns the context for an active admin", async () => {
    const g = await load();
    await expect(g.getAdminContext()).resolves.toMatchObject({ adminId: ADMIN_ID, role: "REVIEWER" });
  });
});

describe("requireAdminPage", () => {
  it("401 redirects to /login with a next path", async () => {
    m.getAuthContext.mockResolvedValue(null);
    const g = await load();
    await expect(g.requireAdminPage("shop:read", "/admin/kyb")).rejects.toThrow(
      "REDIRECT:/login?next=%2Fadmin%2Fkyb",
    );
  });

  it("non-admin gets notFound()", async () => {
    m.grantFindUnique.mockResolvedValue(null);
    const g = await load();
    await expect(g.requireAdminPage("shop:read")).rejects.toThrow("NOT_FOUND");
  });

  it("wrong role is sent back to the overview with a denied flag", async () => {
    const g = await load();
    await expect(g.requireAdminPage("ledger:read")).rejects.toThrow("REDIRECT:/admin?denied=1");
  });

  it("rejects a non-admin `next` path", async () => {
    m.getAuthContext.mockResolvedValue(null);
    const g = await load();
    await expect(g.requireAdminPage("shop:read", "//evil.example/admin")).rejects.toThrow(
      "REDIRECT:/login?next=%2Fadmin",
    );
  });
});

describe("adminErrorResponse", () => {
  it("maps AdminError to its status and code with request id and no-store", async () => {
    const g = await load();
    const res = g.adminErrorResponse(new g.AdminError(404, "not_found"), "req-123");
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "not_found", requestId: "req-123" });
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("x-request-id")).toBe("req-123");
  });

  it("429 carries Retry-After", async () => {
    const g = await load();
    const res = g.adminErrorResponse(new g.AdminError(429, "rate_limited", 17), "req-9");
    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toBe("17");
    expect(await res.json()).toEqual({ error: "rate_limited", requestId: "req-9", retryAfterSeconds: 17 });
  });

  it("unknown errors become a generic 500 without leaking the message", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const g = await load();
    const res = g.adminErrorResponse(new Error("secret connection string postgres://x"), "req-1");
    expect(res.status).toBe(500);
    const body = await res.json();
    expect(body).toEqual({ error: "internal_error", requestId: "req-1" });
    expect(JSON.stringify(spy.mock.calls)).not.toContain("postgres://x");
    spy.mockRestore();
  });
});
