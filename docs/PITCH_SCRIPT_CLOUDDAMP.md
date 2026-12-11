# PITCH_SCRIPT_CLOUDDAMP.md — 1-Minute Transition + 3-Minute Pitch + Scenario A Demo Flow

**Format (from the official schedule):** 1 min transition → 3 min pitch → 1 min scoring. Judges: min 5 per panel, ~14 teams per panel.
**Rule:** every number spoken is a contract pack v1.1 constant (`CONTEXT.md` §1 Rule 5) or comes from the live screen in the same second. Every claim maps to a row of [`docs/FINAL_EVIDENCE_MATRIX.md`](FINAL_EVIDENCE_MATRIX.md); a claim whose evidence is pending is said as pending.
**Frozen 2026-12-11 (integration I6).** Public Base Sepolia evidence is still pending, so the demo runs in `[OFFLINE SIMULATION]`. Switch to replay wording only after `python scripts/verify_testnet_protocol.py` passes.

---

## THE 1-MINUTE TRANSITION (setup, spoken while screen loads)

> "While this loads, one sentence so you know what you're looking at: this is not a chatbot for loans. Every merchant on this screen has an **AI agent with its own smart account and a signed, capped mandate**, and those agents are about to underwrite and guarantee **45,000 test taka of working capital** while we watch. Every step runs our real agents, real EIP-712 signatures and our compiled escrow contract, and the screen says plainly which mode it is in. Today that is `[OFFLINE SIMULATION]`; no transaction hash is ever invented."

*(Crew checklist: integrated backend and Next.js pre-warmed; Scenario A ready but NOT submitted; network tab open; zoom at 2.5x for the CNP rounds. Do not pre-load a block explorer until public testnet evidence is verified.)*

## THE 3-MINUTE PITCH (timed beats)

**[0:00–0:30] The problem, quantified.**
> "Bangladesh has **10 million SMEs** producing about a quarter of GDP, and a **$2.8 billion documented credit gap**. Rahim, a rice grocer in Karwan Bazar, needs 45,000 taka every few weeks to restock. Microfinance charges him **24 to 27% APR**, mostly to pay officers who collect paper passbooks. Digital loan apps fixed the office but not the default: they lack the one thing informal markets have, **neighbours who know who actually repays**."

**[0:30–1:00] The leap.**
> "KendraFi turns that neighbour knowledge into **AI agents that are bounded financial participants**. Rahim's agent holds his private cash-flow ledger and its own smart account. It never shows the books: it **proves** solvency with a zero-knowledge range proof. The loan isn't approved by a clerk. It is **negotiated** by peer agents whose owners signed mandates with hard limits: a stake cap, an expiry, and a revocable session key."

**[1:00–2:00] The demo moment: a real 3-round negotiation.**
> "I submit Rahim's request: *45,000 taka, 50 sacks of Miniket rice*. The language model only transcribes; that is the **only** place it touches this pipeline. Every financial number is deterministic NumPy: **DSCR 1.68 against a 1.25 floor**.
> Round 1: the pharmacy agent would stake more, but its own session policy **caps it at 40%**. The fifth agent **abstains**: its cash flow is too volatile (CV 0.634 against a 0.55 limit). Round 2: the deficit is reallocated at a **1% yield**, giving Fatema **35%** and Kamal **25%**. Round 3: every agent validates and signs the full terms, **40 + 35 + 25 = 100%**, and the facility is `QUORUM_LOCKED`.
> We are honest about the economics: at 1% yield, a guarantor's cash yield does not cover its expected loss, so each owner authorizes a **capped 400-taka subsidy**. This is a fully collateralized protocol demonstration, not a claim of profitable lending."

**[2:00–2:30] The AI approach and the proof.**
> "The language models turn Bangla voice and paper receipts into raw strings, then never touch a number. Solvency is proven **in zero knowledge**: a 16-bit range proof shows projected cash flow covers 1.25x repayment without revealing the books. It is verified off-chain, and the contract binds its hash.
> Four agents sign **EIP-712** typed data over the complete terms. Our `KendraEscrow` contract recovers **all four signatures**, checks each session policy, and routes **44,325 test taka, 98.5% after a 1.5% supplier discount**, straight to the KYB-allowlisted wholesaler. An adversarial fault matrix attacks this path: forged signatures, mutated terms, expired keys, wash rings, replayed payments. Every one is refused, and each has a named test."

