# KendraFi

**Zero-Trust Multi-Agent Cooperative Risk & Programmable B2B Escrow Protocol for Bangladesh SME Working Capital**

*International AI Builders Congress 2026 (CloudCamp Bangladesh · Daffodil International University, Dhaka) — FinSphere AI · SME Capital Engine*

![Next.js 15](https://img.shields.io/badge/Next.js-15_App_Router-000000?logo=nextdotjs&logoColor=white)
![FastAPI](https://img.shields.io/badge/FastAPI-Python_Core-009688?logo=fastapi&logoColor=white)
![Solidity 0.8.20](https://img.shields.io/badge/Solidity-0.8.20_(paris)-363636?logo=solidity&logoColor=white)
![Supabase + Prisma 7](https://img.shields.io/badge/Database-Supabase_Postgres_+_Prisma_7-3FCF8E?logo=supabase&logoColor=white)
![Bilingual EN + বাংলা](https://img.shields.io/badge/UI-Bilingual_EN_%2B_বাংলা-0F766E)

---

KendraFi helps small merchants in Bangladesh access working-capital restock loans without traditional credit bureau histories. Inspired by the Grameen *Kendra* (peer-guarantee centre) model, KendraFi pairs **autonomous peer-guarantee agent workflows** with **human neighbour-shop bidding, savings groups, and progressive lending**—backed by deterministic NumPy risk math, cryptographic solvency proofs, and strict zero-trust controls.

> [!IMPORTANT]
> **Truth Boundaries & Scope**
> - **Valueless test tokens only:** On-chain escrow uses valueless test `BDTc` with no fiat backing, redemption, sale, or real-money claim (Bangladesh Bank FE Circular 24/2022).
> - **Off-chain test ledger (`SANDBOX_LEDGER`):** Human peer bidding, shop wallets, payouts, repayments, defaults, and Grameen features operate purely in KendraFi's Postgres test ledger—no real money moves and nothing from those flows settles on-chain.
> - **Zero LLM math:** All financial calculations (DSCR, CV, bid clearing, repayment splits, default calls, savings splits, and loan ceilings) execute exclusively in pure NumPy / `Decimal` inside [`api/core/risk_engine.py`](api/core/risk_engine.py).
> - **Synthetic simulation:** The 1,000-Kendra / 5,000-merchant study is a **synthetic mechanism simulation**, not an empirical field study or live federation.

---

## Live Dashboard

![KendraFi Live Dashboard — Overview](docs/assets/dashboard-overview.png)

*Live Overview screen captured from `http://localhost:3000` (Flag theme, English mode — bilingual `EN + বাংলা` toggle in the header).*

![KendraFi Live Workspace — 5-Shop Peer Guarantee & Verification](docs/assets/dashboard-workspace.png)

*Live Workspace view showing the 3-step request, 5-shop peer guarantee graph, and zero-trust verification checklist.*

---

## Two Coexisting Regimes

KendraFi supports two clearly separated economic regimes in the same modular monolith:

| Feature | Autonomous Agent Protocol & Guided Demo (`contract pack v1.1`) | Human Peer Bidding, Wallets & Grameen (`rate-table v1.2`) |
| :--- | :--- | :--- |
| **Governing ADR** | [`ADR-0006`](docs/decisions/ADR-0006-bounded-autonomy-protocol.md) | [`ADR-0008`](docs/decisions/ADR-0008-human-peer-bidding.md) · [`ADR-0009`](docs/decisions/ADR-0009-grameen-features.md) |
| **Participants** | 5 autonomous merchant agents (`AGT-01`–`AGT-05`) | KYB-approved neighbour shops in a community |
| **Pricing & Caps** | 12.50% APR · 1.00% peer yield · 1.50% wholesaler MDR · **40%** max single-guarantor cap | Flat total rate ceiling (`DSCR × CV × tenor` band) · **60%** off-chain cap |
| **Capital Stack / Mode** | 90,462.33 BDT fully collateralized canonical fixture (owner-subsidized guarantee) | `SANDBOX_LEDGER` (test-ledger wallet entries, `SBX-` references) |
| **Settlement** | Full-terms EIP-712 consent + EntryPoint v0.7 UserOperations (`KendraEscrow.sol`) | 10 server-side gates → supplier payout (`LOAN_IN` → `SUPPLIER_OUT`) |
| **Default & Relief** | Ordinary default via `liquidateDefault`; relayer-only attested 14-day `extendMonsoonGrace` | Guarantee call + `200 bps` borrower fine + bilingual notifications; Grameen II reschedule |

### 1. Autonomous Agent Protocol & Guided Demo (`contract pack v1.1`)
- **5-State LangGraph FSM & 3-Round Contract Net Protocol:** Agents monitor inflows, sanitize voice/receipt inputs, run deterministic risk gates, negotiate peer guarantees, and lock full-terms consent.
- **Privacy & Verification:** `secp256k1` Pedersen commitments with 16-bit CDS94 disjunctive OR-Sigma range proofs (`v − T ≥ 0`), HMAC-SHA256 supplier blinding tokens, and local two-party logistic credit scoring.
- **Account Abstraction & Escrow:** Compiled `solc 0.8.20` (`paris` EVM for Base Sepolia & FISCO BCOS v3 compatibility) with `KendraEscrow.sol`, `AgentSessionAccount.sol`, and a serialized Node ERC-4337 worker submitting EntryPoint v0.7 UserOperations. Local development runs in honest offline simulation (`tx_hash = null`) until funded testnet deployment.

### 2. Human Peer Bidding, Wallets & Grameen Features (`rate-table v1.2`)
- **Shop Onboarding & Evidence:** KYB sign-up (NID, trade licence, community, MFS number), operator approval CLI, CSV MFS statement uploads, and supplier invoice parsing (Gemini 2.5 Flash optional, manual fallback always available).
- **Open Peer Bidding:** 2–4 neighbour shops bid guarantee share and rate across up to 3 rounds. Round 3 settles via `FAIR_SPLIT` (water-fill pro-rata up to the 60% cap + exact rate ceiling `c` keeping the weighted average within the borrower's limit). Optional `DEMO_AUTOPILOT="true"` steps a request to `AGREED` with every action labeled `Autopilot:`.
- **10-Gate Settlement & Wallets:** Verifies identical terms hash, engine re-clear consistency, caps, invoice ownership, deduplication, EIP-55 KYB supplier wallet, active `APPROVED` status, and clean group default history before paying the supplier directly. Equal daily instalments debit the borrower's test-ledger wallet (`BKASH`, `NAGAD`, `ROCKET`, `UPAY` simulated); defaults call guarantees, levy the 200 bps fine, and alert every party via the server-side bilingual inbox.
- **Grameen Cooperative Mechanics (`ADR-0009`, proposed constants pending sign-off):**
  - **Standing Groups & Kendra Centres:** 3–5 shops per group with a chair; community centres record weekly meeting attendance. Active group borrowers select guarantors from their group.
  - **Savings & Group Fund:** Weekly wallet deposits (`≥ ৳50`) split `80%` personal savings / `20%` emergency group fund (`risk_engine.savings_deposit_split`); chair can cover member arrears from the fund as a tracked advance.
  - **Progressive Loan Ceilings:** `৳50,000` first ceiling, `×1.5` after each on-time loan, `×1.0` after a late loan, reset & blocked after a default, capped at `৳500,000`.
  - **Flexible-Loan Reschedule (Grameen II):** Once per loan before grace ends, request 7–60 extra days; requires unanimous guarantor approval within 48 hours and pauses default while the vote is open.

---

## Architecture

```mermaid
flowchart TB
    Browser["Browser Client<br/>Next.js 15 App Router (EN + বাংলা)"]

    subgraph BFF["Next.js 15 Zero-Trust BFF (src/app/api/)"]
        Routes["Auth · Loan Requests · Groups · Savings · Wallet · Kendra"]
        HMAC["HMAC-SHA256 Signer<br/>30s Anti-Replay Window"]
    end

    subgraph Core["Python FastAPI Core Engine (api/)"]
        API["FastAPI App (api/index.py)<br/>25 Rate-Limited Routes"]
        Tier0["Tier 0 Perception & Firewall<br/>Injection Strip · KYB Whitelist"]
        Risk["Tier 2 Risk Engine (risk_engine.py)<br/>Pure NumPy / Decimal (Zero LLM Math)"]
        ZK["Layer 4 ZK Proofs (zk_fate_privacy.py)<br/>secp256k1 Pedersen + 16-bit CDS94"]
        FSM["LangGraph 5-State FSM<br/>3-Round Contract Net Protocol"]
    end

    Cron["Scheduled Cron<br/>/api/cron/close-rounds"]
    DB[("Supabase Postgres (RLS)<br/>Local SQLite WAL fallback in dev")]
    Worker["Linux ERC-4337 AA Worker<br/>(worker/src/server.js)"]
    Chain["KendraEscrow.sol & EntryPoint v0.7<br/>Base Sepolia / FISCO BCOS (paris)"]

    Browser --> Routes
    Cron --> Routes
    Routes --> DB
    Routes --> HMAC
    HMAC --> API
    API --> Tier0
    API --> Risk
    API --> ZK
    API --> FSM
    API --> DB
    FSM --> Worker
    Worker --> Chain
```

---

## Technology Stack

| Layer | Technology |
| :--- | :--- |
| **Frontend** | Next.js 15 (App Router), React 19, TypeScript (strict), Tailwind CSS 3, Lenis, Lucide icons, custom light design system (`DESIGN.md`), bilingual `EN + বাংলা` |
| **BFF & Auth** | Next.js API routes (`src/app/api/`), Supabase Auth (`@supabase/ssr`), HMAC-SHA256 Zero-Trust bridge (30s anti-replay) |
| **Core Engine & Risk** | Python 3.11+, FastAPI, Pydantic v2, LangGraph, pure NumPy & `Decimal` (`api/core/risk_engine.py`) |
| **Privacy & Cryptography** | `ecdsa` (`secp256k1` Pedersen + 16-bit CDS94 range proofs), `pycryptodome`, HMAC-SHA256 supplier tokens, EIP-712 typed data, EIP-55 checksums |
| **Smart Contracts** | Solidity `0.8.20` (`paris` EVM — no `PUSH0`), Foundry, `KendraEscrow.sol`, `AgentSessionAccount.sol`, `MockBDTc.sol` |
| **Account Abstraction Worker** | Always-on Node.js HTTP service (`worker/`) authenticating via HMAC-SHA256 for serialized EntryPoint v0.7 UserOperations (`ORIGINATE`, `REPAY`) |
| **Database & Persistence** | Supabase PostgreSQL with Row-Level Security (RLS) mapped via Prisma 7 (`@prisma/adapter-pg`); local SQLite WAL fallback for FastAPI dev |
| **Hosting & Scheduling** | Vercel (Next.js + lean Python serverless bundle `<65 MB`, excluding `scipy`/`sklearn`), Linux AA worker, Vercel Cron (`/api/cron/close-rounds`) |

---

## Security & Zero-Trust Guardrails

- **Zero LLM math:** Every financial ratio, fee, split, rate ceiling, and liquidation amount is computed deterministically in [`api/core/risk_engine.py`](api/core/risk_engine.py).
- **Zero-Trust BFF ↔ FastAPI bridge:** Every internal call is signed with HMAC-SHA256 (`X-ZeroTrust-Signature`, `X-ZeroTrust-Timestamp`) and rejected outside a 30-second anti-replay window.
- **Tier-0 perception firewall:** Prompt-injection patterns and non-KYB supplier wallets are intercepted and recorded in an immutable audit log before any risk or negotiation step runs.
- **Database isolation:** Private shop profiles, KYB documents, cashflow statements, wallets, savings, and loan ledgers use Supabase RLS (deny-all for public roles; service-side access only) with dual migrations in `prisma/migrations/` and `supabase/migrations/`.
- **Append-only audit & test ledgers:** `zerotrust_security_intercepts`, `wallet_entries`, `savings_entries`, `loan_disbursements`, `loan_repayments`, `guarantee_bids`, and `bid_events` preserve history rather than mutating balances in place.
- **Bounded autonomy & checksums:** On-chain session keys cap single-guarantor stake at 40% (`maxAlphaBps = 4000`), and all wallet addresses are normalized to EIP-55 before web3 use.

---

## Repository Structure

```text
KendraFi/
├── src/                        # Next.js 15 App Router UI + Zero-Trust BFF
│   ├── app/                    # Pages (/, /login, /signup, /profile, /team) & API routes
│   ├── components/             # Dashboard, Request money, Peer backing, Kendra, Defaults, Risk Study
│   ├── data/                   # UI fixtures & typed scenario structures
│   └── lib/                    # Prisma, Supabase, RBAC, HMAC bridge, peer bidding & Grameen domain libs
├── api/                        # Python FastAPI core engine (Tier 0–5)
│   ├── index.py                # 25 REST routes (health, quotes, bidding, Grameen, FSM, webhooks)
│   ├── agents/                 # Agent policy, signer, signature adapter & chain gateway
│   ├── core/                   # risk_engine.py, syndicate_fsm.py, zk_fate_privacy.py, persistence.py, ...
│   └── scripts/                # FSM trace exporter & synthetic Monte Carlo simulation CLI
├── contracts/                  # Foundry project (solc 0.8.20, paris EVM)
│   ├── src/                    # KendraEscrow.sol, AgentSessionAccount.sol, KendraTypes.sol, MockBDTc.sol
│   ├── script/                 # DeployKendra.s.sol
│   └── test/                   # KendraEscrow.t.sol
├── worker/                     # Standalone Node ERC-4337 EntryPoint v0.7 AA worker
├── prisma/                     # Prisma 7 schema (34 models), migrations & seed script
├── supabase/migrations/        # Matching Supabase Postgres SQL migrations + RLS policies
├── admin/                      # Handoff spec pack (01–08) for the upcoming Admin Panel (not yet built)
├── architecture/               # Feature-by-feature system specs (01–12) & simulation.html
├── mcp-server/                 # Stdio MCP server (kendrafi_mcp.py)
├── scripts/                    # Verification, deployment, audio, sandbox & shop-review CLI tools
├── tests/                      # pytest (API/risk/contracts), Vitest (auth/UI/AA), Playwright E2E
└── docs/                       # Specs, ADRs, contract pack v1.1 + rate-table v1.2, traces & runbooks
```

---

## Quick Start

> For full local dev setup (including test agent signing keys, CSV statement format, and the KYB shop-review CLI), see [`docs/RUNNING_LOCALLY.md`](docs/RUNNING_LOCALLY.md).

### Prerequisites
- **Node.js** 20+ and npm
- **Python** 3.11+
- *Optional:* **Foundry** (`forge`) for contract tests, **Docker** for `npm run test:auth`

### 1. Install dependencies & configure environment

```bash
npm install

# Install lean Python backend dependencies
python -m pip install -r api/requirements.txt

# Create your local env file (never commit it)
cp .env.example .env
```

Set a shared `ZEROTRUST_INTERNAL_HMAC_SECRET` (used by both Next.js and FastAPI) and `PYTHON_RISK_ENGINE_URL="http://127.0.0.1:8000"`. Add Supabase URL/keys for auth, onboarding, wallets, and Grameen features. Optional demo flags: `DEMO_AUTOPILOT="true"` (1-click neighbour autopilot in local demos) and `GEMINI_API_KEY` (invoice OCR parsing).

### 2. Generate Prisma client & apply migrations (when Supabase is connected)

```bash
npx prisma generate
# Apply SQL migrations in supabase/migrations/ (or: npx prisma db push)
npm run generate:sandbox
```

### 3. Run both services

**Terminal 1 — FastAPI core engine (`http://127.0.0.1:8000`):**
```bash
python -m uvicorn api.index:app --host 127.0.0.1 --port 8000 --reload
```

**Terminal 2 — Next.js frontend & BFF (`http://localhost:3000`):**
```bash
npm run dev
```

### 4. Smoke check
- `GET http://127.0.0.1:8000/api/health/live` → `{"status":"live"}`
- `GET http://127.0.0.1:8000/api/health` → verifies DB reachability (`sqlite_wal` locally, `supabase_postgres` in production)
- `GET http://localhost:3000/api/kendra/state` → confirms the HMAC-signed Next.js → FastAPI bridge is `OPERATIONAL`

> **Navigating the app:** Signed-out visitors see **Overview**, **Workspace** (guided demo scenarios on one page), and **Risk Study**. Signed-in approved shops unlock the full journey: **Dashboard → Request money → Peer backing → Safety & payment → Repayment → Guarantees → Kendra → Defaults → Bidding history → History**.

---

## Commands & Verification

| Command | Purpose |
| :--- | :--- |
| `npm run dev` | Start Next.js 15 development server |
| `npm run build` | Generate Prisma client and build Next.js production bundle |
| `npm run typecheck` | Run strict TypeScript check (`tsc --noEmit`) |
| `npm run lint` | Run ESLint across `src/` |
| `npm run format:check` | Check Prettier formatting |
| `npm run test:api` | Run Python `pytest` test suite (via `scripts/run-python.js`) |
| `npm run test:ui` | Run Vitest frontend unit tests (`tests/frontend/`) |
| `npm run test:aa` | Run Vitest ERC-4337 AA worker tests (`tests/aa/`) |
| `npm run test:auth` | Run Vitest auth/RLS/RBAC integration tests (requires Docker) |
| `npm run test:e2e` | Run Playwright end-to-end tests |
| `forge test` *(in `contracts/`)* | Run Solidity contract tests (`solc 0.8.20`, `paris`) |
| `npm run worker:build` / `worker:start` | Build and start the standalone ERC-4337 AA worker |
| `npm run generate:sandbox` | Regenerate sandbox datasets |
| `python mcp-server/kendrafi_mcp.py` | Start the stdio MCP server (see [`mcp-server/README.md`](mcp-server/README.md)) |

---

## Documentation & Governance

| Resource | Description |
| :--- | :--- |
| [`CLAUDE.md`](CLAUDE.md) | Frozen stack, engineering rules, working loop, and current phase |
| [`CONTEXT.md`](CONTEXT.md) | Master protocol specification governed by `ADR-0006` |
| [`DESIGN.md`](DESIGN.md) | Light design system, typography, tokens, and component standards |
| [`POSITIONING.md`](POSITIONING.md) | Competition positioning and innovation framing |
| [`docs/superpowers/contracts/`](docs/superpowers/contracts/README.md) | Frozen contract pack v1.1 and [`rate-table-v1.2.json`](docs/superpowers/contracts/rate-table-v1.2.json) |
| [`docs/decisions/`](docs/decisions/) | Architecture Decision Records (`ADR-0001` through `ADR-0009`) |
| [`docs/architecture.md`](docs/architecture.md) · [`docs/system-design.md`](docs/system-design.md) | Component diagrams, layer rationale, and system design |
| [`architecture/`](architecture/README.md) | Feature-by-feature specs (`01-platform.md` – `12-grameen.md`) |
| [`docs/RUNNING_LOCALLY.md`](docs/RUNNING_LOCALLY.md) | Full local guide, dev signing keys, CSV format & KYB review CLI |
| [`docs/THREAT_MODEL.md`](docs/THREAT_MODEL.md) · [`docs/runbooks/`](docs/runbooks/) | Threat model and deploy, backup, incident & rollback runbooks |
| [`admin/`](admin/README.md) | Complete handoff pack (`01`–`08`) for building the Admin Panel |

---

## Roadmap Note

- **Admin Panel** ([`admin/README.md`](admin/README.md)): Specification and security/audit design complete; implementation pending.
- **Public Testnet Settlement:** `KendraEscrow.sol` and `AgentSessionAccount.sol` compile and pass Foundry/PyEVM verification; live Base Sepolia deployment awaits funded relayer gas and Linux AA worker provisioning.
- **Grameen Rule Sign-Off:** `rate-table-v1.2.json → grameen` constants remain marked `PROPOSED` until signed off by the integration coordinator.
