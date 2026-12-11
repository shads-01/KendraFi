// Worker HTTP API: node:http only, HMAC zero-trust auth (same format as api/core/zerotrust_guard.py),
// keys read from the worker host's environment, never from request bodies.
import { createHmac, timingSafeEqual } from "node:crypto";
import { createServer } from "node:http";
import { pathToFileURL } from "node:url";

const MAX_BODY_BYTES = 64 * 1024;
const ACTIONS = new Set(["ORIGINATE", "REPAY"]);
const KEY_MATERIAL = /private|secret|mnemonic|seed/i;

/** HMAC-SHA256(secret, `${timestamp}.${body}`) as hex. */
export function signRequest(/** @type {string} */ secret, /** @type {string} */ timestamp, /** @type {string} */ body) {
  return createHmac("sha256", secret).update(`${timestamp}.${body}`).digest("hex");
}

/** @param {unknown} value @returns {boolean} */
function hasKeyMaterial(value) {
  if (!value || typeof value !== "object") return false;
  return Object.entries(value).some(([k, v]) => KEY_MATERIAL.test(k) || hasKeyMaterial(v));
}

/**
 * @param {{
 *   secret: string,
 *   relayer: { submit: (p: { account: any, action: string, args: any }) => Promise<any>, reconcile: (h: `0x${string}`) => Promise<any>, queueDepth?: number },
 *   accounts: Record<string, any>,
 *   now?: () => number,
 *   maxSkewSeconds?: number,
 * }} p
 */
export function createWorkerServer({ secret, relayer, accounts, now = () => Math.floor(Date.now() / 1000), maxSkewSeconds = 30 }) {
  if (!secret) throw new Error("WORKER_HMAC_SECRET is required");
  /** signature -> unix second after which it may be forgotten */
  const seen = new Map();
  /**
   * idempotency key -> { promise, result }: a caller that lost the answer asks by key instead of resubmitting.
   * shortcut: in memory (newest 1,000); a restart forgets keys and a lookup then says the worker never received
   * the submission (the escrow still refuses a duplicate facility). Persist it before running more than one worker.
   * @type {Map<string, { promise: Promise<any>, result?: any }>}
   */
  const submissions = new Map();

  /** @param {import("node:http").IncomingMessage} req @param {string} body */
  function authenticate(req, body) {
    const ts = String(req.headers["x-zerotrust-timestamp"] ?? "");
    const sig = String(req.headers["x-zerotrust-signature"] ?? "");
    const t = now();
    for (const [s, exp] of seen) if (exp < t) seen.delete(s);
    if (!/^\d+$/.test(ts) || Math.abs(t - Number(ts)) > maxSkewSeconds) return false;
    const expected = Buffer.from(signRequest(secret, ts, body), "hex");
    const given = Buffer.from(sig, "hex");
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) return false;
    if (seen.has(sig)) return false;
    seen.set(sig, Number(ts) + maxSkewSeconds);
    return true;
  }

  return createServer(async (req, res) => {
    /** @param {number} code @param {unknown} payload */
    const send = (code, payload) => {
      res.writeHead(code, { "content-type": "application/json" });
      res.end(JSON.stringify(payload));
    };
    try {
      const url = new URL(req.url ?? "/", "http://worker");
      if (req.method === "GET" && url.pathname === "/health") {
        return send(200, { ok: true, agents: Object.keys(accounts).length, queue_depth: relayer.queueDepth ?? 0 });
      }

      let body = "";
      for await (const chunk of req) {
        body += chunk;
        if (body.length > MAX_BODY_BYTES) return send(413, { error: "BODY_TOO_LARGE" });
      }
      // A GET has no body, so it signs its path: otherwise every lookup in one second shares a signature.
      if (!authenticate(req, req.method === "GET" ? url.pathname : body)) return send(401, { error: "UNAUTHORIZED" });

      const hashRoute = url.pathname.match(/^\/v1\/userops\/(0x[0-9a-fA-F]{64})$/);
      if (req.method === "GET" && hashRoute) {
        return send(200, await relayer.reconcile(/** @type {`0x${string}`} */ (hashRoute[1].toLowerCase())));
      }
      const keyRoute = url.pathname.match(/^\/v1\/userops\/by-key\/([0-9a-f]{32})$/);
      if (req.method === "GET" && keyRoute) {
        const entry = submissions.get(keyRoute[1]);
        if (!entry) return send(404, { error: "UNKNOWN_SUBMISSION" });
        return entry.result === undefined ? send(202, { in_flight: true }) : send(200, entry.result);
      }
      if (req.method !== "POST" || url.pathname !== "/v1/userops") return send(404, { error: "NOT_FOUND" });

      /** @type {any} */
      let request;
      try {
        request = JSON.parse(body);
      } catch {
        return send(400, { error: "INVALID_JSON" });
      }
      if (hasKeyMaterial(request)) return send(400, { error: "KEY_MATERIAL_REJECTED" });
      const account = Object.hasOwn(accounts, request?.agent_id) ? accounts[request.agent_id] : undefined;
      if (!account) return send(404, { error: "UNKNOWN_AGENT" });
      if (!ACTIONS.has(request.action)) return send(400, { error: "ACTION_NOT_ALLOWED" });
      const key = request.idempotency_key;
      if (key !== undefined && !(typeof key === "string" && /^[0-9a-f]{32}$/.test(key))) {
        return send(400, { error: "INVALID_IDEMPOTENCY_KEY" });
      }
      const known = key === undefined ? undefined : submissions.get(key);
      if (known) {
        const prior = await known.promise; // same submission retried: answer, never resubmit
        return send(known.threw ? 502 : 202, prior);
      }

      /** @type {{ promise: Promise<any>, result?: any, threw?: boolean }} */
      const entry = {
        promise: relayer.submit({ account, action: request.action, args: request.args }).then(
          (r) => (entry.result = r),
          (err) => (entry.threw = true, entry.result = { tx_mode: "ONCHAIN_ERROR", status: "CHAIN_SETTLEMENT_FAILED", userOpHash: null, tx_hash: null, explorer_url: null, simulation_id: null, error: err instanceof Error ? err.message : String(err) }),
        ),
      };
      if (key !== undefined) {
        submissions.set(key, entry);
        if (submissions.size > 1000) submissions.delete(/** @type {string} */ (submissions.keys().next().value));
      }
      const outcome = await entry.promise;
      return send(entry.threw ? 502 : 202, outcome);
    } catch (err) {
      return send(500, { error: err instanceof Error ? err.message : "INTERNAL_ERROR" });
    }
  });
}

