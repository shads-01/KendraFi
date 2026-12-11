# AA provider spike (Task C0)

**Status: BLOCKED (no provider and no funded keys). Paymaster: not claimed.**

Probe: `node scripts/spike_aa_provider.mjs` (Node built-in `fetch`, raw JSON-RPC, reads public addresses only).
Offline checks: `npx vitest run --config tests/aa/vitest.config.ts`. The live check runs only when `BUNDLER_RPC_URL` is set.

## Findings (2026-12-09)

| Check | Result |
|---|---|
| Public node `sepolia.base.org` `eth_chainId` | 84532 |
| Canonical EntryPoint v0.7 `0x0000000071727De22E5E9d8BAf0edAc6f37da032` code on Base Sepolia | deployed (16,035 bytes) |
| `BUNDLER_RPC_URL` | **not configured** (not in `.env`, `.env.local`, the process env, or `/etc/kendrafi/worker.env`) |
| `RELAYER_PRIVATE_KEY`, `AGT_01..05_SESSION_PRIVATE_KEY` | **empty** in `.env` and `.env.local` |
| Relayer balance | not measurable (no key or address) |
| Probe exit | `AA provider probe FAILED: BUNDLER_RPC_URL is not set` (exit 1) |

## To unblock

1. Choose a Base Sepolia bundler that lists EntryPoint v0.7 in `eth_supportedEntryPoints`, and set `BUNDLER_RPC_URL` on the worker host.
2. Generate a fresh relayer key, five owner keys, and five session keys. Keep them on the worker host only. Fund the relayer from the official Base Sepolia faucet.
3. Run `BUNDLER_RPC_URL=… BASE_SEPOLIA_RPC_URL=https://sepolia.base.org RELAYER_ADDRESS=0x… node scripts/spike_aa_provider.mjs`. It must print chain 84532, list v0.7, and show a non-zero relayer balance.
4. Use EntryPoint prefunding (`PREFUND_FALLBACK`) unless a real sponsored UserOperation is shown. A reachable paymaster RPC is reported as `PAYMASTER_RPC_REACHABLE_UNPROVEN`, never as proven.
