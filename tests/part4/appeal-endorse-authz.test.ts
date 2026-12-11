import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  requirePermission: vi.fn(),
  findFirst: vi.fn(),
  callPythonBackend: vi.fn(),
}));

vi.mock("@/lib/auth-context", async (orig) => {
  const real = await orig<typeof import("@/lib/auth-context")>();
  return { ...real, requirePermission: mocks.requirePermission };
});
vi.mock("@/lib/prisma", () => ({ prisma: { kendraAgent: { findFirst: mocks.findFirst } } }));
vi.mock("@/lib/zerotrust", () => ({
  callPythonBackend: mocks.callPythonBackend,
  PythonBackendError: class extends Error { status = 502; },
}));

import { AuthzError } from "@/lib/auth-context";
import { POST } from "@/app/api/kendra/appeal/endorse/route";

const call = (body: unknown) =>
  POST(new NextRequest("http://localhost/api/kendra/appeal/endorse", {
    method: "POST",
    body: JSON.stringify(body),
    headers: { "Content-Type": "application/json" },
  }));
const good = { appeal_id: "APL-1", guarantor_agent_id: "AGT-04", decision: "ENDORSE" };

describe("POST /api/kendra/appeal/endorse (guarantor votes as itself)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requirePermission.mockResolvedValue({ organization: { id: "org-1" }, role: "OWNER" });
    mocks.callPythonBackend.mockResolvedValue({ status: "PENDING_PEER_REVIEW" });
  });

  it("rejects malformed input before any auth or backend call", async () => {
    const res = await call({ ...good, guarantor_agent_id: "AGT-4; drop" });
    expect(res.status).toBe(400);
    expect(mocks.callPythonBackend).not.toHaveBeenCalled();
  });

  it("401 when signed out", async () => {
    mocks.requirePermission.mockRejectedValue(new AuthzError(401, "unauthenticated"));
    expect((await call(good)).status).toBe(401);
    expect(mocks.callPythonBackend).not.toHaveBeenCalled();
  });

  it("403 when the caller's org does not own the guarantor agent", async () => {
    mocks.findFirst.mockResolvedValue(null);
    expect((await call(good)).status).toBe(403);
    expect(mocks.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: { organizationId: "org-1", agentId: "AGT-04", deletedAt: null },
    }));
    expect(mocks.callPythonBackend).not.toHaveBeenCalled();
  });

  it("forwards only validated fields when the org owns the agent", async () => {
    mocks.findFirst.mockResolvedValue({ agentId: "AGT-04" });
    const res = await call({ ...good, extra: "x" });
    expect(res.status).toBe(200);
    expect(mocks.callPythonBackend).toHaveBeenCalledWith("/api/kendra/appeal/endorse", good);
  });
});
