import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  getUser: vi.fn(),
  findFirst: vi.fn(),
  update: vi.fn(),
  queryRaw: vi.fn(),
}));

vi.mock("next/headers", () => ({ cookies: async () => ({ getAll: () => [], set: () => {} }) }));
vi.mock("@supabase/ssr", () => ({ createServerClient: () => ({ auth: { getUser: m.getUser } }) }));
vi.mock("@/lib/prisma", () => ({
  prisma: { user: { findFirst: m.findFirst, update: m.update }, $queryRaw: m.queryRaw },
}));

const ROW = {
  id: "row-1",
  authUserId: "old-auth-id",
  email: "andrew@example.com",
  name: null,
  role: "OWNER",
  organization: { id: "org-1", name: "Andrew Store" },
};
const NEW_USER = { id: "new-auth-id", email: "Andrew@example.com", email_confirmed_at: "2026-12-11T17:23:45Z" };

async function load() {
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.co";
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon";
  vi.resetModules();
  return import("@/lib/auth-context");
}

describe("getAuthContext with a re-created Supabase identity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    m.getUser.mockResolvedValue({ data: { user: NEW_USER }, error: null });
    // 1st lookup: by auth id (misses, the row still points at the old id); 2nd: by email.
    m.findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce(ROW);
  });

  it("re-links the row when the old identity no longer exists", async () => {
    m.queryRaw.mockResolvedValue([]);
    const ctx = await (await load()).getAuthContext();
    expect(m.update).toHaveBeenCalledWith({ where: { id: "row-1" }, data: { authUserId: "new-auth-id" } });
    expect(ctx).toMatchObject({ user: { authUserId: "new-auth-id" }, organization: { id: "org-1" }, role: "OWNER" });
  });

  it("never takes over a row whose identity is still alive", async () => {
    m.queryRaw.mockResolvedValue([{ n: 1 }]);
    expect(await (await load()).getAuthContext()).toBeNull();
    expect(m.update).not.toHaveBeenCalled();
  });

  it("never re-links on an unconfirmed email", async () => {
    m.getUser.mockResolvedValue({ data: { user: { ...NEW_USER, email_confirmed_at: undefined } }, error: null });
    expect(await (await load()).getAuthContext()).toBeNull();
    expect(m.update).not.toHaveBeenCalled();
  });

  it("leaves a correctly linked row alone", async () => {
    m.findFirst.mockReset().mockResolvedValueOnce({ ...ROW, authUserId: "new-auth-id" });
    const ctx = await (await load()).getAuthContext();
    expect(ctx?.user.authUserId).toBe("new-auth-id");
    expect(m.update).not.toHaveBeenCalled();
    expect(m.queryRaw).not.toHaveBeenCalled();
  });
});
