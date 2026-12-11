# useImplement.md: Making the KendraFi User Page Real

> **Audience:** the KendraFi team building the user-facing app (Leads 1–5 and the integration coordinator).
> **Status:** plan, 2026-12-11. Nothing here is built yet unless marked **EXISTS**.
> **Governs:** the user page (`/` → Workspace tab), its sub-flows, and the sandbox it runs against.
> **Precedence:** `CONTEXT.md`, ADR-0006 and contract pack v1.1 win over this file. Every number below comes from the pack or from a live response.

---

## 0. The goal in one paragraph

Today the Workspace looks live, but much of it is a scripted demo. Timers drive the progress rail. Safety gates, guarantor names, shares, cash reserves, the APR label and the "hold to approve ৳45,000" button are hard-coded. Repayment is one button that marks a loan repaid. This plan turns every screen into a working product for **four real roles**: shop owner (borrower), neighbouring guarantor, wholesale supplier and operator/judge. It also defines a **sandbox network** in which every component does real work: real transactions on a real EVM, real signatures, real HMAC-signed provider callbacks and real weather data. **Only the money is valueless (test BDTc)**, and each external provider is a sandbox that follows that provider's own documented protocol. Nothing on screen may come from a constant when a server can produce it, and anything that is not live says so on screen.

---

## 1. Ground rules (non-negotiable, from CONTEXT.md §0, §7 and ADR-0006)

1. **Zero LLM math.** Gemini/Whisper may only turn voice, photos and text into raw fields. Every BDT figure, ratio, stake and utility comes from `api/core/risk_engine.py` or the contract. The browser does **no** financial arithmetic: no `grossRepayment * 0.4`, and no yield formula.
2. **No static fallback evidence.** If a response doesn't contain a value, the UI shows `NOT_PRODUCED` or an empty state, never a canonical number.
3. **No success before proof.** A transaction is shown as settled only after a confirmed receipt and a post-state read. A timeout shows **Pending** (`CHAIN_SETTLEMENT_PENDING`), never Paid.
4. **Every surface carries its mode.** Each screen shows where its data came from: local chain, Base Sepolia, offline simulation, MFS sandbox, test weather attestor. A server endpoint reports the mode; the client never guesses it.
5. **Valueless test BDTc only.** No sale, redemption, fiat link or "real money" wording anywhere.
6. **Retired claims stay retired.** No Nash equilibrium, no bailout, no "empirical backtest" and no positive cash utility for the canonical guarantors. Say `QUORUM_LOCKED`, show the 400 BDT owner subsidy, and say "synthetic mechanism simulation".
7. **Bilingual.** Every user-facing string ships in EN and Bangla (`Hind Siliguri`, line height ≥ 1.6). No text below 12 px (DESIGN.md §2).
8. **EIP-55 everywhere.** Wallet addresses are checksummed server-side before any web3 call or display.
9. **Every new endpoint has** input validation, an auth check, an authorization check (org-scoped, `requirePermission`) and tests (CLAUDE.md Rules).

---

## 2. What is static or dummy today (audit)

Source: a read of `src/app/page.tsx` and `src/components/CommandCenterScreen.tsx` on `origin/main` `c9ebe8c`. Every row must be fixed or deleted.

### 2.1 Page shell (`src/app/page.tsx`)

| # | Where | What is fake | Replace with |
|---|---|---|---|
| S1 | `page.tsx:264-281`, `346-361` | The progress rail (1 → 4) advances on `setTimeout` timers, so it doesn't reflect real progress | Real FSM events streamed per facility (§6) |
| S2 | `page.tsx:696-709` | The header status reads "Approved · 4 of 5 signed" or "Blocked · Unregistered seller" based on the **scenario id**, not the result | `receipt.status` → bilingual label map |
| S3 | `page.tsx:729-734` | The brand seal shows `signed={4}` unless the scenario is "blocked" | `receipt.signers.length` |
| S4 | `page.tsx:847-864`, `927-934` | The network badge and footer say "Offline Simulation" or "12.50% APR · 1.68×" as fixed text | `GET /api/kendra/environment` + the facility's own APR/DSCR |
| S5 | `page.tsx:569` | The MFS installment sends a fixed `msisdn_masked: "017XX-XXX890"` | The masked number from the merchant's linked MFS agreement |
| S6 | `page.tsx:472-539` | "Run 30-day repayment" calls `/api/kendra/repay`, a simulated sweep that the live gateway now refuses (`REPAYMENT_NEEDS_MFS_RECEIPTS`) | The real repayment flow in §5.6 |

### 2.2 Step 1 · Borrower Request (`CommandCenterScreen.tsx:471-798`)

| # | Where | What is fake | Replace with |
|---|---|---|---|
| B1 | `:474-494` | The merchant's name, owner, market, badge and initials come from `SCENARIOS[scenario].merchant`, even for a custom request | The signed-in user's shop profile (`kendra_agents` row) |
| B2 | `:497-583` | The voice note plays a pre-recorded file with a fixed quote, and the waveform has fixed heights (`WAVE_BARS`) | Record with `MediaRecorder` → Tier 0 transcription; the waveform comes from the live `AnalyserNode` |
| B3 | `:609, 621, 634, 721` | Every custom request is sent as `borrowerAgentId: "AGT-01"` | The signed-in shop's own agent id |
| B4 | `:689` | `rec.lang = isBn ? "bn-BD" : "bn-BD"`: English dictation is impossible (a bug) | `isBn ? "bn-BD" : "en-US"` |
| B5 | `:87-91` | Amount and supplier fall back to fixture values, and **every** supplier is labelled "(Verified Supplier)" | Values from the response only; "Verified" only when the KYB registry says so |
| B6 | `:791` | "Average daily sales" is a static string | `risk_report` inflow mean, labelled with its data source |
| B7 | `:96` | Raw OCR falls back to a fixture text | `extracted_intent.raw_ocr_text` only |
| B8 | `:141-143` | Fake facility ids (`INV-2026-DHAKA-001`, …) when there is no receipt | No id → no facility actions shown |

### 2.3 Step 2 · Peer Backing (`:803-1131`)

