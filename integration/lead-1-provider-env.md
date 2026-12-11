# Lead 1 — AA provider and worker environment

Status (2026-12-09): **provider not selected.** The C0 probe (`npm run spike:aa`) could not run
live because no bundler URL and no funded Base Sepolia keys exist in this environment. See
`docs/research/aa-provider.md`. Nothing below has been exercised against a live bundler.

## Canonical constants

| Name | Value |
|---|---|
| Chain | Base Sepolia, chain ID `84532` |
| EntryPoint | v0.7 `0x0000000071727De22E5E9d8BAf0edAc6f37da032` |
| Paymaster | **not used.** C0 did not prove sponsorship, so agent accounts prefund the EntryPoint (`depositTo`). |

## Worker host: `/etc/kendrafi/worker.env` (Lead 5's `deploy/kendrafi-worker.service`)

| Variable | Required | Purpose |
|---|---|---|
| `WORKER_HMAC_SECRET` | yes, ≥ 32 chars | Shared with the API host. Signs every worker request (`HMAC-SHA256(secret, "<ts>.<body>")`, 30 s window, replay cache). Separate from `ZERO_TRUST_SECRET`. |
| `WORKER_HOST` | no (`127.0.0.1`) | Bind address. Expose only through a private network or reverse proxy with TLS. |
| `WORKER_PORT` | no (`8787`) | Listen port. |
| `BASE_SEPOLIA_RPC_URL` | yes | Public RPC used for nonce, gas, and code reads. |
| `BUNDLER_RPC_URL` | yes | ERC-4337 bundler that must list EntryPoint v0.7 in `eth_supportedEntryPoints`. |
| `KENDRA_ESCROW_ADDRESS` | yes (falls back to `NEXT_PUBLIC_KENDRA_ESCROW_ADDRESS`) | The only call target agent accounts may reach. |
| `AGT_0N_ACCOUNT_ADDRESS` (N = 1..5) | yes per agent | Deployed `AgentSessionAccount` address for `AGT-0N`. |
| `AGT_0N_SESSION_PRIVATE_KEY` (N = 1..5) | yes per agent | Session key registered on that account. It lives only on the worker host and is never sent over HTTP. |

An agent is enabled only when both its account address and session key are set. The worker refuses
to start with no agents, no secret, or a short secret.

## API host (FastAPI / Vercel)

| Variable | Purpose |
|---|---|
| `AA_WORKER_URL` | Base URL of the worker, e.g. `https://worker.internal:8787`. |
| `WORKER_HMAC_SECRET` | Same value as on the worker host. |

`.env.example` is owned by Lead 5. These names still need adding there.
