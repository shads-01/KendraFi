# Running KendraFi on your machine

KendraFi has two parts that run side by side:

| Part | What it is | Address |
|---|---|---|
| Backend | Python FastAPI risk engine and agents (`api/`) | http://127.0.0.1:8000 |
| Frontend | Next.js website and BFF API routes (`src/`) | http://127.0.0.1:3000 |

The browser only talks to the frontend. The frontend calls the backend over HMAC-signed requests, so **both
must share the same `ZEROTRUST_INTERNAL_HMAC_SECRET`**.

Locally, settlement runs in **offline simulation** and MFS payments go through the **MFS sandbox**. The page
says so in its environment ribbon. Nothing here moves real money.

## 1. Prerequisites

- Node.js 20+ (tested on 24) and npm
- Python 3.11+ (tested on 3.14)
- Optional: Foundry (`forge`) for the contracts, Docker for `npm run test:auth`

## 2. One-time setup

```bash
cd KendraFi
npm install

python3 -m venv .venv
.venv/bin/python -m pip install -r api/requirements.txt
```

Copy the env template and fill in the values you have (Supabase URL and keys for sign-in, and so on):

```bash
cp .env.example .env.local
```

`.env.local` is git-ignored. Never commit it.

### Local agent signing keys

The five agents (AGT-01 … AGT-05) each need a signing key. For local work, use the public **test** keys from
the test suite. They are valueless and must never be used on a real chain:

```bash
.venv/bin/python -c "from tests.agents.support import DEV_AGENT_KEYS as K; [print(f'export AGT_0{a[-1]}_SESSION_PRIVATE_KEY={k}') for a, k in K.items()]" > .dev-agent-keys.env
```

`.dev-agent-keys.env` matches the `*.env` rule in `.gitignore`, so it stays local.

## 3. Start the backend (terminal 1)

```bash
. ./.dev-agent-keys.env
export ZEROTRUST_INTERNAL_HMAC_SECRET=kendrafi-local-dev-hmac-secret
export KENDRA_STATE_DB_PATH=$HOME/.kendrafi-local.db    # local SQLite ledger, kept outside the repo
# optional: export GEMINI_API_KEY=...                    # better text/voice parsing; without it a local parser is used

.venv/bin/python -m uvicorn api.index:app --host 127.0.0.1 --port 8000 --reload
```

Check it: `curl http://127.0.0.1:8000/api/health/live` should return HTTP 200.

## 4. Start the frontend (terminal 2)

```bash
export ZEROTRUST_INTERNAL_HMAC_SECRET=kendrafi-local-dev-hmac-secret   # same value as the backend
export PYTHON_RISK_ENGINE_URL=http://127.0.0.1:8000

npm run dev -- -H 127.0.0.1 -p 3000
```

Open http://127.0.0.1:3000.

## 5. Using the site

- **Signed out** you get the public demo: **Overview**, **Workspace** (every step on one page, sandbox shops,
  guided scenarios and example inputs) and **Risk Study**.
- **Signed in** you land on the **Dashboard**; the header then has one page per loan step plus **History**.
  **Request money** is your shop's real request, with no sample data:
  1. **Sales history**: upload 30–180 days of your bKash / Nagad statement as CSV with the header
     `date,direction,amount,counterparty` (direction `IN`/`OUT`, or credit/debit; dates `YYYY-MM-DD` or
     `DD/MM/YYYY`), plus your daily household cost in taka. Counterparties are hashed before they are stored.
     The risk engine reads this statement, not sandbox data.
  2. **Supplier invoice**: upload a photo or PDF (≤ 4 MB). With `GEMINI_API_KEY` set in `.env.local`, Gemini 2.5
     Flash reads the seller, invoice number, date, lines and printed total; without it you type them. You choose
     the KYB-registered supplier to pay; loans pay registered suppliers only.
  3. **Loan terms**: amount (≤ the printed total), 7–90 days, an optional note. "Get my quote", then hold to sign.
  Your shop's AI agent takes borrower seat AGT-01; the other four seats are the sandbox peers that back the loan.
- Grace, default and appeal endorsement need sign-in. The guarantor inbox only shows shops your organization owns.

### Shop sign-up and review

New shop owners register at http://127.0.0.1:3000/signup with full name, date of birth, MFS number, NID number,
shop name, community (Karwan Bazar for now), shop address/stall, trade licence number, the trade licence and
both sides of the NID card. The shop stays **pending review** and cannot request a loan until a reviewer approves it.

