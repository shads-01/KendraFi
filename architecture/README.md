# KendraFi — Feature Architecture

How each feature works, end to end: screens, BFF routes, engine calls, tables, and state machines.
Diagrams are Mermaid (they render on GitHub and in VS Code with a Mermaid preview). For an animated walk
through a whole neighbour loan, open [simulation.html](simulation.html) in a browser.

> Source of truth: `CLAUDE.md`, `CONTEXT.md`, ADR-0006 (bounded autonomy), ADR-0008 (human peer bidding) and the
> contract pack (`docs/superpowers/contracts/`). If a number here disagrees with the pack, the pack wins.

## Feature map (signed-in navigation)

| Tab | EN / বাংলা | Doc | Main code |
| --- | --- | --- | --- |
| Dashboard | Dashboard / ড্যাশবোর্ড | [01-platform](01-platform.md) | `src/components/OverviewScreen.tsx` |
| Request money | Request money / টাকা চাই | [02-request-money](02-request-money.md) | `ShopLoanRequest.tsx`, `src/lib/shop-loan.ts` |
| Peer backing | Peer backing / জামিন | [03-peer-backing](03-peer-backing.md) | `PeerBiddingRoom.tsx`, `src/lib/loan-requests.ts` |
| Safety & payment | Safety & payment / নিরাপত্তা ও পেমেন্ট | [04-safety-and-payment](04-safety-and-payment.md) | `PeerSettlement.tsx`, `src/lib/loan-settlement.ts` |
| Repayment | Repayment / কিস্তি | [05-repayment](05-repayment.md) | `PeerSettlement.tsx`, `risk_engine.peer_repayment_plan` |
| Guarantees | Guarantees / জামিনের অনুরোধ | [06-guarantees](06-guarantees.md) | `GuaranteesScreen.tsx`, `src/lib/guarantees.ts` |
| Kendra | Kendra / কেন্দ্র | [12-grameen](12-grameen.md) | `KendraScreen.tsx`, `src/lib/kendra-groups.ts`, `src/lib/loan-reschedule.ts` |
| Defaults | Defaults / খেলাপি | [05-repayment](05-repayment.md) | `DefaultsScreen.tsx`, `loan-settlement.defaultsFor` |
| Bidding history | Bidding history / দর কষাকষি | [07-history](07-history.md) | `BiddingHistoryScreen.tsx`, `BiddingLog.tsx` |
| History | History / ইতিহাস | [07-history](07-history.md) | `HistoryScreen.tsx` |
| Wallet (account menu) | Wallet | [08-wallet](08-wallet.md) | `src/lib/wallet.ts`, `src/app/api/wallet/` |
| Profile / Team | Profile, Team | [09-identity](09-identity.md) | `ProfileClient.tsx`, `src/lib/rbac.ts` |
| Signed-out demo | Overview, Workspace, Risk Study | [10-ai-agent-demo](10-ai-agent-demo.md) | `CommandCenterScreen.tsx`, `api/core/` |
| Admin panel (staff) | Operations console / অপারেশন কনসোল | [13-admin](13-admin.md) | `src/app/admin/`, `src/lib/admin/` |

Data model for all of the above: [11-data-model](11-data-model.md).

## System context

```mermaid
flowchart LR
    shop["Shop owner<br/>(borrower or backer)"]
    judge["Judge / visitor<br/>(signed out)"]

    subgraph vercel["Vercel"]
      ui["Next.js 15 UI<br/>App Router · EN + বাংলা"]
      bff["Zero-Trust BFF<br/>src/app/api/*"]
      py["FastAPI core<br/>api/index.py"]
      eng["risk_engine.py<br/>NumPy · zero LLM math"]
    end

    db[("Supabase Postgres<br/>RLS · service-role only")]
    auth["Supabase Auth"]
    gem["Gemini 2.5 Flash<br/>invoice reader"]
    chain["Base Sepolia<br/>EntryPoint v0.7 + escrow"]
    cron["Vercel Cron<br/>/api/cron/close-rounds"]

    shop --> ui
    judge --> ui
    ui --> bff
    bff -- "HMAC-SHA256<br/>30 s anti-replay" --> py
    py --> eng
    bff --> db
    bff --> auth
    py --> gem
    py -- "AI-agent demo only" --> chain
    cron --> bff
```

## Two money regimes

| | AI-agent demo (signed out) | Human peer bidding (signed in) |
| --- | --- | --- |
| Rules | Contract pack v1.1: 12.50% APR, 1.00% peer yield, 40% cap | `rate-table-v1.2.json`: DSCR × CV × tenor bands, 60% cap |
| Negotiation | 5 AI agents, 3-round Contract Net Protocol | Real neighbour shops bid share + rate, up to 3 rounds |
| Consent | EIP-712 signatures from agent session keys | Signed consent rows in Postgres (`loan_consents`) |
| Settlement | EntryPoint v0.7 UserOperation → escrow on Base Sepolia | **Test ledger only** (`SANDBOX_LEDGER`); settlement shown as `NOT_PRODUCED` |
| Money | Valueless test BDTc | Simulated wallets; no real money moves |