| # | Where | What is fake | Replace with |
|---|---|---|---|
| P1 | `:810-818` | The chain mark shows `signed={4}`, and the badge shows `active.quorum.coveragePct` from fixtures | Votes and signers from the response |
| P2 | `:877-911` | The pentagon lines are drawn by scenario, not by who actually backed the loan | Lines only from the borrower to agents with a stake > 0 |
| P3 | `:946-956`, `:964-971` | Node captions and the centre hub fall back to fixture shares and "4 of 4" | Votes only; before a run, "Not yet asked" |
| P4 | `:1010-1013` | "Cash reserve" shows a fixed `bufferBdt` from `kendraData.ts` | Each agent's live policy/evidence from `GET /api/kendra/agents/:id/public` |
| P5 | `:1018-1036` | Amount backed and net return fall back to fixture stake and utility | The vote's `stake_bdt` and `expected_cash_utility_bdt` + `authorized_subsidy_bdt` |
| P6 | `:1063-1130` | The collateral drawer hard-codes Nasrin/Fatema/Kamal at 40/35/25% and **computes yield in the browser** | `peer_votes[]` and the repayment's `peer_yield_distribution` from the server |

### 2.4 Step 3 · Safety & Payment (`:1136-1875`)

| # | Where | What is fake | Replace with |
|---|---|---|---|
| G1 | `:1370-1441` | **All four safety gates are static** (`active.firewall`): they show "pass" whatever happened | Gates built from `risk_report`, `intercept_logs`, the KYB lookup and signer proofs (§5.5) |
| G2 | `:1264-1273` | Scenario alerts come from fixture text | Alerts from `intercept_logs[].reason` + bilingual reason map |
| G3 | `:1172-1177` | The shopkeeper receipt stamps **"Paid"** before anything has run | The stamp follows the durable state: Pending / Active / Repaid / Blocked / Defaulted |
| G4 | `:1203-1212`, `:149-172` | The receipt and the downloaded voucher hard-code "Nasrin 40% · Fatema 35% · Kamal 25%" and "12.50% APR" | Votes and terms from the facility; the voucher becomes a signed PDF with a QR code (§5.10) |
| G5 | `:1310-1311`, `:1321` | The labels "12.50% APR" and "Supplier discount (1.50%)" are fixed | Signed terms (`terms.peerYieldAprBps`, the pack APR) + the server-computed MDR |
| G6 | `:1339-1351` | The settlement subtitle always says "Offline PyEVM Simulation", even on a live run | The settlement mode from `tx_result.tx_mode` |
| G7 | `:1746-1784` | "Hold 1.2s to approve ৳45,000" is a hard-coded amount and **triggers the repay sweep** | Hold-to-sign becomes the borrower's consent to the quoted terms (§5.3.4) |
| G8 | `:1710-1723` | The installment button is always bKash and uses a client-computed daily amount | The provider from the linked agreement; the amount from the server schedule |
| G9 | `:136-138`, `:1643` | The appeal reason and evidence note are pre-filled text | Empty inputs, with evidence uploads |
| G10 | `:1661-1694` | **The borrower can click "Endorse" for AGT-04, AGT-02 and AGT-03**: fake guarantor consent | Endorsement only from the guarantor's own signed-in inbox (§5.9) |
| G11 | `:1786-1794` | "Back to approved rice restock" assumes a fixture scenario | "Start a new request" |
| G12 | — | No UI for monsoon relief, default, reconcile or pending chain status, although the backend has them | §5.7, §5.8, §6 |

### 2.5 Wider gaps

- **No auth on the money paths.** `/api/kendra/*` is a public prefix (`src/middleware.ts:16`), so anyone can originate or repay any facility. Real use needs sign-in and org scoping.
- **Risk reads a JSON sandbox, not the shop's books.** `risk_engine.py:544,692` and `syndicate_fsm.py:217` read `api/data/dhaka_kendra_90d.json`. The `merchant_private_cashflows` table (RLS, service role only) exists but nothing reads it.
- **Live progress has nowhere to come from.** `supabaseBrowser` exists (`src/lib/supabase-browser.ts`) but no screen subscribes, `/execute` is one blocking call, and the FSM event insert silently fails (missing `organization_id`; 0 rows in the live table).
- **No create route for shops.** `/api/org/agents` has only `GET`; `[agentId]` has `GET`/`PATCH` (buffer only)/`DELETE`.
- **Tier 0 is text only.** `ExecuteScenarioRequest` has no image or audio field, although CONTEXT.md promises receipt OCR and Bangla voice.

---

## 3. The product: four roles, one network

```
                        ┌────────────── KendraFi Sandbox Network (§7) ──────────────┐
  দোকান  Shop owner  ───► │ Next.js BFF ─HMAC─► FastAPI (Tier 0/2, agents, FSM)        │
  জামিনদার Guarantor ───► │        │                 │            │                     │
  পাইকার Supplier    ───► │  Supabase (auth, RLS,   AA worker ──► EntryPoint v0.7 ──►   │
  পর্যবেক্ষক Operator ───► │   realtime, ledger)       (single     KendraEscrow, BDTc   │
                        │                           relayer)     (Anvil 31337 or       │
                        │  MFS sandbox ◄─IPN─┘   Weather attestor    Base Sepolia)       │
                        └─────────────────────────────────────────────────────────────┘
```

| Role | Who in real life | What they do on KendraFi | Spec §16 mapping |
|---|---|---|---|
| **দোকান · Shop owner (borrower)** | Rahim at Karwan Bazar | Links a shop, imports MFS history, sets a repayment allowance, asks for stock credit, signs, repays, appeals | Merchant: request, mandate, consent, status, repayment, appeal |
| **জামিনদার · Guarantor** | Nasrin, a neighbour pharmacist | Sets her agent's mandate (max share, minimum yield, risk limit, subsidy cap), watches her liabilities, revokes, votes on appeals | Guarantor: policy, liability, evidence, explicit consent, outcome |
| **পাইকার · Supplier** | Meghna Group Wholesale | Confirms the invoice and delivery, sees the payout land in its wallet | Supplier: invoice/delivery and settlement verification |
| **পর্যবেক্ষক · Operator / judge** | Competition judge, ops staff | Runs guided scenarios, sees full evidence, health, chain mode, intercepts | Judge/operator: full protocol and evidence view |

**Identity model.** One Supabase user belongs to one organization (existing single-org rule). An organization owns one or more `kendra_agents` (shops). A role-space is chosen by what the org owns: an org with a borrowing shop sees **দোকান**, an org whose agent guarantees others also sees **জামিনদার**, a KYB supplier org sees **পাইকার**, and the `OPERATOR` capability unlocks **পর্যবেক্ষক**. Agents act autonomously inside the owner's mandate. Humans set mandates, consent to their own loans, and revoke. No human clicks "approve" for someone else's agent (spec §24.2).