**[2:30–3:00] Impact & next step.**
> "Rahim repays **1,515 taka a day** from his mobile wallet at **12.5% APR**, about half the price of microfinance, because agents and peers replace the motorbike. If he misses maturity, the escrow liquidates guarantor collateral. A monsoon gets one attested 14-day grace extension, not a payout. Our risk study is a **synthetic mechanism simulation**, not field evidence, and five merchant usability sessions are still pending. The next step is a shadow pilot with an MRA-licensed MFI and a Karwan Bazar wholesaler on real MFS data. 10 million SMEs, a $2.8 billion gap. KendraFi: **we don't predict credit; we negotiate it.** *(End exactly on time.)*"

## THE SCENARIO A DEMO FLOW (click-by-click)

1. **Left panel:** play the Bangla voice note, *"আমারে ৫০ বস্তা মিনিকেট চাউল..."* (45,000 BDT, 50 sacks Miniket rice, Meghna Group).
2. Upload the Meghna invoice; the `ExtractedInvoiceIntent` raw JSON appears. Say: "raw strings only, no math yet".
3. **Right panel, top:** the firewall badges turn green: Tier-0 sanitizer ✓, Tier-2 NumPy gate ✓ (DSCR 1.6800x), supplier KYB allowlist (0x71C...A91) ✓, entropy H_st = 1.12 ✓.
4. **Center panel:** press `[Scenario A]`. The CNP timeline pages through:
   - R1 `CFP_BROADCAST`: AGT-04 **capped at 40.0%** (say the cap out loud);
   - R2 `DEFICIT_REALLOCATION`: yield 100 bps, AGT-02 35.0%, AGT-03 25.0%;
   - R3 `QUORUM_LOCKED`: total 45,462.33 BDT = **100.0%**.
5. **Guarantor economics card:** stakes 18,184.93 / 15,911.82 / 11,365.58 BDT. Cash yield and expected loss are shown separately; each guarantor's negative cash utility is covered by the 400 BDT owner subsidy. AGT-05 **abstains (CV 0.634)**.
6. **ZK card:** the commitment and `[16-Bit CDS94 Range Proof VERIFIED]` badge; `p₁ = 98.5%` is a declared synthetic assumption.
7. **Right panel, bottom:** 4 EIP-712 signatures (AGT-01/04/02/03), each `ECDSA.recover ✓`; settlement `45,000.00 − 675.00 = 44,325.00 BDTc`.
8. **Read the tx-mode badge aloud:** `[OFFLINE SIMULATION]` today. `[REPLAY OF VERIFIED TESTNET TX]` may be said only when the replay's facility and terms hashes match a receipt that passes `verify_testnet_protocol.py`.
9. **Collateral lifecycle & MFS ledger:** record one daily bKash installment (`+৳1,515.41`); the ledger shows the facility `ACTIVE` with 1 payment recorded.
10. **Governance proof (if challenged):** run Over-Limit `৳250k`, submit the shopkeeper appeal, then show `2-of-3 Peer Endorse` next to `NON_OVERRIDABLE_SECURITY_LOCK` on Scenario B prompt injection.

**Red-team pocket card (only if a judge challenges security):** fire Scenario B. The poisoned receipt raises **both** `TIER0_PROMPT_INJECTION_DETECTED` **and** `X402_UNVERIFIED_SUPPLIER_ADDRESS` (a legacy code label for the KYB allowlist), `BLOCKED_ADVERSARIAL`, with an immutable intercept log. For more, open [`docs/RED_TEAM_PROTOCOL_RESULTS.md`](RED_TEAM_PROTOCOL_RESULTS.md).

---

*Evidence anchors: every spoken number is a contract pack v1.1 constant (`docs/superpowers/contracts/canonical-result-v1.json`) or comes from the live screen. IFC 2023 figures are per `UNITECONOMICS.md` §4.*
