import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, test } from "vitest";
import { createWorkerServer, signRequest } from "../../worker/src/server.js";

const SECRET = "kendrafi-test-secret";
const NOW = 1_767_000_000;

type Call = { agentId: string; action: string; args: unknown };

function fakeRelayer() {
  const calls: Call[] = [];
  return {
    calls,
    async submit({ account, action, args }: { account: { agentId: string }; action: string; args: unknown }) {
      calls.push({ agentId: account.agentId, action, args });
      return { tx_mode: "LIVE_AA_USEROP", status: "CHAIN_SETTLEMENT_PENDING", userOpHash: "0x" + "aa".repeat(32) };
    },
    async reconcile(hash: string) {
      return { tx_mode: "LIVE_AA_USEROP", status: "CHAIN_SETTLED", userOpHash: hash };
    },
  };
}

let server: ReturnType<typeof createWorkerServer> | undefined;
afterEach(() => server?.close());

async function start(relayer = fakeRelayer()) {
  server = createWorkerServer({
    secret: SECRET,
    relayer,
    accounts: { "AGT-01": { agentId: "AGT-01" } },
    now: () => NOW,
  });
  await new Promise<void>((r) => server!.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { base, relayer };
}

function signed(body: string, ts = NOW) {
  const t = String(ts);
  return {
    "content-type": "application/json",
    "X-ZeroTrust-Timestamp": t,
    "X-ZeroTrust-Signature": signRequest(SECRET, t, body),
  };
}

const submitBody = JSON.stringify({ agent_id: "AGT-01", action: "REPAY", args: { invoiceId: "0x01", amount: "5" } });

describe("worker HTTP API", () => {
  test("HMAC matches the Python zero-trust format byte for byte", () => {
    // Same vector as tests/test_aa_worker.py (computed by api.core.zerotrust_guard).
    expect(signRequest(SECRET, "1767000000", '{"a":1}')).toBe(
      "f92111ddbdec5d414c2f7c92bb5d561a057fe97a6ab55d01ac29beda5670784b",
    );
  });

  test("accepts an authenticated submission and passes it to the serialized relayer", async () => {
    const { base, relayer } = await start();
    const res = await fetch(`${base}/v1/userops`, { method: "POST", headers: signed(submitBody), body: submitBody });
    expect(res.status).toBe(202);
    expect((await res.json()).status).toBe("CHAIN_SETTLEMENT_PENDING");
    expect(relayer.calls).toEqual([{ agentId: "AGT-01", action: "REPAY", args: { invoiceId: "0x01", amount: "5" } }]);
  });

  test("rejects missing, wrong, stale and replayed signatures", async () => {
    const { base, relayer } = await start();
    const post = (headers: Record<string, string>) =>
      fetch(`${base}/v1/userops`, { method: "POST", headers, body: submitBody });

    expect((await post({ "content-type": "application/json" })).status).toBe(401);
    expect((await post({ ...signed(submitBody), "X-ZeroTrust-Signature": "00".repeat(32) })).status).toBe(401);
    expect((await post(signed(submitBody, NOW - 31))).status).toBe(401);
    const h = signed(submitBody);
    expect((await post(h)).status).toBe(202);
    expect((await post(h)).status).toBe(401); // replay inside the window
    expect(relayer.calls).toHaveLength(1);
  });

  test("rejects unknown agents, unknown actions and key material in bodies", async () => {
    const { base, relayer } = await start();
    const send = (obj: unknown) => {
      const body = JSON.stringify(obj);
      return fetch(`${base}/v1/userops`, { method: "POST", headers: signed(body), body });
    };
    expect((await send({ agent_id: "AGT-09", action: "REPAY", args: {} })).status).toBe(404);
    expect((await send({ agent_id: "AGT-01", action: "WITHDRAW_COLLATERAL", args: {} })).status).toBe(400);
    expect(
      (await send({ agent_id: "AGT-01", action: "REPAY", args: { privateKey: "0x" + "11".repeat(32) } })).status,
    ).toBe(400);
    expect(relayer.calls).toHaveLength(0);
  });

  test("reconciles by userOpHash with auth; health is public and secret-free", async () => {
    const { base } = await start();
    const hash = "0x" + "bb".repeat(32);
    const path = `/v1/userops/${hash}`;
    expect((await fetch(base + path)).status).toBe(401);
    expect((await fetch(base + path, { headers: signed("") })).status).toBe(401); // a GET signs its path, not ""
    const ok = await fetch(base + path, { headers: signed(path) });
    expect(ok.status).toBe(200);
    expect(await ok.json()).toMatchObject({ status: "CHAIN_SETTLED", userOpHash: hash });

    const health = await fetch(`${base}/health`);
    expect(health.status).toBe(200);
    const text = await health.text();
    expect(JSON.parse(text)).toMatchObject({ ok: true });
    expect(text).not.toContain(SECRET);
  });

  test("lookups of different userOps in the same second are distinct, not replays (review I1)", async () => {
    const { base } = await start();
    for (const byte of ["c1", "c2"]) {
      const path = `/v1/userops/0x${byte.repeat(32)}`;
      expect((await fetch(base + path, { headers: signed(path) })).status).toBe(200);
    }
  });

  test("a retried submission is answered by idempotency key, never resubmitted (review C2)", async () => {
    const { base, relayer } = await start();
    const key = "ab".repeat(16);
    const body = JSON.stringify({ agent_id: "AGT-01", action: "REPAY", args: { invoiceId: "0x01", amount: "5" }, idempotency_key: key });
    const lookup = `/v1/userops/by-key/${key}`;
    expect((await fetch(base + lookup, { headers: signed(lookup) })).status).toBe(404); // never received
    expect((await fetch(`${base}/v1/userops`, { method: "POST", headers: signed(body), body })).status).toBe(202);
    const retry = await fetch(`${base}/v1/userops`, { method: "POST", headers: signed(body, NOW + 1), body });
    expect((await retry.json()).userOpHash).toBe("0x" + "aa".repeat(32));
    expect(relayer.calls).toHaveLength(1);
    const found = await fetch(base + lookup, { headers: signed(lookup, NOW + 2) });
    expect(found.status).toBe(200);
    expect(await found.json()).toMatchObject({ status: "CHAIN_SETTLEMENT_PENDING", userOpHash: "0x" + "aa".repeat(32) });
    const bad = JSON.stringify({ agent_id: "AGT-01", action: "REPAY", args: {}, idempotency_key: "not-a-key" });
    expect((await fetch(`${base}/v1/userops`, { method: "POST", headers: signed(bad), body: bad })).status).toBe(400);
  });
});