**Demo seeding (labelled).** For the contest, seed script `scripts/seed_sandbox_network.py` creates five orgs, one per persona AGT-01…05. It gives them their pack wallets and imports each persona's 90-day flows from `dhaka_kendra_90d.json` into `merchant_private_cashflows`, with `source = 'SYNTHETIC_SANDBOX_2026'`. The `arkosaha61005@gmail.com` account is attached to the AGT-01 org as OWNER and to the operator capability. Every screen showing these flows carries the badge **"Synthetic sandbox data · সিন্থেটিক নমুনা তথ্য"**.

---

## 4. The complete lifecycle

### 4.1 State machine (durable states from `interface-v1.json`)

```mermaid
stateDiagram-v2
    [*] --> DRAFT: shop submits request
    DRAFT --> BLOCKED_ADVERSARIAL: Tier 0 injection or unregistered supplier
    DRAFT --> INSUFFICIENT_EVIDENCE: missing or thin cash-flow evidence
    DRAFT --> SYBIL_WASH_COLLUSION_HOLD: entropy / circular transfers
    DRAFT --> NEGOTIATING: DSCR ≥ 1.25, owner consent signed
    NEGOTIATING --> NO_DEAL: no full-coverage allocation
    NEGOTIATING --> READY_FOR_CHAIN: QUORUM_LOCKED (4 EIP-712 signatures)
    READY_FOR_CHAIN --> CHAIN_SETTLEMENT_PENDING: UserOperation sent
    CHAIN_SETTLEMENT_PENDING --> ACTIVE: receipt + post-state read
    CHAIN_SETTLEMENT_PENDING --> CHAIN_SETTLEMENT_FAILED: reverted / never received
    ACTIVE --> OFFCHAIN_PAID: MFS installments cover gross repayment
    OFFCHAIN_PAID --> REPAID: borrower-funded on-chain repay confirmed
    ACTIVE --> GRACE_EXTENDED: attested monsoon extension (+14 days, once)
    GRACE_EXTENDED --> OFFCHAIN_PAID
    ACTIVE --> DEFAULTED: after dueAt + grace, liquidateDefault confirmed
    GRACE_EXTENDED --> DEFAULTED
    BLOCKED_ADVERSARIAL --> [*]: appeal is non-overridable
    INSUFFICIENT_EVIDENCE --> NEGOTIATING: 2-of-3 guarantor appeal + new evidence
```

### 4.2 Happy path, end to end

```mermaid
sequenceDiagram
    actor Shop as দোকান (Rahim)
    participant UI as Workspace
    participant BFF as Next BFF (auth + HMAC)
    participant API as FastAPI (Tier0/Tier2/agents)
    participant G as Guarantor agents
    participant W as AA worker
    participant C as KendraEscrow
    actor Sup as পাইকার (Meghna)
    Shop->>UI: voice / invoice photo / form
    UI->>BFF: POST /api/kendra/quote
    BFF->>API: Tier 0 extract + firewall + DSCR (no CNP, no chain)
    API-->>UI: quote (terms, schedule, DSCR, data source) + quote_hash
    Shop->>UI: hold-to-sign (consents to quote_hash)
    UI->>BFF: POST /api/kendra/facilities {quote_hash}
    BFF->>API: start run → 202 {facility_id}
    API-->>UI: FSM events (realtime): CFP → bids → re-price → QUORUM_LOCKED
    API->>G: CFP with full draft terms
    G-->>API: signed bids / abstentions (own policies)
    API->>W: ORIGINATE UserOp (idempotency key)
    W->>C: EntryPoint.handleOps → executeSyndicateEscrow
    C-->>Sup: netSupplierPayout (BDTc) to KYB wallet
    W-->>API: receipt + post-state → ACTIVE
    API-->>UI: ACTIVE, tx hash, explorer link
    Sup->>UI: confirms delivery (signed)
```

---

## 5. Screen-by-screen specification

Every screen lists **inputs**, **server calls**, **what it shows**, its **states**, and **done when**. Endpoints marked **NEW** are specified in §8.

### 5.1 Onboarding · "আপনার দোকান যুক্ত করুন" (Link your shop)

Reached after sign-up when the org has no agent.

1. **Shop profile.** Shop name (EN/BN), market (Karwan Bazar, Islampur, Shyamoli, Dhanmondi, Patuatuli, other), business type, owner name. Saved to `kendra_agents` via `POST /api/org/agents` (**NEW** create route; `agent:create` already exists in RBAC).
2. **Smart account.** The server derives an `AgentSessionAccount` address and session key for this agent (local chain: deployed on the spot; Base Sepolia: only with fresh, protected keys). The UI shows the checksummed address and a copy button. Keys are never shown or sent to the browser.
3. **MFS link.** "bKash / Nagad / Rocket wallet linked?" starts the MFS sandbox agreement flow (§7.3): wallet number → OTP (shown in the sandbox phone inbox) → agreement id stored server-side. The UI shows only the masked number (`017XX-XXX890` style, masked by the server).
4. **Cash-flow history.** Upload a statement CSV exported from the MFS merchant app, *or* (sandbox) "Use my sandbox wallet history". The CSV is parsed **deterministically** (no LLM) into daily `inflow_bdt` / `outflow_bdt` rows in `merchant_private_cashflows`. The screen shows the row count, date range and a sparkline, with the badge `[ZERO-TRUST RLS ISOLATED — SERVER/EDGE ONLY]`. Raw rows never reach the browser; only the aggregates the risk engine publishes.
5. **Repayment allowance (spec §24.3).** The owner approves a bounded BDTc allowance from the shop's account to the escrow. This is one owner-signed transaction, so the session agent never gets unrestricted token authority.

**Done when:** a new user can go from sign-up to "ready to borrow" without any fixture, and the agent row, account address, MFS agreement and cash-flow rows all exist server-side.

### 5.2 Mandates · "এজেন্টের সীমা" (Agent limits)

One screen, two halves.

- **As borrower:** maximum principal per request, maximum tenor (≤ 180, schema limit), preferred suppliers (from the KYB registry).
- **As guarantor:** `max_alpha_bps` (hard cap 4000 = 40%), `min_yield_apr_bps`, `max_cv`, and an **authorized subsidy cap in BDT** (the honest form of the canonical 400 BDT owner subsidy), plus "pause my agent" and **"revoke session key now"** (an on-chain revocation via the worker; the UI waits for the receipt).
- Reads and writes `GET/PATCH /api/org/agents/:id/mandate` (**NEW**). Changes are versioned. A facility records the mandate version that each agent signed under, and the Peer Backing inspector shows it.

