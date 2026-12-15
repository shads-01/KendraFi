import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Mocked Supabase MFA seam: proves the gate, the route's input handling, rate
// limit and secret hygiene. Real TOTP enrollment is exercised by Task 12 E2E.
const m = vi.hoisted(() => ({
  getAuthContext: vi.fn(),
  getSession: vi.fn(),
  signOut: vi.fn(),
  getAal: vi.fn(),
  enroll: vi.fn(),
  challenge: vi.fn(),
  verify: vi.fn(),
  listFactors: vi.fn(),
  grantFindUnique: vi.fn(),
  activityFindUnique: vi.fn(),
  activityUpsert: vi.fn(),
  activityUpdateMany: vi.fn(),
  auditCreate: vi.fn(),
  rpc: vi.fn(),
}));

vi.mock("@/lib/auth-context", () => ({
  getAuthContext: m.getAuthContext,
  createAuthServerClient: () => ({
    auth: {
      getSession: m.getSession,
      signOut: m.signOut,
      mfa: {
        getAuthenticatorAssuranceLevel: m.getAal,
        enroll: m.enroll,
        challenge: m.challenge,
        verify: m.verify,
        listFactors: m.listFactors,
      },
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
    $executeRaw: vi.fn(),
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
const ADMIN_ID = "44444444-4444-4444-8444-444444444444";
const SESSION_A = "55555555-5555-4555-8555-555555555555";
const FACTOR_ID = "88888888-8888-4888-8888-888888888888";
const CHALLENGE_ID = "99999999-9999-4999-8999-999999999999";
const TOTP_SECRET = "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP";
const ORIGIN = "http://localhost:3000";

const AUTH = {
  user: { id: PUBLIC_USER_ID, authUserId: AUTH_USER_ID, email: "staff@ops.test", name: "Staff" },
  organization: { id: "33333333-3333-4333-8333-333333333333", name: "KendraFi Operations" },
  role: "VIEWER",
};

function token(payload: Record<string, unknown>) {
  const enc = (v: object) => Buffer.from(JSON.stringify(v)).toString("base64url");
  return `${enc({ alg: "HS256" })}.${enc(payload)}.sig`;
}

function setAal(level: "aal1" | "aal2") {
  m.getSession.mockResolvedValue({
    data: { session: { access_token: token({ sub: AUTH_USER_ID, session_id: SESSION_A, aal: level }) } },
    error: null,
  });
  m.getAal.mockResolvedValue({ data: { currentLevel: level, nextLevel: "aal2" }, error: null });
}

async function guard() {
  vi.resetModules();
  return import("@/lib/admin/guard");
}
async function route() {
  vi.resetModules();
  return import("@/app/api/admin/mfa/route");
}

function post(body: unknown, headers: Record<string, string> = {}) {
  return new Request(`${ORIGIN}/api/admin/mfa`, {
    method: "POST",
    headers: { origin: ORIGIN, "content-type": "application/json", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.unstubAllEnvs();
  vi.stubEnv("NODE_ENV", "test");
  vi.stubEnv("ADMIN_REQUIRE_MFA", "false");
  vi.stubEnv("KENDRA_ALLOWED_ORIGINS", ORIGIN);
  m.getAuthContext.mockResolvedValue(AUTH);
  setAal("aal1");
  m.grantFindUnique.mockResolvedValue({ id: ADMIN_ID, role: "REVIEWER", disabledAt: null });
  m.activityFindUnique.mockResolvedValue({ adminId: ADMIN_ID, lastSeenAt: new Date(Date.now() - 10_000) });
  m.rpc.mockResolvedValue({ data: { allowed: true, count: 1, retry_after: 0 }, error: null });
  m.enroll.mockResolvedValue({
    data: {
      id: FACTOR_ID,
      type: "totp",
      totp: { qr_code: "data:image/svg+xml;utf-8,<svg/>", secret: TOTP_SECRET, uri: `otpauth://totp/x?secret=${TOTP_SECRET}` },
    },
    error: null,
  });
  m.challenge.mockResolvedValue({ data: { id: CHALLENGE_ID, type: "totp", expires_at: 0 }, error: null });
  m.verify.mockResolvedValue({ data: { access_token: "new" }, error: null });
  m.listFactors.mockResolvedValue({
    data: { all: [{ id: FACTOR_ID, factor_type: "totp", status: "unverified", friendly_name: "phone" }], totp: [] },
    error: null,
  });
});

afterEach(() => vi.unstubAllEnvs());

describe("MFA gate on admin surfaces", () => {
  it("ADMIN_REQUIRE_MFA=false accepts AAL1 outside production", async () => {
    const g = await guard();
    await expect(g.requireAdmin("shop:read")).resolves.toMatchObject({ adminId: ADMIN_ID });
  });

  it("ADMIN_REQUIRE_MFA=true outside production → 403 mfa_required at AAL1", async () => {
    vi.stubEnv("ADMIN_REQUIRE_MFA", "true");
    const g = await guard();
    const err = await g.requireAdmin("shop:read").catch((e) => e);
    expect(err).toMatchObject({ status: 403, code: "mfa_required" });
  });

  it("NODE_ENV unset or staging requires AAL2 even without the variable (fail closed)", async () => {
    for (const env of ["", "staging"]) {
      vi.stubEnv("NODE_ENV", env);
      vi.stubEnv("ADMIN_REQUIRE_MFA", "false");
      const g = await guard();
      expect(await g.requireAdmin("shop:read").catch((e) => e)).toMatchObject({ status: 403, code: "mfa_required" });
    }
  });

  it("development without an explicit opt-out requires AAL2", async () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("ADMIN_REQUIRE_MFA", "");
    const g = await guard();
    expect(await g.requireAdmin("shop:read").catch((e) => e)).toMatchObject({ code: "mfa_required" });
  });

  it("requireAdminPage with allowAal1 renders the MFA page at AAL1 instead of looping", async () => {
    vi.stubEnv("NODE_ENV", "production");
    const g = await guard();
    await expect(g.requireAdminPage("mfa:manage", "/admin/mfa", { allowAal1: true })).resolves.toMatchObject({
      adminId: ADMIN_ID,
    });
  });

  it("production ignores ADMIN_REQUIRE_MFA=false and requires AAL2", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("ADMIN_REQUIRE_MFA", "false");
    const g = await guard();
    const err = await g.requireAdmin("shop:read").catch((e) => e);
    expect(err).toMatchObject({ status: 403, code: "mfa_required" });
  });

  it("production page access at AAL1 redirects to /admin/mfa", async () => {
    vi.stubEnv("NODE_ENV", "production");
    const g = await guard();
    await expect(g.requireAdminPage("shop:read")).rejects.toThrow("REDIRECT:/admin/mfa");
  });

  it("AAL2 admin is admitted in production", async () => {
    vi.stubEnv("NODE_ENV", "production");
    setAal("aal2");
    const g = await guard();
    await expect(g.requireAdmin("shop:read")).resolves.toMatchObject({ adminId: ADMIN_ID });
  });

  it("allowAal1 admits the MFA flow itself at AAL1 in production", async () => {
    vi.stubEnv("NODE_ENV", "production");
    const g = await guard();
    await expect(g.requireAdmin("mfa:manage", { allowAal1: true })).resolves.toMatchObject({
      adminId: ADMIN_ID,
    });
  });

  it("an AAL lookup error fails closed", async () => {
    vi.stubEnv("NODE_ENV", "production");
    m.getAal.mockResolvedValue({ data: null, error: new Error("boom") });
    const g = await guard();
    const err = await g.requireAdmin("shop:read").catch((e) => e);
    expect(err).toMatchObject({ status: 403, code: "mfa_required" });
  });
});

describe("/api/admin/mfa", () => {
  beforeEach(() => vi.stubEnv("NODE_ENV", "production"));

  it("unauthenticated → 401", async () => {
    m.getAuthContext.mockResolvedValue(null);
    const r = await route();
    expect((await r.POST(post({ action: "enroll" }))).status).toBe(401);
    expect((await r.GET(new Request(`${ORIGIN}/api/admin/mfa`))).status).toBe(401);
  });

  it("non-admin → 404", async () => {
    m.grantFindUnique.mockResolvedValue(null);
    const r = await route();
    expect((await r.POST(post({ action: "enroll" }))).status).toBe(404);
    expect((await r.GET(new Request(`${ORIGIN}/api/admin/mfa`))).status).toBe(404);
  });

  it("GET status reports the assurance level and factor ids without secrets", async () => {
    const r = await route();
    const res = await r.GET(new Request(`${ORIGIN}/api/admin/mfa`));
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const body = await res.json();
    expect(body).toEqual({
      currentLevel: "aal1",
      nextLevel: "aal2",
      factors: [{ id: FACTOR_ID, type: "totp", status: "unverified", name: "phone" }],
    });
  });

  it("enroll at AAL1 returns the factor id and QR code but never the TOTP secret or otpauth URI", async () => {
    const logs = [vi.spyOn(console, "log"), vi.spyOn(console, "error"), vi.spyOn(console, "warn"), vi.spyOn(console, "info")];
    logs.forEach((s) => s.mockImplementation(() => {}));
    const r = await route();
    const res = await r.POST(post({ action: "enroll" }));
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).not.toContain(TOTP_SECRET);
    expect(text).not.toContain("otpauth://");
    expect(JSON.parse(text)).toEqual({ factorId: FACTOR_ID, qrCode: "data:image/svg+xml;utf-8,<svg/>" });
    expect(m.enroll).toHaveBeenCalledWith({ factorType: "totp" });
    for (const s of logs) expect(JSON.stringify(s.mock.calls)).not.toContain(TOTP_SECRET);
    logs.forEach((s) => s.mockRestore());
  });

  it("enroll writes nothing to application tables except session activity", async () => {
    const r = await route();
    await r.POST(post({ action: "enroll" }));
    expect(m.auditCreate).not.toHaveBeenCalled();
    for (const call of m.activityUpsert.mock.calls) expect(JSON.stringify(call)).not.toContain(TOTP_SECRET);
  });

  it("enroll is refused at AAL1 when a verified factor already exists", async () => {
    m.listFactors.mockResolvedValue({
      data: { all: [{ id: FACTOR_ID, factor_type: "totp", status: "verified", friendly_name: "phone" }], totp: [] },
      error: null,
    });
    const r = await route();
    const res = await r.POST(post({ action: "enroll" }));
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe("mfa_already_enrolled");
    expect(m.enroll).not.toHaveBeenCalled();
  });

  it("enroll/challenge use the mutation bucket so a mistyped code cannot block enrollment", async () => {
    const r = await route();
    await r.POST(post({ action: "challenge", factorId: FACTOR_ID }));
    expect(m.rpc).toHaveBeenCalledWith("check_rate_limit_atomic", {
      p_scope_key: `admin:mutation:${ADMIN_ID}`,
      p_limit: 30,
      p_window_seconds: 60,
    });
  });

  it("challenge returns the challenge id", async () => {
    const r = await route();
    const res = await r.POST(post({ action: "challenge", factorId: FACTOR_ID }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ challengeId: CHALLENGE_ID });
    expect(m.challenge).toHaveBeenCalledWith({ factorId: FACTOR_ID });
  });

  it("verify passes the code through the cookie client and reports success", async () => {
    const r = await route();
    const res = await r.POST(post({ action: "verify", factorId: FACTOR_ID, challengeId: CHALLENGE_ID, code: "123456" }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(m.verify).toHaveBeenCalledWith({ factorId: FACTOR_ID, challengeId: CHALLENGE_ID, code: "123456" });
  });

  it("a wrong code is a 400 with no upstream detail", async () => {
    m.verify.mockResolvedValue({ data: null, error: { message: "Invalid TOTP code entered", code: "mfa_verification_failed" } });
    const r = await route();
    const res = await r.POST(post({ action: "verify", factorId: FACTOR_ID, challengeId: CHALLENGE_ID, code: "000000" }));
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toBe("mfa_failed");
    expect(JSON.stringify(body)).not.toContain("Invalid TOTP");
  });

  it("after verification (AAL2) other admin actions are permitted", async () => {
    const g = await guard();
    expect(await g.requireAdmin("shop:read").catch((e) => e)).toMatchObject({ code: "mfa_required" });
    setAal("aal2");
    await expect(g.requireAdmin("shop:read")).resolves.toMatchObject({ adminId: ADMIN_ID });
  });

  it("limits code attempts (verify) to 5/minute per admin", async () => {
    m.rpc.mockResolvedValue({ data: { allowed: false, count: 5, retry_after: 33 }, error: null });
    const r = await route();
    const res = await r.POST(post({ action: "verify", factorId: FACTOR_ID, challengeId: CHALLENGE_ID, code: "123456" }));
    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toBe("33");
    expect(m.verify).not.toHaveBeenCalled();
    expect(m.rpc).toHaveBeenCalledWith("check_rate_limit_atomic", {
      p_scope_key: `admin:mfa:${ADMIN_ID}`,
      p_limit: 5,
      p_window_seconds: 60,
    });
  });

  it("rate-limit RPC failure fails closed", async () => {
    m.rpc.mockResolvedValue({ data: null, error: { message: "down" } });
    vi.spyOn(console, "error").mockImplementation(() => {});
    const r = await route();
    const res = await r.POST(post({ action: "enroll" }));
    expect(res.status).toBeGreaterThanOrEqual(500);
    expect(m.enroll).not.toHaveBeenCalled();
  });

  it("missing or foreign Origin → 403 bad_origin before any MFA call", async () => {
    const r = await route();
    const noOrigin = new Request(`${ORIGIN}/api/admin/mfa`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "enroll" }),
    });
    expect((await r.POST(noOrigin)).status).toBe(403);
    const foreign = await r.POST(post({ action: "enroll" }, { origin: "https://evil.example" }));
    expect(foreign.status).toBe(403);
    expect((await foreign.json()).error).toBe("bad_origin");
    expect(m.enroll).not.toHaveBeenCalled();
  });

  it("non-JSON body → 415", async () => {
    const r = await route();
    const res = await r.POST(post("action=enroll", { "content-type": "application/x-www-form-urlencoded" }));
    expect(res.status).toBe(415);
  });

  it("invalid inputs → 400", async () => {
    const r = await route();
    for (const body of [
      { action: "disable" },
      { action: "challenge", factorId: "nope" },
      { action: "verify", factorId: FACTOR_ID, challengeId: CHALLENGE_ID, code: "12345" },
      { action: "verify", factorId: FACTOR_ID, challengeId: CHALLENGE_ID, code: "12345a" },
      "{not json",
    ]) {
      const res = await r.POST(post(body));
      expect(res.status, JSON.stringify(body)).toBe(400);
    }
    expect(m.verify).not.toHaveBeenCalled();
  });

  it("every response carries a request id", async () => {
    const r = await route();
    const res = await r.POST(post({ action: "enroll" }));
    expect(res.headers.get("x-request-id")).toMatch(/^[0-9a-f-]{36}$/);
  });
});