/** Production entry point: `node worker/dist/server.js` with /etc/kendrafi/worker.env loaded. */
async function main() {
  const { createPublicClient, http } = await import("viem");
  const { createBundlerClient } = await import("viem/account-abstraction");
  const { baseSepolia } = await import("viem/chains");
  const { toAgentSessionAccount } = await import("./agent-account.js");
  const { createRelayer } = await import("./bundler.js");

  const env = process.env;
  /** @param {string} name */
  const need = (name) => {
    const v = env[name];
    if (!v) throw new Error(`${name} is required`);
    return v;
  };
  const secret = need("WORKER_HMAC_SECRET");
  if (secret.length < 32) throw new Error("WORKER_HMAC_SECRET must be at least 32 characters");
  const rpcUrl = need("BASE_SEPOLIA_RPC_URL");
  const escrow = env.KENDRA_ESCROW_ADDRESS || need("NEXT_PUBLIC_KENDRA_ESCROW_ADDRESS");
  const chainId = baseSepolia.id;

  /** @type {Record<string, any>} */
  const accounts = {};
  for (const n of ["01", "02", "03", "04", "05"]) {
    const address = env[`AGT_${n}_ACCOUNT_ADDRESS`];
    const key = env[`AGT_${n}_SESSION_PRIVATE_KEY`];
    if (address && key) {
      accounts[`AGT-${n}`] = await toAgentSessionAccount({
        address,
        sessionPrivateKey: /** @type {`0x${string}`} */ (key),
        escrow,
        chainId,
        rpcUrl,
      });
    }
  }
  if (Object.keys(accounts).length === 0) throw new Error("no AGT_0N_ACCOUNT_ADDRESS + AGT_0N_SESSION_PRIVATE_KEY pairs configured");

  // No paymaster: C0 did not prove sponsorship, so agent accounts prefund the EntryPoint.
  const client = createPublicClient({ chain: baseSepolia, transport: http(rpcUrl) });
  const bundler = createBundlerClient({ client, transport: http(need("BUNDLER_RPC_URL")) });
  const relayer = createRelayer({ bundler: /** @type {any} */ (bundler), chainId });

  const host = env.WORKER_HOST || "127.0.0.1";
  const port = Number(env.WORKER_PORT || 8787);
  createWorkerServer({ secret, relayer, accounts }).listen(port, host, () => {
    console.log(`kendrafi worker listening on ${host}:${port} with ${Object.keys(accounts).length} agent account(s)`);
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error(`worker failed to start: ${err instanceof Error ? err.message : err}`);
    process.exit(1);
  });
}