**Done when:** changing Nasrin's `max_alpha_bps` changes her next bid, and revoking her key makes her next consent fail with `MISSING_AGENT_CONSENT` (fault F06 already proves this on the backend).

### 5.3 Step 1 · Borrower Request · "ধাপ ১ · ঋণের অনুরোধ"

#### 5.3.1 Inputs (any one, combinable)
| Input | Real behaviour |
|---|---|
| **Speak (বাংলা / English)** | `MediaRecorder` captures audio. The live waveform comes from a Web Audio `AnalyserNode`. Audio goes to `POST /api/kendra/perception/audio` (**NEW**) → Tier 0 transcription. The browser's `SpeechRecognition` stays as an instant preview only. |
| **Invoice photo** | Camera or file (JPEG/PNG, ≤ 5 MB, EXIF stripped server-side) → `POST /api/kendra/perception/invoice` (**NEW**) → Tier 0 OCR. The photo is shown with the extracted lines highlighted. |
| **Type** | The existing textarea, with Bangla digits normalized server-side (`_normalize_bangla_digits` **EXISTS**). |
| **Form** | Amount, tenor (days) and a supplier picker that only lists `kyb_supplier_registry` rows. A manually typed wallet is accepted only so the firewall can reject it visibly. |

Preset chips ("Safe ৳25k rice", "Over-limit ৳2.5 lakh", "Prompt attack") stay, as **example inputs** that run the real pipeline. Each is labelled "উদাহরণ ইনপুট · Example input".

#### 5.3.2 Extraction preview (before anything is committed)
The extracted fields appear as editable chips: amount, tenor, supplier, items. The Tier 0 source is shown as `Gemini 2.5 Flash` or `Rule-based Bangla parser`, from `perception_source`. If the user edits a chip, the edited value goes in the next call and the extraction is marked "owner-corrected".

#### 5.3.3 Quote · "আপনার শর্ত" (`POST /api/kendra/quote`, **NEW**)
A dry run: Tier 0 → firewall → Tier 2 DSCR → pricing. **No CNP, no signatures, no chain.** It returns:
- principal, tenor, gross repayment, APR breakdown (8.50 + 0.40 + 1.40 + 2.20 = 12.50% from the pack), supplier MDR and net supplier payout, and the daily installment schedule (the last day absorbs rounding, as the economics example shows for 45,462.33);
- DSCR with its inputs (μ_in, μ_out, subsistence, σ, z) and **the data source and date range**;
- the projected capital stack (principal + full gross-repayment collateral);
- `quote_hash` (keccak of the canonical quote JSON) and `quote_expires_at` (15 min).
If the firewall or DSCR fails, the quote returns the block reason and the screen explains it (§5.5 gate rows). No request is created.

#### 5.3.4 Consent · "চেপে ধরে সই করুন" (hold to sign)
The hold-to-sign button now means exactly one thing: **"I, the owner, agree to these exact terms."** Its label shows the quoted principal from the response (never a constant). Completing the hold calls `POST /api/kendra/facilities` (**NEW**) with `quote_hash`. The server re-derives the quote, rejects a mismatch or an expired quote, records the owner's consent (user id, time, IP hash, quote hash), and starts the run asynchronously (`202 {facility_id}`). This matches BB R4 ("loan features communicated before consent").

**Done when:** a typed Bangla request for a custom amount and tenor flows through to a quote and a facility with **only** custom numbers on every panel. Playwright asserts that `45,462.33` never appears for a 25,000 BDT / 15-day request.

### 5.4 Step 2 · Peer Backing · "ধাপ ২ · প্রতিবেশীর জামিন"

Bound entirely to the live run (§6 event stream) and then to the final `EscrowExecutionResult`.

- **Round timeline.** R1 `CFP_BROADCAST` → each agent's `PROVISIONAL_BID` or abstention, as it arrives. R2 `DEFICIT_REALLOCATION` / `REPRICE_OFFER`. R3 `QUORUM_LOCKED` or `NO_DEAL`. Each row shows the agent, its decision, its stake and its utility breakdown (cash yield, expected loss, volatility cost, enforceable benefit, authorized subsidy), all from `cnp_negotiation_log[]`.
- **Pentagon.** Five nodes with the borrower at the top. A line is drawn only when that agent's final stake is above zero. Node rings show "asked → bid → signed" live. An abstaining node shows its reason (for example `CV 0.634 > 0.55`) from the vote.
- **Agent inspector.** The selected agent's **mandate version**, live policy limits, stake, share, cash yield, expected loss and subsidy used, plus its public reliability evidence summary (`GET /api/kendra/agents/:id/public`, **NEW**: aggregates only, never raw flows).
- **Coverage hub.** Σ stakes ÷ gross repayment, and "n of 3 guarantors signed", from the votes.
- **Privacy check tab (ZK).** Shown **only** when `zk_proof` exists and was verified. The full commitment hex is in a tooltip, with the note "verified off-chain; the chain binds the proof hash" (CONTEXT §4).
- **NO_DEAL.** A clear bilingual card: "প্রতিবেশীরা পুরো জামিন দিতে পারেনি · Neighbours could not cover the full amount". It shows the coverage reached, no escrow, and "Try a smaller amount" (which pre-fills the request at the amount the agents would cover, if the allocator returned one).

**Done when:** changing a guarantor's mandate visibly changes the bids in the next run, and nothing in this column renders before its event arrives.

### 5.5 Step 3 · Safety & Payment · "ধাপ ৩ · নিরাপত্তা ও পরিশোধ"

#### 5.5.1 Safety gates (rebuilt from evidence)
| Gate | Pass source | Block source | Plain-language line (EN / BN) |
|---|---|---|---|
| Invoice firewall (Tier 0) | no injection hit in `intercept_logs` | `TIER0_PROMPT_INJECTION_DETECTED` | "Receipt text was clean" / "রসিদের লেখা নিরাপদ" |
| Supplier registry | KYB lookup for `supplier_wallet` | `X402_UNVERIFIED_SUPPLIER_ADDRESS` | "Seller is registered" / "পাইকার নিবন্ধিত" |
| Cash-flow check (Tier 2) | `risk_report.dscr ≥ 1.25` | `TIER2_INSUFFICIENT_DSCR`, `INSUFFICIENT_EVIDENCE` | "Your sales cover the loan 1.68×" (live value) |
| Wash-trading check | `entropy_metrics` ≥ thresholds | `SYBIL_WASH_COLLUSION_HOLD` | "No circular transfers found" / "চক্রাকার লেনদেন পাওয়া যায়নি" |
| Co-signatures | 4 `signer_proofs` that recover to the expected signers | missing or invalid signer | "4 of 4 signatures verified" |

