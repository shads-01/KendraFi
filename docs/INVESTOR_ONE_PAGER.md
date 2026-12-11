# INVESTOR ONE-PAGER — KendraFi

**International AI Builders Congress 2026 — FinSphere AI · SME Capital Engine challenge**
*AI agents as bounded financial participants: borrowing and peer-guaranteeing through their own smart accounts, under signed, capped, revocable mandates, on valueless test BDTc.*

---

## The Problem
Bangladesh's **10 million SMEs** (~25% of GDP) face a **US$2.8B documented credit gap** (IFC, 2023). Street-market merchants like Rahim of Karwan Bazar pay **24–27% APR** to microfinance; the premium funds human loan officers, not risk. Digital lenders lack the local knowledge that tells a market who actually repays.

## The Product
Each merchant runs an **AI agent with its own ERC-4337 smart account and a private cash-flow ledger**. A Bangla voice note becomes a loan request. Peers' agents **negotiate guarantees in a 3-round Contract Net Protocol** under a hard 40% session-key cap. Solvency is **proven in zero knowledge** (DSCR 1.68x ≥ 1.25 without revealing the books). The borrower and three guarantors sign the complete terms with **EIP-712**, and the `KendraEscrow` contract (Solidity 0.8.20, paris EVM) verifies all four signatures and each session policy before paying the KYB-allowlisted wholesaler **44,325.00 BDTc** directly (98.5% after a 1.50% MDR). No LLM computes a financial number: all risk math is deterministic NumPy.

**Honest boundaries.** The canonical facility is a **fully collateralized protocol demonstration** (90,462.33 encumbered), not capital-efficient lending. At 1% peer yield, cash yield does not cover expected loss, so each guarantor's owner authorizes a capped 400 BDT subsidy. Missed maturity liquidates guarantor collateral; a monsoon gets one attested 14-day grace extension, never a payout. Today the demo runs in labelled `[OFFLINE SIMULATION]`. Public Base Sepolia receipts are pending a run with fresh protected keys and a bundler.

## Why Now
- **LLM perception is cheap and multilingual**: voice to intent at nano-merchant cost.
- **Account abstraction is live** (ERC-4337 EntryPoint v0.7): agents can hold bounded, revocable authority.
- **Group liability is familiar in Bangladesh microfinance.** Agents make each guarantee explicit, capped, signed and enforced by contract.
- **The rails exist**: daily MFS sweeps (1,515.41 BDT/day) make repayment routine. Record **US$30.32B** FY25 remittances are a future wholesale capital pool (Bangladesh Bank).

## Evidence (proven vs pending)
| Claim | Status | Where |
|---|---|---|
| Contract, agent, browser and security suites green on the integrated tree | See matrix | [`docs/FINAL_EVIDENCE_MATRIX.md`](FINAL_EVIDENCE_MATRIX.md) |
| Fault matrix: forged/mutated terms, expired keys, wash rings, MFS replay, partial default | Passing | [`docs/RED_TEAM_PROTOCOL_RESULTS.md`](RED_TEAM_PROTOCOL_RESULTS.md) |
| Live Base Sepolia origination, repayment, one-day default, monsoon extension | **Pending** | [`docs/ONCHAIN_EXECUTION_EVIDENCE.md`](ONCHAIN_EXECUTION_EVIDENCE.md) |
| Merchant usability (five consented sessions) | **Pending** | [`docs/USABILITY_PILOT_PROTOCOL.md`](USABILITY_PILOT_PROTOCOL.md) |
| Partner LOI, paymaster sponsorship | **None claimed** | [`docs/outreach-log.md`](outreach-log.md) |

The risk study is a **synthetic mechanism simulation** over generated cohorts. It illustrates the mechanism and is not evidence of real-world credit performance.

## Business Model
The borrower pays **12.50% APR**, itemized as 8.50% wholesale capital + 0.40% IT + 1.40% NPL provision + 1.20% platform fee + 1.00% peer yield. Revenue comes from the **platform fee**, the **1.50% supplier MDR**, and co-lending economics on a 20% tranche (20/80 joint lending). Guarantors earn a 1.00% APR yield. The launch wedge is anchor wholesalers in one Dhaka market cluster (suppliers pay for instant, fraud-screened settlement), followed by a cluster-by-cluster rollout. Contracts target the paris EVM so the same bytecode can be deployed to FISCO BCOS v3 consortium chains; that deployment has not been tested yet.

## The Ask
Pilot capital and anchor-wholesaler partners for a 200-facility Karwan Bazar shadow pilot, plus design partners among banks and MFS providers for the wholesale tranche. **We don't predict credit; we negotiate it.**

---

*Contact: team KendraFi · protocol figures per contract pack v1.1 (`CONTEXT.md` §1 Rule 5); market figures per IFC 2023 and the Bangladesh Bank FY25 remittance report.*
