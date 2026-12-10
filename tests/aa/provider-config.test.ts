import { describe, expect, test } from "vitest";
import { ENTRYPOINT_V07_ADDRESS, probeProvider } from "../../scripts/spike_aa_provider.mjs";

describe("AA provider configuration (offline)", () => {
  test("pins the canonical EntryPoint v0.7 address", () => {
    expect(ENTRYPOINT_V07_ADDRESS).toBe("0x0000000071727De22E5E9d8BAf0edAc6f37da032");
  });

  test("missing BUNDLER_RPC_URL fails with an actionable error, never a success", async () => {
    await expect(probeProvider({ env: {} })).rejects.toThrow(/BUNDLER_RPC_URL/);
  });

  test("bundler without canonical EntryPoint v0.7 is rejected", async () => {
    const rpc = async (_url: string, method: string) =>
      ({ eth_chainId: "0x14a34", eth_supportedEntryPoints: ["0x5FF137D4b0FDCD49DcA30c7CF57E578a026d2789"] })[method];
    await expect(
      probeProvider({ env: { BUNDLER_RPC_URL: "http://b", BASE_SEPOLIA_RPC_URL: "http://n" }, rpc }),
    ).rejects.toThrow(/ENTRYPOINT_V07_UNSUPPORTED/);
  });

  test("unfunded relayer is reported, not hidden", async () => {
    const rpc = async (_url: string, method: string) =>
      ({
        eth_chainId: "0x14a34",
        eth_supportedEntryPoints: ["0x0000000071727De22E5E9d8BAf0edAc6f37da032"],
        eth_getCode: "0x6080",
        eth_getBalance: "0x0",
      })[method];
    await expect(
      probeProvider({
        env: { BUNDLER_RPC_URL: "http://b", BASE_SEPOLIA_RPC_URL: "http://n", RELAYER_ADDRESS: "0x" + "11".repeat(20) },
        rpc,
      }),
    ).rejects.toThrow(/RELAYER_UNFUNDED/);
  });
});

// Live probe: runs only when a bundler is configured, so CI without keys stays honest-red-free
// but never reports a fabricated success.
describe.runIf(process.env.BUNDLER_RPC_URL)("AA provider (live Base Sepolia)", () => {
  test("Base Sepolia bundler supports canonical EntryPoint v0.7", async () => {
    const result = await probeProvider();
    expect(result.chainId).toBe(84532);
    expect(result.supportedEntryPoints).toContain(ENTRYPOINT_V07_ADDRESS);
    expect(BigInt(result.relayerBalanceWei)).toBeGreaterThan(0n);
  });
});