Gates show **pending** until their event arrives, **pass/block** from evidence, and **not run** if an earlier gate stopped the request. Scenario B must show **both** Tier 0 and supplier blocks (parallel screening, CONTEXT §7.7).

#### 5.5.2 Settlement
- **Chain mode badge** from `tx_result.tx_mode`: `LIVE AA USEROP` / `LIVE TESTNET BROADCAST` / `LOCAL CHAIN 31337` / `OFFLINE SIMULATION`.
- **UserOp hash, tx hash, block, gas** (when present), plus an explorer link only when a real hash exists. On the local chain it links to a built-in tx viewer page `/tx/[hash]` (**NEW**) that reads the receipt and events through the BFF. Base Sepolia keeps Blockscout.
- **Pending.** A spinner, "লেনদেন নিশ্চিত হচ্ছে · Confirming on chain", and "Check again", which calls `POST /api/kendra/facilities/:id/reconcile` (**NEW** BFF → existing FastAPI `/api/kendra/reconcile`). A scheduled job also reconciles every minute (§7.6).
- **Failed.** A red card with the decoded revert reason, no payout figures, and "Start a new request".
- **Supplier payout.** The BDTc balance change of the supplier wallet is read from the chain (post-state), not computed: "৳44,325.00 reached Meghna Group's wallet" (live value).
- **Capital stack and mandate.** The existing `CapitalStackCard` / `MandateReceipt` **EXIST** and stay, fed by the response.

### 5.6 Step 4 · Repayment · "ধাপ ৪ · কিস্তি পরিশোধ" (new column / tab)

How repayment works in real life, and in the sandbox:
1. **Schedule.** `GET /api/kendra/facilities/:id/schedule` (**NEW**) returns the server's installment plan (n days, amounts, due dates from on-chain `dueAt`). It renders as the khata strip (EXISTS visually), with each tick bound to a schedule row.
2. **Pay an installment.** "আজকের কিস্তি দিন ৳1,515.41" (amount from the schedule) → `POST /api/kendra/facilities/:id/installments` (**NEW**) → MFS sandbox *Execute Payment* on the linked agreement → the sandbox phone asks for the **PIN** (bKash M1: every payment needs the PIN) → the sandbox sends a signed IPN to `/api/kendra/mfs-webhook` (**EXISTS**, HMAC + replay + idempotency) → the backend confirms with *Query Payment* before crediting (bKash M2). The ledger updates through realtime.
3. **Reminders.** A daily scheduled job creates an inbox notification (and, later, an SMS) for the due installment. It **never** pulls money without the PIN.
4. **Pay early / pay all.** Allowed. Overpayment up to 1.00 BDT is kept, as the backend accepts it (finding M5).
5. **On-chain repayment.** When off-chain paid ≥ gross (`OFFCHAIN_PAID`), the backend submits the borrower's `REPAY` UserOp from the shop account's own BDTc (spec §11.5). The UI shows it as a second chain card. Only after its receipt does the state become **REPAID**, with collateral released and peer yield paid, using the yield amounts from the receipt events.
6. **Guarantor view.** Each guarantor sees "your ৳18,184.93 is locked until …" (live), then "released + ৳14.95 yield" from the receipt.

**Done when:** a 1-day sandbox facility can be fully repaid through the PIN flow and ends in `REPAID` with a real repay tx hash. The old "Run 30-day repayment" button and `/api/kendra/repay` disappear from the UI.

### 5.7 Monsoon relief · "বর্ষা গ্রেস (১৪ দিন)"

- Visible only for an `ACTIVE` facility that is inside `dueAt + grace` and has never been extended.
- Shows the **current rainfall reading** for the shop's market from the weather attestor (§7.4), its source and its timestamp.
- "অনুরোধ করুন · Request extension" → `POST /api/kendra/facilities/:id/grace` (**NEW**, wraps the existing `/bailout` route). The server gets a signed attestation from the attestor, verifies it (`verify_attestation` **EXISTS**), then the relayer calls `extendMonsoonGrace`. The UI shows **GRACE_EXTENDED**, the new due date from the chain, and "collateral stays locked · no payout". The words "bailout" and "relief payment" are never used.
- If the attestor's rule is not met, the button shows why: "Rainfall below the attested threshold" (live value), and it is disabled.

### 5.8 Maturity and default · "মেয়াদ ও খেলাপ"

- A countdown to `dueAt + graceDays`, read from the chain.
- After maturity, if anything is unpaid, the facility is marked **"Due for liquidation"**. The scheduled default sweep (§7.6, existing `POST /api/kendra/default`) calls `liquidateDefault`. The UI shows **DEFAULTED** with the **funds waterfall from receipt events**: collected repayments, collateral liquidated pro rata per guarantor, residual returned, and "no peer yield on default".
- Before maturity, the operator console's "Run default sweep" returns 409 and the UI says so. There is no hidden clock acceleration (spec §24.5).
- **Demo path:** the one-day facility (tenor 1, grace 0) from the pack's public test. A judge sees the real liquidation the next day.

### 5.9 Appeals · "আপিল"

- **Who may appeal:** the borrower org, only for its own held request.
- **What is overridable:** only `INSUFFICIENT_EVIDENCE` and DSCR-type holds. `TIER0_PROMPT_INJECTION_DETECTED`, `X402_UNVERIFIED_SUPPLIER_ADDRESS`, an invalid proof and `SYBIL_WASH_COLLUSION_HOLD` are shown as **non-overridable**, with the reason from the server (`overridable` flag **EXISTS**).
- **Inputs:** an empty reason box plus evidence uploads (khata photo, newer MFS statement). New statement rows are re-imported and the risk engine re-runs.
- **Voting:** each guarantor sees the appeal **in their own inbox** (জামিনদার space), with the evidence summary (not raw flows), and endorses or rejects as themselves. The backend requires 2 distinct guarantors who are not the borrower (**EXISTS**). The borrower sees only the tally.
- Remove the `simulate_peer_vote` path from the UI entirely.

### 5.10 Receipts and verification · "রসিদ ও যাচাই"

- **Shopkeeper receipt:** the stamp follows the durable state. All figures come from the facility and votes.
- **Downloadable voucher:** a PDF in plain Bangla + English with the facility id, terms, schedule, guarantor split, tx hashes, the mode badge and a **QR code** to `/verify/[facility_id]`. (Library choice is an open decision, §12.)
- **Public verify page `/verify/[facility_id]`:** anyone with the link sees status, terms hash, tx hashes and supplier payout, re-read from the ledger and chain. It shows no personal data.