Reviewers work in the admin panel at http://127.0.0.1:3000/admin (sign in with a platform admin account, see below):

1. Open **KYB review**, pick a shop, and open each of the three documents. Opening a document is recorded in the
   audit log; a verify or reject decision is bound to the exact copy you saw.
2. Verify or reject each document with a note, then **Approve shop** once all three are verified (or **Request
   re-upload** for rejected documents).
3. Every decision, reveal and suspension is written to `admin_audit_log` with your reason.

The old direct-SQL review script (`scripts/review-shop.mjs`) has been retired. There is no unaudited review path.

**Legacy shops** approved before the review trail existed appear under **KYB review → Legacy backlog**. Confirm the
review, or reject the shop, from that view.

### Platform admin accounts (admin panel P0)

Admin staff sign in with a **dedicated** email. Never reuse a shop owner's or team member's email: the command
refuses any email or Supabase identity already attached to an account. Each staff member gets an operations-only
organization with no shop, a `VIEWER` team row (only so sign-in works) and a platform grant in `platform_admins`.
Platform authority comes only from that grant. Both commands need `DATABASE_URL`, `SUPABASE_URL` and
`SUPABASE_SERVICE_ROLE_KEY` in `.env.local`, and both write an append-only `admin_audit_log` row in the same
transaction as the change.

```bash
# First account: must be SUPER_ADMIN, and only while no active SUPER_ADMIN exists.
npm run admin:provision -- --email ops-lead@example.com --role SUPER_ADMIN --name "Ops Lead"
# Later staff (REVIEWER, SUPPORT, AUDITOR) need an active SUPER_ADMIN to exist.
npm run admin:provision -- --email reviewer@example.com --role REVIEWER --name "KYB Reviewer"
```

- If the email has no Supabase identity yet, Supabase sends an invitation and the staff member sets their own
  password. No password or token is ever printed.
- Provisioning writes `ADMIN_BOOTSTRAP` (system actor; `meta.first` marks the first SUPER_ADMIN).
- A second SUPER_ADMIN is refused until the P2 admin-management screen exists.
- Re-provisioning an email whose grant was disabled is refused in P0 (one grant per user row).

Offboarding:

```bash
npm run admin:disable -- --email reviewer@example.com --reason "Left the KYB team"
```

- Disabling sets `disabled_at` and writes `ADMIN_DISABLE` with the reason (5–500 characters). It then revokes
  every Supabase session for that account. The admin guard denies a disabled grant on the very next request.
- The public user row is never soft-deleted.
- The last active SUPER_ADMIN is refused. Break-glass only, with the operator accountable for it:
  `npm run admin:disable -- --email ops-lead@example.com --reason "Account compromised" --force-last-super-admin`
  records `meta.emergency = true`. Provision a new SUPER_ADMIN straight away, since none is active afterwards.

In production every admin must enrol TOTP MFA at `/admin/mfa` before any other admin page opens.
`ADMIN_REQUIRE_MFA="false"` is honoured only when `NODE_ENV` is `development` or `test`.

## 6. Checks before you call a change done

```bash
npm run lint
npx tsc --noEmit
.venv/bin/python -m pytest tests/ -q      # 5 evidence-gate tests stay red until real testnet/user evidence exists
npm run test:ui                            # frontend unit tests
npx vitest run --config tests/part4/vitest.unit.config.ts
npm run test:aa
npm run test:e2e                           # Playwright; starts its own servers, so stop yours first (ports 3000/8000)
(cd contracts && forge test)
```

After a test run, restore the files it regenerates:

```bash
git checkout -- api/data/mfs_lifecycle_demo.db api/data/mfs_lifecycle_results.json next-env.d.ts contracts/foundry.lock
```

## 7. Troubleshooting

| Symptom | Fix |
|---|---|
| Frontend shows 401/403 or "signature" errors on every request | The two terminals have different `ZEROTRUST_INTERNAL_HMAC_SECRET` values |
| "Invalid API key" lines in the backend log | The Supabase service key in `.env.local` is wrong or missing. Local flows still work; only the event log can't be saved |
| Requests fail with missing agent key / signature errors | You didn't source `.dev-agent-keys.env` in the backend terminal |
| `EADDRINUSE` on 3000 or 8000 | Another server is already running. Stop it (Ctrl-C in its terminal) |
| `npm run test:e2e` hangs or fails at start | Your dev servers are holding ports 3000/8000. Stop them first |
