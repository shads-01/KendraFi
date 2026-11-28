import { afterEach, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { POST } from "@/app/api/kendra/mfs-simulate/route";

describe("POST /api/kendra/mfs-simulate production oracle guard", () => {
  const origVercelEnv = process.env.VERCEL_ENV;
  const origKendraEnv = process.env.KENDRA_ENV;
  const origAllowSim = process.env.ALLOW_DEMO_SIMULATION;

  afterEach(() => {
    process.env.VERCEL_ENV = origVercelEnv;
    process.env.KENDRA_ENV = origKendraEnv;
    process.env.ALLOW_DEMO_SIMULATION = origAllowSim;
  });

  it("blocks simulation signing oracle with 403 when VERCEL_ENV=production", async () => {
    process.env.VERCEL_ENV = "production";
    delete process.env.ALLOW_DEMO_SIMULATION;

    const req = new NextRequest("http://localhost/api/kendra/mfs-simulate", {
      method: "POST",
      body: JSON.stringify({
        provider: "BKASH",
        provider_tx_id: "BK-TEST-001",
        facility_id: "INV-2026-DHAKA-001",
        amount_bdt: 1515.41,
      }),
      headers: { "Content-Type": "application/json" },
    });

    const res = await POST(req);
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: "simulation_disabled_in_production" });
  });

  it("rejects malformed parameters with 400 in sandbox mode", async () => {
    delete process.env.VERCEL_ENV;
    delete process.env.KENDRA_ENV;

    const req = new NextRequest("http://localhost/api/kendra/mfs-simulate", {
      method: "POST",
      body: JSON.stringify({
        provider: "UNKNOWN_MFS",
        provider_tx_id: "ab",
        facility_id: "x",
        amount_bdt: -10,
      }),
      headers: { "Content-Type": "application/json" },
    });

    const res = await POST(req);
    expect(res.status).toBe(400);
  });
});