### 5.11 Guarantor space · "জামিনদার"

- **My exposure:** every facility I back, with stake, share, locked until, status and earned yield, all from the ledger.
- **Inbox:** appeals to vote on, CFPs my agent answered (read-only: the agent decided within my mandate), and revocations.
- **Limits:** the mandate editor (§5.2).
- **Alerts:** a facility I back went `GRACE_EXTENDED` or `DEFAULTED`, and how much of my collateral moved.

### 5.12 Supplier space · "পাইকার"

- **Incoming orders:** facilities naming my KYB wallet, with the items from the invoice.
- **Confirm invoice / delivery:** a signed confirmation (`POST /api/kendra/facilities/:id/delivery`, **NEW**), stored as a supplier attestation and shown in the borrower's Step 3 as "পাইকার ডেলিভারি নিশ্চিত করেছে · Supplier confirmed delivery".
- **Payouts:** BDTc received per facility, read from chain events.

### 5.13 Operator / judge console · "পর্যবেক্ষক"

- **Guided scenarios A / B / C / Default / Monsoon:** one click each. Each runs **the real pipeline** with a preset input under its persona org, and is labelled as such.
- **Environment panel:** chain id, escrow address, worker health, bundler reachability, MFS mode, weather attestor mode, rate-limit status (`GET /api/kendra/environment`).
- **Intercept feed:** immutable `zerotrust_security_intercepts` rows.
- **Facility explorer:** search every facility, with the full evidence JSON download.
- **Kill switch:** pause new originations (server flag), for incidents (`docs/runbooks/incident.md`).

### 5.14 Overview and Risk Study tabs

- **Overview** may keep the canonical fixture numbers, **only inside a card labelled "Canonical demo fixture · নমুনা উদাহরণ"**. Add a "Network today" strip with live counts from the ledger: facilities by state, BDTc paid to suppliers, intercepts blocked.
- **Risk Study** stays the synthetic mechanism simulation, with the existing disclosures (`structural_circularity_disclosed`).

---

## 6. Live progress, not timers

**Target:** the progress rail, gate rows, CNP rows and settlement card update as the backend reaches each state.

1. FastAPI writes one `kendra_fsm_events` row per transition (`from_state`, `to_state`, `trigger_event`, `round_num`, a redacted `payload`). The table and an insert call **EXIST** (`syndicate_fsm.py:138`), but **the write fails today**: it omits the NOT NULL `organization_id`, and the failure is only logged as a warning. The live table had **0 rows** on 2026-12-11. Fix: pass the borrower org id into the run, add a pytest asserting one row per transition, and treat a failed event write as an observable error (a metric/log alert), not a silent skip.
2. **Change the RLS select policy** from "everyone" to **"members of the facility's org, or of an org whose agent is a party, or an operator"**. The current blanket `USING (true)` (CONTEXT §7.5) would leak one shop's progress to everyone.
3. The browser subscribes with `supabaseBrowser.channel('facility:'+id).on('postgres_changes', {table:'kendra_fsm_events', filter:'invoice_id=eq.'+id}, …)`.
4. **Fallback** when realtime is unavailable: poll `GET /api/kendra/facilities/:id/events?after=<seq>` every 2 s. Either path feeds the same reducer, so the UI can't tell them apart.
5. `POST /api/kendra/facilities` returns `202` immediately. The final `EscrowExecutionResult` is fetched from `GET /api/kendra/facilities/:id` once a terminal event arrives. This also removes the 60 s request-time risk on Vercel.
6. **Rail mapping:** `DRAFT`/perception → 1 · Reading request; `NEGOTIATING` → 2/3; `READY_FOR_CHAIN`/`CHAIN_SETTLEMENT_PENDING` → 4 · Paying supplier; terminal states → done or blocked, by state, never by scenario.

---

## 7. The sandbox network: real behaviour, valueless money

| Component | What runs | Real behaviour it reproduces | Label on screen |
|---|---|---|---|
| **Chain** | Anvil (chain 31337) with `DeployKendra.s.sol`, MockBDTc, 5 `AgentSessionAccount`s, the KYB allowlist and funded accounts. Base Sepolia when protected keys exist. | Real transactions, reverts, events, gas, `dueAt` | `LOCAL CHAIN 31337 · test BDTc` / `BASE SEPOLIA · test BDTc` |
| **Bundler** | A local ERC-4337 v0.7 bundler pointed at Anvil (decision §12) | Real UserOperations through EntryPoint v0.7 | inside the chain badge |
| **AA worker** | `worker/` (**EXISTS**): idempotency keys, signed lookups, single relayer | Exactly-once submission, pending/reconcile | — |
| **MFS sandbox** | A new small service `sandbox/mfs/` | bKash tokenized checkout *with agreement*: agreement (wallet + OTP), Execute Payment (PIN), Query Payment, signed IPN to our webhook, and a 30 s timeout with query-before-retry (research M1–M5) | `MFS SANDBOX · নমুনা লেনদেন` |
| **Sandbox phone** | A slide-over panel in the UI showing the sandbox wallet's SMS/OTP inbox, balance and PIN pad | What the merchant's phone would show | `SANDBOX PHONE` watermark |
| **Weather attestor** | A separate process with **its own key** (not the public test key). It fetches recorded rainfall for each market's coordinates from a public weather API and signs an attestation naming the facility when the threshold rule is met. | Independent oracle evidence, checked before any relayer call | `WEATHER ATTESTOR · sandbox key` |
| **Scheduler** | Supabase `pg_cron` or Vercel Cron (ADR-0004) | Daily reminders, minute-by-minute reconcile, default sweep after maturity | — |
| **Clock** | Real wall-clock time and real block time | Tenor and grace mean real days | — |

**Rules for the sandbox.**
- Sandboxes are separate services reached over the network with their own secrets, so swapping in the real bKash or a real oracle changes configuration, not product code.
- `GET /api/kendra/environment` reports each component's mode. The header ribbon is built from it.
- Production (`KENDRA_ENV=production`) refuses the sandbox weather key (finding C1, **EXISTS**) and the MFS simulate route (**EXISTS**). A production MFS adapter is out of scope until bKash credentials exist (research M6).
- One command brings the whole network up: `npm run sandbox:up` (Anvil + deploy + seed + worker + bundler + MFS sandbox + attestor + FastAPI + Next). One command takes it down.

---

