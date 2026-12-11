# KendraFi Linux worker host

The one always-on Linux host allowed by ADR-0006. It runs **exactly one** serialized AA/relayer worker
and, optionally, a self-hosted copy of the Next.js BFF. Vercel stays the primary web host.

> **Status: PENDING_INTEGRATION.** `worker/dist/server.js` (Lead 1) and the agent processes (Lead 2)
> do not exist on `main` yet. These units are configuration only: do not enable them, and do not report
> worker health, until the integration plan wires and tests the worker. Use only synthetic/test
> identities and valueless test BDTc on Base Sepolia.

## Files

| File | Purpose |
|---|---|
| `kendrafi-worker.service` | The single serialized relayer + ERC-4337 UserOperation sender. Not a template unit: one instance per environment, one host. |
| `kendrafi-next.service` | Optional self-hosted Next.js BFF on `127.0.0.1:3000`, behind a TLS reverse proxy. Holds no chain keys. |

Both units run as the unprivileged `kendrafi` user with no Linux capabilities, `NoNewPrivileges`,
private `/tmp` and devices, a read-only filesystem (`ProtectSystem=strict`), no access to `/home`,
`UMask=0077`, and restart limits (5 starts per 300 s, then systemd stops retrying and the unit shows
`failed`). Check the score with `systemd-analyze security kendrafi-worker.service` after install.

## Install (one time, as root)

```bash
useradd --system --home /opt/kendrafi --shell /usr/sbin/nologin kendrafi
install -d -o root -g kendrafi -m 0750 /etc/kendrafi
# Code is root-owned and read-only to the service user.
git clone https://github.com/shads-01/KendraFi /opt/kendrafi && chown -R root:root /opt/kendrafi
cd /opt/kendrafi && npm ci && npm run worker:build      # worker:build exists after Lead 1 merges
install -d -o kendrafi -g kendrafi -m 0700 /opt/kendrafi/.next/cache   # only if running kendrafi-next
install -m 0640 -o root -g kendrafi /path/to/worker.env /etc/kendrafi/worker.env
install -m 0640 -o root -g kendrafi /path/to/next.env   /etc/kendrafi/next.env
cp deploy/kendrafi-*.service /etc/systemd/system/ && systemctl daemon-reload
systemd-analyze verify /etc/systemd/system/kendrafi-*.service
# After integration only:  systemctl enable --now kendrafi-worker
```

Node must be at `/usr/bin/node` (Node 22 from the distribution or NodeSource), not a per-user nvm install.

## Environment files (separate key environments)

Variable names and placeholders are in `.env.example`. Each process gets only the secrets it needs:

| File | Loaded by | Contains |
|---|---|---|
| `/etc/kendrafi/worker.env` | `kendrafi-worker` only | `RELAYER_PRIVATE_KEY`, `BUNDLER_RPC_URL`, `PAYMASTER_RPC_URL`, `BASE_SEPOLIA_RPC_URL`, contract addresses, the worker's HMAC secret (name set by Lead 1) |
| `/etc/kendrafi/agent-0N.env` (N = 1…5) | that agent's process only (unit added at integration by Lead 2) | `AGT_0N_SESSION_PRIVATE_KEY` and nothing else secret. If all five agents share this host, disclose it (CONTEXT.md Hosting). |
| `/etc/kendrafi/next.env` | `kendrafi-next` only | Supabase URL/keys, `ZEROTRUST_*` HMAC, `MFS_WEBHOOK_SECRET`, `PYTHON_RISK_ENGINE_URL`. **No relayer or agent keys.** |

> **As integrated (independent review I3/I5, 2026-12-11): the table above is the target, not the current code.**
> In the integrated branch the FastAPI process (a) reads all five `AGT_0N_SESSION_PRIVATE_KEY` values itself
> (`api/agents/signer.py`) and (b) broadcasts `extendMonsoonGrace` and `liquidateDefault` with its own
> `RELAYER_PRIVATE_KEY` (`api/agents/chain_gateway.py` `_via_relayer`). So the FastAPI host must hold those
> keys for monsoon/default to go live, and it is a **second relayer** sharing the relayer nonce with the worker.
> Run FastAPI on this same single host, never on Vercel serverless with these keys, and never run grace/default
> concurrently with an origination. Moving both into the worker is open work, not a delivered control.

Rules: files are `root:kendrafi 0640`; never put a secret in a unit file, a command line or git;
`TEST_BYPASS_AUTH` and `ALLOW_DEMO_SIMULATION` must be `"false"` on every public host; the worker must log
transaction hashes and states only, never keys, raw signatures-in-progress or environment values.

## URLs

| Service | URL |
|---|---|
| Web + BFF (primary) | the Vercel production URL (`https://kendrafi.vercel.app`) |
| Web + BFF (self-hosted, optional) | `https://<worker-host-domain>/` → reverse proxy → `127.0.0.1:3000` |
| Worker | not public: reachable only from the BFF over the HMAC-authenticated channel (address set at integration) |

## Firewall

Default deny inbound. Allow only:

```bash
ufw default deny incoming && ufw default allow outgoing
ufw limit 22/tcp            # SSH, key-only (PasswordAuthentication no, PermitRootLogin no)
ufw allow 443/tcp           # only if the self-hosted BFF/reverse proxy runs here
ufw enable
```

The worker and Next.js bind to `127.0.0.1`; nothing else listens publicly. If the Vercel BFF must reach
the worker, expose it only through the TLS reverse proxy with HMAC request signing (Lead 1's contract).

## Health checks

- Host: `systemctl is-active kendrafi-worker` and `journalctl -u kendrafi-worker --since -10min`.
- Worker application health: **PENDING_INTEGRATION** (endpoint defined by Lead 1). Until it exists,
  nothing may report the worker as healthy.
- Web: `GET /api/health` (see `docs/runbooks/incident.md`).

## Backup and restore

- The worker keeps no database of record. Its only local state is `/var/lib/kendrafi-worker` (systemd
  `StateDirectory`), which can be rebuilt; on-chain state and nonces are authoritative.
- Back up `/etc/kendrafi/*.env` to the team secret store (encrypted), never to the repository.
- Database backups follow `docs/runbooks/backups.md` (Supabase PITR/daily dumps).
- Restore = reinstall from this README, restore the env files, start the unit, confirm the relayer nonce
  matches the chain before sending anything.

## Rollback

```bash
cd /opt/kendrafi && git fetch && git checkout <last-good-tag> && npm ci && npm run worker:build
systemctl restart kendrafi-worker
```

Never start a second worker to "cover" a broken one: two relayers would race for the same nonces.
Stop the old unit first (`systemctl stop kendrafi-worker`). Details: `docs/runbooks/rollback.md`.

## Secret rotation

Rotate on schedule, on staff change, or immediately on suspected exposure:

1. Generate the new value (new test key for `RELAYER_PRIVATE_KEY` / `AGT_0N_SESSION_PRIVATE_KEY`; new
   random 32-byte secret for HMAC/webhook secrets).
2. For chain keys: fund the new relayer address with test ETH and update the escrow's authorized
   relayer/session key on-chain (contract call owned by Lead 1) **before** switching.
3. Replace the value in `/etc/kendrafi/<file>.env` (and in Vercel for shared HMAC secrets, at the same time).
4. `systemctl restart <unit>`; confirm one successful synthetic operation.
5. Revoke the old key/secret, and record the rotation (date, which secret, who) in the incident log.
