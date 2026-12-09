# Regulated pilot feasibility (Bangladesh)

Lead 5, Task D4. Researched 2026-12-09. **Research only, not legal advice, and no partnership is
implied.** Every finding below was read from the cited source on that date. Bangladesh Bank (BB) findings
come from the circular PDFs themselves (text extracted and read), not from summaries. A row marked
*secondary* is a press report and must be confirmed with a primary source before it goes in a pitch.

## Findings

| ID | Finding | Source | Source type | Design consequence |
|---|---|---|---|---|
| R1 | "Scheduled banks may commercially launch 'e-loan'": max BDT 50,000 per customer at a time, max tenure 12 months (¶2, ¶2(b)). Addressed to all scheduled banks only. | https://www.bb.org.bd/mediaroom/circulars/brpd/may112026brpd-111e.pdf | Primary: BB BRPD-1 Circular No. 11, 11 May 2026 | A real pilot runs under a scheduled bank. The BDT 45,000 canonical facility fits the ceiling. |
| R2 | Before commercial launch, banks must complete a pilot of at least six months, then get board approval for the Product Program Guidelines (PPG) and notify BB within 15 days of launch (¶2(f), ¶3). | https://www.bb.org.bd/mediaroom/circulars/brpd/may112026brpd-111e.pdf | Primary: BRPD-1 Circ. 11 | The post-contest path is a ≥ 6-month bank pilot. Nothing commercial before then. |
| R3 | Onboarding to recovery must be end-to-end digital (¶2(d)), on bank-approved platforms with registered SIMs, OTP + 2FA/MFA (¶2(n)). | https://www.bb.org.bd/mediaroom/circulars/brpd/may112026brpd-111e.pdf | Primary: BRPD-1 Circ. 11 | The merchant-facing flow must run inside the bank's approved app or platform. |
| R4 | Identity is verified with biometric data in place of signatures, with consent obtained accordingly. "Agents or third parties of banks shall not store biometric data" (¶2(e)). Loan features must be communicated before consent (¶2(i)). | https://www.bb.org.bd/mediaroom/circulars/brpd/may112026brpd-111e.pdf | Primary: BRPD-1 Circ. 11 | KendraFi agents never hold biometrics. Consent comes from the human borrower via the bank. Whether an AI agent may act under that consent is **not addressed**: a legal question (see Open questions). |
| R5 | Customer and loan data "must be stored in data warehouses located within Bangladesh" (¶2(p), citing BRPD Circ. 5/2023 cloud guidelines). | https://www.bb.org.bd/mediaroom/circulars/brpd/may112026brpd-111e.pdf | Primary: BRPD-1 Circ. 11 | Pilot data cannot live in the current Supabase region or on a foreign VPS. A pilot needs Bangladesh-hosted storage. |
| R6 | Third-party engagement must follow the outsourcing guidelines in BRPD Circular No. 2/2015 (¶2(o)). | https://www.bb.org.bd/mediaroom/circulars/brpd/may112026brpd-111e.pdf | Primary: BRPD-1 Circ. 11 | KendraFi would be a bank's outsourced service provider, not a lender. |
| R7 | e-Payment Credit covers digital payment obligations up to BDT 10,000, only for listed categories (utility bills, mobile recharge, education, healthcare, tolls/tickets, tax/government fees, deposit installments, insurance, others BB approves) (¶2, ¶2(a)). | https://www.bb.org.bd/mediaroom/circulars/brpd/sep062026brpd-117e.pdf | Primary: BB BRPD-1 Circular No. 17, 6 Sep 2026 | **Not** a wholesale-inventory or supplier-finance approval. Never cite it as one. |
| R8 | Under e-Payment Credit, credit is used "only … for direct payment to the designated biller", cannot be cashed out or moved to the customer's wallet or account (¶2(d)), and must not be disbursed for any other purpose (¶2(e)). | https://www.bb.org.bd/mediaroom/circulars/brpd/sep062026brpd-117e.pdf | Primary: BRPD-1 Circ. 17 | Direct-to-payee settlement has a BB precedent for small bill credit. It is a design analogy only. |
| R9 | Banks shall use alternative digital credit-scoring models (¶2(r)), and may use MFS providers, PSPs, PSOs and other FinTechs as service delivery channels (¶2(t)). | https://www.bb.org.bd/mediaroom/circulars/brpd/sep062026brpd-117e.pdf | Primary: BRPD-1 Circ. 17 | There is a recognized role for a fintech scoring/delivery partner, in this narrow product. |
| R10 | Any transaction for obtaining virtual assets/currencies is not permitted, nor is facilitating their exchange, transfer or trading. "All individuals/entities/institutions operating in Bangladesh shall refrain" (¶4–5). | https://www.bb.org.bd/mediaroom/circulars/fepd/sep152022fepd24e.pdf | Primary: BB FE Circular No. 24, 15 Sep 2022 | BDTc stays valueless test tokens on Base Sepolia: no sale, redemption or fiat link. A real-value token is out of scope. |
| R11 | The MRA microcredit service-charge ceiling was lowered from 27% to 24% (declining-balance method) in 2019. | https://today.thefinancialexpress.com.bd/last-page/mra-lowers-service-charge-on-microcredit-1568224154 | Secondary (press, 2019) | "24% MFI cap" may be cited only with this date. Confirm against the current MRA circular first. |
| R12 | BRAC Bank and bKash offer eligible bKash merchants digital loans of up to BDT 50,000, based on merchant-account transaction history, through the bKash Merchant App. | https://thefinancialexpress.com.bd/trade/brac-bank-launches-nano-loans-of-up-to-tk-50000-for-bkash-merchants | Secondary (press) | The comparable incumbent product is BRAC Bank's, delivered via bKash. Attribute it correctly. |

## What this means for a pilot

1. **Path:** a scheduled bank runs the pilot; KendraFi is its outsourced scoring and agent-coordination
   provider (R1, R6). An MFI-only path is regulated by MRA, not BB, and is **not researched** here (see
   Open questions).
2. **Pilot:** at least six months, then board-approved PPG (R2). Data in Bangladesh (R5). No biometrics
   held by KendraFi (R4).
3. **Settlement:** paying the wholesaler directly is plausible as a design, and e-Payment Credit shows
   BB accepts direct-to-payee credit for bills (R8). But neither circular authorizes direct
   wholesale-supplier disbursement for an e-loan. The bank must confirm it.
4. **Token:** test BDTc only (R10).

## Open questions (need a named legal/compliance reviewer)

| Question | Why it matters | Status |
|---|---|---|
| May an AI agent bid, accept and sign on a merchant's behalf under the borrower's bank-captured consent? | R4 requires the human borrower's informed consent; agent authority is not addressed. | PENDING: no reviewer assigned |
| Can an e-loan be disbursed directly to a supplier's account rather than the borrower's? | BRPD-1 Circ. 11 is silent; R8 covers only billers under Circ. 17. | PENDING: ask the pilot bank |
| Is a peer-guarantee syndicate (merchants guaranteeing each other) permissible inside a bank e-loan? | Not mentioned in either circular. | PENDING |
| MFI pilot path under MRA (licensing, data, digital lending rules) | Could be an alternative to a bank. | NOT RESEARCHED: no primary MRA source read |
| Current MRA service-charge ceiling | R11 is a 2019 press report. | PENDING primary source |
