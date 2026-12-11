import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({ requirePermission: vi.fn(), callPythonBackend: vi.fn() }));
vi.mock("@/lib/auth-context", async (orig) => {
  const real = await orig<typeof import("@/lib/auth-context")>();
  return { ...real, requirePermission: mocks.requirePermission };
});
vi.mock("@/lib/zerotrust", () => ({
  callPythonBackend: mocks.callPythonBackend,
  PythonBackendError: class extends Error {
    constructor(public status: number, body: string) { super(body); }
  },
}));

import { AuthzError } from "@/lib/auth-context";
import { PythonBackendError } from "@/lib/zerotrust";
import { POST as grace } from "@/app/api/kendra/grace/route";
import { POST as defaultSweep } from "@/app/api/kendra/default/route";
import { POST as reconcile } from "@/app/api/kendra/reconcile/route";

const req = (path: string, body: unknown) =>
  new NextRequest(`http://localhost${path}`, {
    method: "POST", body: JSON.stringify(body), headers: { "Content-Type": "application/json" },
  });

describe("facility lifecycle BFF routes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requirePermission.mockResolvedValue({ organization: { id: "org-1" }, role: "OWNER" });
    mocks.callPythonBackend.mockResolvedValue({ status: "OK" });
  });

  it("rejects a malformed facility id before auth or backend", async () => {
    for (const handler of [grace, defaultSweep, reconcile]) {
      const res = await handler(req("/x", { facility_id: "../../etc" }));
      expect(res.status).toBe(400);
    }
    expect(mocks.callPythonBackend).not.toHaveBeenCalled();
  });

  it("grace and default require a signed-in member; reconcile does not", async () => {
    mocks.requirePermission.mockRejectedValue(new AuthzError(401, "unauthenticated"));
    expect((await grace(req("/x", { facility_id: "FAC-0001" }))).status).toBe(401);
    expect((await defaultSweep(req("/x", { facility_id: "FAC-0001" }))).status).toBe(401);
    expect((await reconcile(req("/x", { facility_id: "FAC-0001" }))).status).toBe(200);
    expect(mocks.callPythonBackend).toHaveBeenCalledTimes(1);
  });

  it("grace always asks for the sandbox attestor and forwards nothing the browser sent", async () => {
    await grace(req("/x", { facility_id: "FAC-0001", weather_attestation: { forged: true } }));
    expect(mocks.callPythonBackend).toHaveBeenCalledWith("/api/kendra/bailout", {
      facility_id: "FAC-0001", use_sandbox_attestor: true, trigger_reason: "COVARIANT_MONSOON_SHOCK",
    });
  });

  it("passes an upstream 409 (not matured) through", async () => {
    mocks.callPythonBackend.mockRejectedValue(new PythonBackendError(409, "FACILITY_NOT_MATURED"));
    const res = await defaultSweep(req("/x", { facility_id: "FAC-0001" }));
    expect(res.status).toBe(409);
  });
});

describe("POST /api/kendra/quote", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.callPythonBackend.mockResolvedValue({ status: "QUOTED" });
  });

  it("validates text and borrower, and forwards only those two fields", async () => {
    const { POST: quote } = await import("@/app/api/kendra/quote/route");
    expect((await quote(req("/q", { custom_text: "hi", borrower_agent_id: "AGT-01" }))).status).toBe(400);
    expect((await quote(req("/q", { custom_text: "rice for 15 days", borrower_agent_id: "root" }))).status).toBe(400);
    expect(mocks.callPythonBackend).not.toHaveBeenCalled();
    const res = await quote(req("/q", { custom_text: "rice for 15 days", borrower_agent_id: "AGT-01", amount_bdt: 1e9 }));
    expect(res.status).toBe(200);
    expect(mocks.callPythonBackend).toHaveBeenCalledWith("/api/kendra/quote", {
      custom_text: "rice for 15 days", borrower_agent_id: "AGT-01",
    });
  });
});