## 8. API surface (BFF → FastAPI)

All routes need a signed-in user, `requirePermission`, an org-scope check and a validated body. They return `404 not_found` for other orgs' facilities (docs/permissions.md). FastAPI stays behind HMAC.

| Method & route | Status | Purpose | Permission |
|---|---|---|---|
| `GET /api/kendra/environment` | NEW | Mode of chain, bundler, MFS, weather, persistence | any signed-in |
| `POST /api/kendra/perception/audio` | NEW | Voice → Tier 0 transcript + fields | `facility:request` |
| `POST /api/kendra/perception/invoice` | NEW | Photo → Tier 0 OCR + fields | `facility:request` |
| `POST /api/kendra/quote` | NEW | Dry-run terms, DSCR, schedule, `quote_hash` | `facility:request` |
| `POST /api/kendra/facilities` | NEW (replaces client use of `/execute`) | Consent + start run → `202 {facility_id}` | `facility:request` (own agent only) |
| `GET /api/kendra/facilities` / `GET /api/kendra/facilities/:id` | NEW (wraps `/ledger`) | List / full result, org-scoped | `facility:read` |
| `GET /api/kendra/facilities/:id/events` | NEW | Polling fallback for FSM events | `facility:read` |
| `POST /api/kendra/facilities/:id/reconcile` | NEW BFF (FastAPI **EXISTS**) | Resolve pending chain submission | `facility:read` |
| `GET /api/kendra/facilities/:id/schedule` | NEW | Installment plan | `facility:read` |
| `POST /api/kendra/facilities/:id/installments` | NEW (replaces `/mfs-simulate`) | Start MFS payment on the linked agreement | borrower org |
| `POST /api/kendra/facilities/:id/grace` | NEW (wraps `/bailout`) | Attested monsoon extension | borrower org |
| `POST /api/kendra/facilities/:id/delivery` | NEW | Supplier delivery confirmation | supplier org |
| `POST /api/kendra/appeals` · `POST /api/kendra/appeals/:id/votes` | change | Appeal by borrower; vote **only** by a guarantor org for its own agent | borrower / guarantor org |
| `GET/PATCH /api/org/agents/:id/mandate` | NEW (the existing `PATCH /api/org/agents/[agentId]` updates only `liquidityBufferBdt`) | Mandate read/update (versioned) | `agent:update` |
| `POST /api/org/agents/:id/revoke` | NEW | Session key revocation on chain | `agent:update` |
| `POST /api/org/agents/:id/cashflows/import` | NEW | Deterministic CSV import | `agent:update` |
| `POST /api/kendra/default` (scheduler only) | FastAPI **EXISTS**, needs scheduler | Liquidate matured unpaid facilities | service/cron secret |
| `/api/kendra/repay`, `/api/kendra/mfs-simulate`, `/api/kendra/execute` (client) | remove from UI | Replaced above; `/execute` stays for operator scenarios | operator only |

**RBAC additions** (`src/lib/rbac.ts` + `docs/permissions.md`, kept in sync): `facility:request`, `facility:read`, `appeal:vote`, `delivery:confirm`, and an `OPERATOR` capability flag (not a fifth role, so the matrix stays small).

---

## 9. Data changes (migrations only, `supabase/migrations/`)

| Change | Why |
|---|---|
| `merchant_private_cashflows.source` (`MFS_STATEMENT_CSV` / `SYNTHETIC_SANDBOX_2026` / `MFS_SANDBOX`) + import batch id | Provenance on every figure |
| `owner_consents` (facility_id, user_id, quote_hash, consented_at, ip_hash) | Proof of the borrower's informed consent |
| `agent_mandates` (agent_id, version, limits, subsidy cap, created_by, created_at) | Versioned guarantor/borrower limits |
| `mfs_agreements` (agent_id, provider, agreement_id, msisdn_masked, status) | Linked wallet; no full numbers stored |
| `supplier_attestations` (facility_id, supplier_id, kind, signature, at) | Delivery confirmation |
| `notifications` (org_id, kind, facility_id, read_at) | Inbox for all roles |
| Tighter RLS on `kendra_fsm_events` and the ledger tables | Per-org realtime, no cross-shop leaks |
| Risk engine reads `merchant_private_cashflows` (service role) before the JSON sandbox; the JSON file becomes seed input only | The engine scores the shop's own books |

---

## 10. Every state the UI must handle

| Situation | What the user sees (EN / BN) | Never show |
|---|---|---|
| Before any request | "Ask for stock credit" / "মালামালের জন্য ঋণ চান" + inputs | any facility number |
| Extracting | live transcript / OCR highlight + "Reading your request…" / "অনুরোধ পড়া হচ্ছে…" | a guessed amount |
| Quote blocked | the failing gate with its reason and the live value | a quote total |
| Negotiating | the round timeline filling in | coverage before votes |
| `NO_DEAL` | the coverage reached; "Try a smaller amount" | signatures, payout |
| `CHAIN_SETTLEMENT_PENDING` | "Confirming on chain" + "Check again" | Paid, Approved |
| `CHAIN_SETTLEMENT_FAILED` | the decoded revert reason | any payout figure |
| `ACTIVE` | schedule, next installment, due date | "Repaid" |
| `GRACE_EXTENDED` | the new due date, "collateral stays locked" | "bailout", "relief paid" |
| `DEFAULTED` | the waterfall from receipt events | peer yield |
| `REPAID` | released collateral + yield from events | client-computed yield |
| Blocked / held | the reason, overridable or not, appeal if allowed | ZK card, CNP, signatures |
| Network error / 429 / session expired | a plain message + retry; 429 shows the wait time | a stale success |

---

## 11. Tests (none may mock the API in the integration suites)

- **Unit (vitest):** the status → label map, gate builder from evidence, rail mapping from events, schedule rendering, and quote-hash mismatch handling.
- **Backend (pytest):** quote = facility terms for the same input, CSV import is deterministic, mandate versioning changes bids, MFS sandbox query-before-credit, attestor key ≠ test key, RLS org isolation for events.
- **Playwright (unmocked, `integration` project):**
  1. Sign up → onboard → import → quote → sign → `ACTIVE` with a real local-chain tx hash.
  2. A custom 25,000 BDT / 15-day request shows only custom numbers (existing assertion kept).
  3. Prompt attack → both Tier 0 and supplier gates blocked, no downstream evidence.
  4. A guarantor lowers `max_alpha_bps` → the next run's allocation changes or ends in `NO_DEAL`.
  5. Installment via the sandbox PIN flow → ledger updates through realtime.
  6. One-day facility → after real maturity → `DEFAULTED` with the waterfall.
  7. The borrower cannot vote on its own appeal (403/404), and a guarantor can.
  8. Another org's user gets 404 on someone else's facility, schedule and events.
