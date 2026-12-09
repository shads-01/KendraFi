#!/usr/bin/env node
// C0 spike: prove a Base Sepolia bundler supports canonical EntryPoint v0.7 and the relayer is funded.
// Node built-in fetch only; reads public addresses from env, never private keys.
// Usage: BUNDLER_RPC_URL=... BASE_SEPOLIA_RPC_URL=... RELAYER_ADDRESS=0x... node scripts/spike_aa_provider.mjs
import { pathToFileURL } from "node:url";

export const ENTRYPOINT_V07_ADDRESS = "0x0000000071727De22E5E9d8BAf0edAc6f37da032";
export const BASE_SEPOLIA_CHAIN_ID = 84532;

async function jsonRpc(url, method, params = []) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    signal: AbortSignal.timeout(15000),
  });
  const body = await res.json();
  if (body.error) throw new Error(`${method} failed: ${body.error.message ?? JSON.stringify(body.error)}`);
  return body.result;
}

/** @param {{ env?: Record<string, string | undefined>, rpc?: (url: string, method: string, params?: unknown[]) => Promise<any> }} [opts] */
export async function probeProvider({ env = process.env, rpc = jsonRpc } = {}) {
  const bundler = env.BUNDLER_RPC_URL;
  if (!bundler) throw new Error("BUNDLER_RPC_URL is not set: configure a Base Sepolia ERC-4337 bundler (see docs/research/aa-provider.md)");
  const node = env.BASE_SEPOLIA_RPC_URL;
  if (!node) throw new Error("BASE_SEPOLIA_RPC_URL is not set");

  const chainId = Number(await rpc(bundler, "eth_chainId"));
  if (chainId !== BASE_SEPOLIA_CHAIN_ID) throw new Error(`WRONG_CHAIN: bundler reports ${chainId}, need ${BASE_SEPOLIA_CHAIN_ID}`);

  const supportedEntryPoints = await rpc(bundler, "eth_supportedEntryPoints");
  if (!supportedEntryPoints.some((a) => a.toLowerCase() === ENTRYPOINT_V07_ADDRESS.toLowerCase()))
    throw new Error(`ENTRYPOINT_V07_UNSUPPORTED: bundler lists ${supportedEntryPoints.join(",") || "none"}`);

  const code = await rpc(node, "eth_getCode", [ENTRYPOINT_V07_ADDRESS, "latest"]);
  if (!code || code === "0x") throw new Error("ENTRYPOINT_V07_NOT_DEPLOYED on Base Sepolia node");

  const relayer = env.RELAYER_ADDRESS;
  if (!relayer) throw new Error("RELAYER_ADDRESS is not set (public address of the fresh relayer key)");
  const relayerBalanceWei = BigInt(await rpc(node, "eth_getBalance", [relayer, "latest"])).toString();
  if (relayerBalanceWei === "0") throw new Error(`RELAYER_UNFUNDED: ${relayer} has 0 ETH on Base Sepolia; claim from a faucet`);

  // Paymaster is claimed only when a paymaster RPC answers for this chain; otherwise prefund EntryPoint.
  let paymaster = "PREFUND_FALLBACK";
  if (env.PAYMASTER_RPC_URL) {
    const pmChain = Number(await rpc(env.PAYMASTER_RPC_URL, "eth_chainId"));
    if (pmChain === BASE_SEPOLIA_CHAIN_ID) paymaster = "PAYMASTER_RPC_REACHABLE_UNPROVEN";
  }

  return { chainId, supportedEntryPoints, entryPointCodeBytes: (code.length - 2) / 2, relayer, relayerBalanceWei, paymaster };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  probeProvider()
    .then((r) => console.log(JSON.stringify(r, null, 2)))
    .catch((e) => {
      console.error(`AA provider probe FAILED: ${e.message}`);
      process.exit(1);
    });
}
