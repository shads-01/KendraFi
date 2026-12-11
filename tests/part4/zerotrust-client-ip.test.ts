// I5 fault F13: every visitor shared the BFF's single FastAPI rate-limit bucket (10 executes/min for everyone).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const scope = vi.hoisted(() => ({ incoming: new Headers(), inRequest: true }));
vi.mock("next/headers", () => ({
  headers: async () => {
    if (!scope.inRequest) throw new Error("`headers` was called outside a request scope");
    return scope.incoming;
  },
}));

import { callPythonBackend } from "@/lib/zerotrust";

const ENV = {
  PYTHON_RISK_ENGINE_URL: "http://fastapi.test",
  SUPABASE_SERVICE_ROLE_KEY: "unit-test-placeholder",
  ZEROTRUST_INTERNAL_HMAC_SECRET: "unit-test-hmac-secret",
};

async function forwardedFor(): Promise<string | null> {
  const fetchMock = vi.fn(async (_url: string, _init: RequestInit) => new Response("{}", { status: 200 })); // eslint-disable-line @typescript-eslint/no-unused-vars
  vi.stubGlobal("fetch", fetchMock);
  await callPythonBackend("/api/kendra/execute", { scenario: "SCENARIO_A_VALID" });
  const init = fetchMock.mock.calls[0][1];
  return new Headers(init.headers).get("x-kendra-end-user-ip");
}

describe("BFF -> FastAPI end-user IP forwarding", () => {
  beforeEach(() => {
    for (const [k, v] of Object.entries(ENV)) vi.stubEnv(k, v);
    scope.incoming = new Headers();
    scope.inRequest = true;
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("forwards the first x-forwarded-for hop so FastAPI limits each visitor separately", async () => {
    scope.incoming.set("x-forwarded-for", "198.51.100.7, 10.0.0.1");
    expect(await forwardedFor()).toBe("198.51.100.7");
  });

  it("falls back to x-real-ip", async () => {
    scope.incoming.set("x-real-ip", "203.0.113.9");
    expect(await forwardedFor()).toBe("203.0.113.9");
  });

  it("sends no forwarded IP outside a request scope", async () => {
    scope.inRequest = false;
    expect(await forwardedFor()).toBeNull();
  });
});