- **Fault matrix:** extend `tests/agents/test_fault_matrix.py` with MFS sandbox timeout, duplicate IPN, attestor down, bundler down and realtime down (polling fallback).
- **Release claims:** `scripts/verify_release_claims.py` scans the new screens for overclaims (it already scans components).

---

## 12. Decisions that need the owner (ask before building)

| # | Decision | Options | Recommendation |
|---|---|---|---|
| D1 | Local ERC-4337 bundler for Anvil | (a) Pimlico **alto** (new dependency); (b) the worker calls `EntryPoint.handleOps` directly on 31337 only | (a): it is a real bundler, so the local path matches Base Sepolia |
| D2 | Weather data source for the attestor | Open-Meteo historical/forecast API (free, no key) vs. Bangladesh Meteorological Department data | Open-Meteo for the sandbox; record the source on every attestation |
| D3 | Monsoon threshold rule (mm of rain, window) | Not in the pack. Needs an owner-set value, versioned in the pack or `CONTEXT.md` | Owner decides; no invented number |
| D4 | PDF + QR library for the voucher | e.g. `pdf-lib` + `qrcode` (new dependencies) vs. a print stylesheet + server-rendered SVG QR | Print stylesheet first (no dependency) |
| D5 | Close the public `/api/kendra` prefix | The judge demo currently works signed-out | Require sign-in; give judges operator accounts |
| D6 | Seed accounts for the five personas | One org per persona (recommended) vs. one org owning all five | One org per persona, so roles are real |
| D7 | Data residency | BB R5 requires Bangladesh-hosted data for a real pilot; the Supabase project is in ap-south-1 | Contest: disclose. Pilot: Bangladesh hosting |

---

## 13. Build order (one feature branch each; each ends with lint, typecheck, unit and unmocked e2e green)

| Phase | Deliverable | Depends on | Acceptance |
|---|---|---|---|
| U0 | Remove the fakes in §2 that need no backend: S2–S4, B4, B5 label, B8, P1–P3, P6 (render from votes), G2–G6, G9, G11 | — | No literal 45,000 / 40% / 12.50% / "Paid" outside labelled fixture cards (grep test) |
| U1 | Auth + org scoping on `/api/kendra/*`, RBAC additions, seed script, environment endpoint and ribbon | D5, D6 | Org isolation e2e passes |
| U2 | Sandbox network: Anvil deploy, bundler, worker, `npm run sandbox:up` | D1 | Origination returns a real local tx hash |
| U3 | Onboarding, cash-flow import, risk engine reads the table | U1 | Engine scores imported rows; provenance badge shown |
| U4 | Quote + consent + async facilities + realtime events (S1, G7) | U1, U3 | Rail driven only by events |
| U5 | Mandates editor + revoke; guarantor space; appeal votes by guarantors (G10) | U1 | Mandate change alters bids |
| U6 | MFS sandbox + installments + on-chain repay (S5, S6, G8) | U2, U4 | Ends in `REPAID` with repay tx |
| U7 | Weather attestor + monsoon extension; default sweep scheduler + waterfall | U2, D2, D3 | `GRACE_EXTENDED` and `DEFAULTED` from real events |
| U8 | Supplier space + delivery confirmation; receipts, voucher, `/verify` | U4, D4 | QR opens a live verify page |
| U9 | Operator console; Overview "Network today"; copy review in Bangla with real shopkeepers (`docs/USABILITY_PILOT_PROTOCOL.md`, `INTEGRATED_PROTOCOL_REVIEW` mode) | all | Five consented sessions recorded; no invented metrics |

---

## 14. Copy deck (core strings)

| Key | English | বাংলা |
|---|---|---|
| step1 | Step 1 · Borrower Request | ধাপ ১ · ঋণের অনুরোধ |
| step2 | Step 2 · Peer Backing | ধাপ ২ · প্রতিবেশীর জামিন |
| step3 | Step 3 · Safety & Payment | ধাপ ৩ · নিরাপত্তা ও পরিশোধ |
| step4 | Step 4 · Repayment | ধাপ ৪ · কিস্তি পরিশোধ |
| quote | Your terms | আপনার শর্ত |
| sign | Hold to sign these terms | শর্তে সই করতে চেপে ধরুন |
| pending | Confirming on chain | লেনদেন নিশ্চিত হচ্ছে |
| noDeal | Neighbours could not cover the full amount | প্রতিবেশীরা পুরো জামিন দিতে পারেনি |
| grace | 14-day monsoon grace · collateral stays locked | ১৪ দিনের বর্ষা গ্রেস · জামানত লক থাকবে |
| defaulted | Loan defaulted · collateral used as agreed | ঋণ খেলাপি · চুক্তি অনুযায়ী জামানত ব্যবহৃত |
| repaid | Repaid in full · collateral released | সম্পূর্ণ পরিশোধিত · জামানত মুক্ত |
| nonOverridable | This block cannot be overridden by vote | এই বাধা ভোটে তোলা যাবে না |
| sandboxData | Synthetic sandbox data | সিন্থেটিক নমুনা তথ্য |
| testMoney | Test BDTc · no real value | টেস্ট BDTc · কোনো আসল মূল্য নেই |

---

## 15. Doc conflicts found while reading (fix the docs, not the rules)

These documents still contain retired claims. The UI must follow `CONTEXT.md` and the pack, not them:
- `requirements.md` and `design-brief.md`: "Nash equilibrium", "Scenario C … Flash Bailout", `FLASH_BAILOUT_ACTIVE`, and an "AUC lift" content row.
- `DESIGN.md` §5–§6 and §10: "Besley-Coate Nash Equilibrium table", "Federated Hetero-LR", "+21.96% FATE AUC uplift", and agent CV "0.62" (the pack says 0.634).
- `docs/ECONOMICS_WORKED_EXAMPLE.md` §2–§3: positive guarantor utilities and "Path C … FLASH_BAILOUT_ACTIVE … MDR bailout reserve".
- `DESIGN.md` describes component names (`ProtocolLandingView`, `MerchantMobilePanel`, …) that no longer exist. The live components are `OverviewScreen`, `CommandCenterScreen` and `BacktestScreen`.

Recommendation: a separate docs-only PR that narrows these to match ADR-0006, so `verify_release_claims.py` can safely add them to its scanned surfaces.
