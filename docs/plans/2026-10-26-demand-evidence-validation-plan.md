# Demand Evidence & Validation Plan — Fixes Rubric Deductions 1 & 3

> **Owner:** the team. Tasks marked **[H]** need a human (total ≈ 3–4 hours across 8 weeks, in 3 optional sessions). Tasks marked **[A]** the agent does on request.
> **Constraints honored (2026-10-26):** remote-only · zero warm connections · near-zero weekly time. The plan is sized for that, not for an ideal world.
> **Window:** Nov 1 → Dec 19 freeze. Congress Day Dec 26 — Opportunity Connect 1:1s run 9:00–11:00 and 14:00–15:00, Daffodil International University.
> **Do NOT start before Nov 1.** This week belongs to the preliminary video (the CABC pivot Phase 0, now complete).
> **Corrected 2026-12-09 (Lead 5 D4, ADR-0006):** templates no longer cite backtest/AUC results (synthetic mechanism simulation, not empirical evidence); the BDT 50,000 merchant loan is attributed to BRAC Bank via bKash; regulatory facts and sources live in `docs/research/`; sends are logged in `docs/outreach-log.md`, which `scripts/validate_partner_evidence.py` checks.

---

## Research summary — why the plan looks like this

- **Evidence power ranking** for judges: signed LOI > association letter of support > pilot-interest list with real names > documented outreach pipeline > nothing. Cold outreach converts ~5–10%, so we send 8, follow up once, and bank fallback evidence regardless.
- **Deduction 3 does not require fieldwork.** Every headline claim already has an official published anchor — done, see `docs/REALITY_ANCHORS.md`. Impact credibility is now "anchored + pilot-designed", not "simulated".
- **MFIs have a reason to answer:** 724 MRA-licensed MFIs face board-mandated digitization; MFI–fintech pilots are precedented (BRAC; MicroSave report); Bangladesh Bank publishes pilot/partnership guidance. The ask must cost them nothing: one 20-min call about a **shadow pilot on anonymized historical data**.
- **The merchant side has an association:** the **Karwan Bazar Wholesale Kitchen Market Traders Association**. *(Unverified 2026-12-09: the office-bearer's name and the press citation had no link; confirm from a dated source before addressing anyone by name.)* Associations respond to recognition + a problem statement. The ask is a **letter of support**, not a commitment.
- **The incumbent comp strengthens the pitch for free:** BRAC Bank offers bKash merchants digital loans up to BDT 50,000 ([FE](https://thefinancialexpress.com.bd/trade/brac-bank-launches-nano-loans-of-up-to-tk-50000-for-bkash-merchants)) — the same facility size. Cite it, don't fight it; make no performance comparison.

## Expected score impact (honest)

| Outcome by Dec 19 | Business (→) | Impact (→) | Composite |
| :--- | :---: | :---: | :---: |
| 1 signed letter/call **and** interest list ≥ 20 | 16–17 | 18 | ~84–86 |
| One warm conversation or association letter only | 15–16 | 18 | ~82–84 |
| Nothing lands, but pipeline + anchors + pilot protocol documented | 14–15 | 18 | ~80–82 |
| Do nothing (anchors alone) | 13–14 | 18 | ~80–81 |

---

## Workstream A — Demand evidence (Deduction 1)

### A1 **[H]** Session 1 — 90 minutes, Nov 1–7
- [ ] Create the pilot-interest form (copy in §T7) on Tally or Google Forms (~5 min); put the link in the landing-page footer
- [ ] Send emails T1×4 (MFIs: Shishu Niloy, TMSS, Sajida, Padakhep) + T3×2 (BIDS, LightCastle) — find each address on the org's Contact page (2–3 min each); attach `docs/INVESTOR_ONE_PAGER.md`
- [ ] Send the association WhatsApp (§T2) to the Karwan Bazar Traders Association office line / Facebook page; if no reply by Nov 5, post it as a Facebook message to the association page
- [ ] Send 1 email (§T1, personalized) to BRAC Microfinance
- [ ] Post §T8 (LinkedIn) with the demo video link
- [ ] Log every send in `docs/outreach-log.md` (Send log table); fill one row per send

### A2 **[H]** Session 2 — 30 minutes, Nov 25–30
- [ ] Forward §T4 to every non-responder ("just floating this back up")
- [ ] To anyone who replied: offer 3 concrete 20-min call slots (Zoom/phone — remote only)
- [ ] Take the call if offered (script §T5). Update the log.

### A3 **[H]** Session 3 — 45 minutes, Dec 12–19
- [ ] Send §T6 (LOI / letter of support, pre-filled with their org name) to every warm target — frame: "no commitment, names you as pilot design partner"
- [ ] Photograph/scan anything signed → save under `docs/lois/`
- [ ] Tell the agent the final numbers (replies, calls, signers, form submissions) → **[A]** it updates `UNITECONOMICS.md` (Demand Validation section), `IMPACT_ETHICS.md` §3, the pitch beat [2:30–3:00], and `SCORECARD.md` R2/R3/R6

### A4 **[H]** Congress Day run-card — 15 min prep, Dec 24
- [ ] Print 5 copies of the one-pager + §T9 (60-second ask, verbatim)
- [ ] Work the Opportunity Connect tables in this order: MFIs → merchant associations → MFS platforms. The congress schedules these 1:1s *for exactly this* — a verbal "send me the protocol" from one stakeholder, logged, is demand evidence.

---

## Workstream B — Real-world validation (Deduction 3)

- **B0 [A] DONE 2026-10-26:** `docs/REALITY_ANCHORS.md` — every headline claim paired with an official source (IFC / BB / MRA / bKash).
- **B1 [A] on request:** `docs/PILOT_PROTOCOL.md` — 90-day shadow pilot design: anonymized historical repayment data, our engine scores in parallel (no lending), success metrics (AUC/NPL on real outcomes, time-to-approve), alignment with BB CMSME refinance schemes, data governance. Say "draft pilot protocol".
- **B2 [A] Dec 19–24:** integration pass — anchors + any LOI counts into pitch/docs/SCORECARD (runs together with A3).
- **B3 [H] 0 minutes:** nothing. The honesty-ladder line is already in the pitch close.

---

## Target list (8 emails + 1 WhatsApp; contacts found on each org's site)

| # | Target | Channel | Ask |
| :---: | :--- | :--- | :--- |
| 1 | Karwan Bazar Wholesale Kitchen Market Traders Association (acting president Firoz Alam) | WhatsApp → market office / Facebook page → in-person letter drop if any teammate ever passes through | Letter of support (§T6b) |
| 2 | Shishu Niloy Foundation (MRA-licensed; find site via ndb.mra.gov.bd/mfilist.html) | Email (info@) | 20-min call + shadow-pilot exploration |
| 3 | TMSS (tmss.org.bd) | Email | same |
| 4 | Sajida Foundation (sajidafoundation.org) | Email | same |
| 5 | Padakhep Manabik Unnayan Kendra (find via MRA list) | Email | same |
| 6 | BIDS — Study on Digital Microfinance team (bids.org.bd) | Email | Methodology review note (§T3) |
| 7 | LightCastle Partners (lightcastlepartners.com) | Email | Collaboration: publish a joint MSME-finance validation note |
| 8 | BRAC Microfinance / Social Innovation Lab (brac.net) | Email | same as 2–5 |

---

## Templates

### T1 — MFI cold email (EN, ~120 words)
**Subject:** Zero-cost pilot design partner — AI credit engine for market merchants

> Dear [Name / Microfinance Innovation Team],
>
> I'm [name], leading KendraFi — a Bangladesh-built AI credit-approval engine for wholesale-market merchants, competing at the International AI Builders Congress (Dec 26, DIU). Our modeled pricing for a 45,000 BDT restock facility is 12.50% APR, against the 24% microcredit service-charge ceiling MRA set in 2019, using peer-guarantee economics instead of field-officer cost. It runs today as a synthetic mechanism simulation on test tokens; we have no real-world performance data yet, which is exactly what a shadow pilot would provide.
>
> We are designing a 90-day shadow pilot with one MRA-licensed MFI — your historical anonymized data, our engine scores in parallel, zero cost and zero data risk to you. Could we take 20 minutes on a call?
>
> One-pager attached. Thank you for your time.

### T2 — Association WhatsApp (Bangla)
> আসসালামু আলাইকুম। আমি [নাম], KendraFi টিম থেকে। আমরা কারওয়ান বাজারের পাইকারি ও খুচরা ব্যবসায়ীদের জন্য একটি AI-ভিত্তিক মালামাল কেনার ঋণ-ব্যবস্থা তৈরি করছি — লক্ষ্য: ২৪–২৭% সুদের বদলে ~১২.৫% সুদে পাইকারি রিস্টক ঋণ। ২৬ ডিসেম্বর ড্যাফোডিল ইন্টারন্যাশনাল ইউনিভার্সিটিতে আন্তর্জাতিক প্রতিযোগিতায় বাংলাদেশের প্রতিনিধিত্ব করব। আপনাদের সমিতির একটি ছোট সমর্থন-পত্র আমাদের কাছে বাজারের প্রকৃত চাহিদার প্রমাণ হবে। ৫ মিনিট সময় দিতে পারবেন কি? ধন্যবাদ।

### T3 — Expert/partner email (BIDS, LightCastle)
**Subject:** Methodology review — 20 minutes (AI credit engine, congress submission)

> Dear [Name], I lead KendraFi, a Bangladeshi AI credit-approval protocol for market merchants (deterministic NumPy risk core, peer-guarantee syndicate, zero-LLM math; full architecture here). We're submitting to the International AI Builders Congress (Dec 26). Given your work on digital microfinance, would you take 20 minutes to review our risk model and our synthetic-simulation methodology (no empirical claims yet)? If it holds, a short technical review note from you would carry real weight with the judges — and we'd welcome a deeper collaboration afterward. Everything is documented and reproducible. Thank you.

### T4 — Follow-up (forward original)
> Just floating this back up — happy to send the one-pager if useful. If a call is easier: [Tue 8pm / Wed 9pm / Sat 11am] work? Either way, thanks for the work you do.

### T5 — 20-min call script (5 bullets)
1. Problem: merchants pay up to the 24% microcredit ceiling for restock capital; BRAC Bank's bKash merchant loan (up to BDT 50,000) shows banks already serve this facility size.
2. What we built: 60-second demo walkthrough (voice note → NumPy audit → agent negotiation → on-chain escrow).
3. The ask: a **shadow pilot** — anonymized historical data, our engine scores in parallel, zero data leaves you.
4. What they get: free methodology review, pilot protocol, named design-partner credit in our congress validation report.
5. Close: "Can I send the one-page LOI and pilot protocol? No commitment — it just says we've talked."

### T6a — LOI (MFI, EN, 1 page)
> **LETTER OF INTEREST TO CO-DESIGN A SHADOW PILOT**
> [Date] · [Organization] · [City]
>
> [Organization] expresses interest in exploring a 90-day shadow pilot with KendraFi: KendraFi's deterministic credit engine will score anonymized historical merchant repayment data provided under our supervision, in parallel with our own process, with no customer data leaving [Organization]'s systems without written approval. This letter is non-binding, implies no financial commitment, and names [Organization] as a pilot design partner.
>
> Signature: __________ Name/Title: __________ Date: __________

### T6b — Association letter of support (Bangla, 3 sentences)
> এই পত্রের মাধ্যমে আমরা নিশ্চিত করছি যে, আমাদের সদস্যদের পাইকারি মালামাল কেনার জন্য সহজলভ্য মূলধন একটি নিয়মিত চ্যালেঞ্জ। KendraFi-এর মতো উদ্যোগ এই বাস্তব চাহিদা মেটাতে সহায়ক। ভবিষ্যতে আগ্রহী সদস্যদের সাথে পরিচয় করিয়ে দিতে আমরা উন্মুক্ত।
> (EN: We confirm that accessible restock working capital is a recurring challenge for our members; initiatives like KendraFi address a real need; we are open to introducing interested members for a future pilot.)
> স্বাক্ষর: __________ পদবি: __________ তারিখ: __________

### T7 — Pilot-interest form (5 fields)
Title: **KendraFi পাইলটে যোগ দিন / Join the KendraFi pilot interest list**
1. Name (নাম)  2. Business / market (ব্যবসা ও বাজার)  3. Phone (মোবাইল)  4. Biggest monthly financing challenge (dropdown: restock capital / interest cost / speed / collateral)  5. Would you join a 90-day pilot? (yes / maybe)

### T8 — LinkedIn post (~70 words)
> We built KendraFi — an AI-agent credit network for Dhaka's market merchants. Peer guarantees replace field officers: 45,000 BDT restock at 12.50% modeled APR vs the 24% microcredit ceiling, with zero-LLM math and on-chain escrow on a testnet with valueless test tokens. It's a synthetic simulation today; we're looking for a shadow-pilot partner to test it on real data. Representing Bangladesh at the International AI Builders Congress, Dec 26. If you run an MFI or wholesale business — I'd love 20 minutes. [demo link]

### T9 — Opportunity Connect 60-second ask (verbatim)
> "KendraFi is a zero-LLM-math credit engine plus a peer-guarantee agent protocol for market merchants — 12.50% modeled APR against the 24% microcredit ceiling. Today it's a synthetic mechanism simulation on testnet with valueless test tokens; no real-world performance claims yet, and the regulatory path follows Bangladesh Bank's e-loan circular (bank pilot of at least six months). We're scheduling a 90-day shadow pilot with one MRA-licensed MFI — zero cost, anonymized historical data, nothing leaves your systems. Can I send you our one-pager and pilot protocol?"

### T10 — Outreach log (`docs/outreach-log.md`)
| # | Date sent | Target | Channel | Template | Reply? | Next action |
| :---: | :--- | :--- | :--- | :---: | :--- | :--- |
| 1 | | Karwan Bazar Traders Assoc. | WhatsApp | T2 | | |
| 2 | | | | | | |

---

## Completion check

- [ ] 8 emails + 1 WhatsApp sent by Nov 7 (log has 9 rows)
- [ ] Single follow-up pass done Nov 25–30
- [ ] `docs/REALITY_ANCHORS.md` exists — **DONE 2026-10-26**
- [ ] Any signed letter photographed → `docs/lois/` → agent integrates by Dec 22
- [ ] `SCORECARD.md` R2/R3/R4 statuses updated by agent in the Dec 19–24 pass

## Known limits (do not "fix" silently)

- Cold outreach with near-zero follow-up time ≈ **at most 1 warm conversation expected**; a signed MFI LOI by Dec 26 is possible but unlikely — the fallback evidence (documented pipeline + interest list + pilot protocol + official anchors) is sized for that reality.
- **Never** claim interest-list signups as "merchant demand" unless the signers are merchants. Label it "pilot interest list".
- The association WhatsApp number is not published in the plan — find it on the market office or the association's Facebook page; do not invent one.
- `docs/INVESTOR_ONE_PAGER.md` is the attachment for all emails; if it still carries retired-competition framing, finish the branding cleanup before Session 1.
- No paying for signatures, no overclaiming: an LOI says "interest to explore", nothing more — the honest-tx-badge brand depends on it.
