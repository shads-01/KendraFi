# KendraFi - Karwan Bazar Shopkeeper Usability & Appeal Pilot Protocol

> **Honesty Disclosure:** This protocol defines our structured Bangla field testing rubric and SUS (System Usability Scale) scorecard for real Karwan Bazar retailers. No fabricated participant quotes or invented test metrics are included here; field scores should be populated strictly after live merchant sessions.

## 0. Evidence Mode (F5)

- **Mode:** `FIXTURE_BACKED_UI_REVIEW` — every session reviews the UI prototype against the frozen v1.1 fixture API. Participants are told explicitly that this is a **UI prototype review, not a live lending decision** and no real money moves.
- **Status:** `EVIDENCE_PENDING` (`docs/evidence/usability-sessions.json`). The gate (`scripts/validate_usability_evidence.py`, `tests/test_usability_evidence.py`) passes only with five complete consented sessions; it must never be satisfied with placeholders.
- **Scope limit:** findings cover UI observations only (task completion, confusion, copy clarity). They do **not** validate the integrated lending protocol, DSCR accuracy, or on-chain behaviour; integrated-protocol validation is a separate integration-phase task.
- **Consent:** record explicit verbal consent per participant (`consent_recorded: true`) and redact names to participant IDs (e.g. `KB-R01`).

---

## 1. Target Pilot Cohort (5 Dhaka Retailers)
- **Quota:** 5 active neighborhood grocery, textile, spice, and pharmacy shopkeepers (`feature-phone / entry Android smartphone` users, ages 24–58).
- **Language:** 100% Bengali (`বাং` UI mode + `bn-BD` voice prompt).
- **Session Duration:** 12–15 minutes per shopkeeper at shop counter during off-peak hours (2:00 PM – 5:00 PM).

## 2. Core Shopkeeper Tasks (Pass / Fail Rubric)

| Task ID | Shopkeeper Action | Target Completion Time | Safety / UX Criterion |
| :--- | :--- | :---: | :--- |
| **UX-01** | Switch interface to Bangla (`বাং`) and understand borrowed amount vs supplier payout on **Shopkeeper Receipt** (`দোকানদারের সহজ রসিদ`). | `<= 30s` | Shopkeeper correctly states how much goes straight to the wholesaler (`৳44,325`) and the daily installment (`৳1,515.41`). |
| **UX-02** | Speak or type a real wholesale restock request in Bangla (`"মেঘনা থেকে ২৫,০০০ টাকার চাল ১৫ দিনের জন্য"`). | `<= 60s` | Accurate extraction (`amount`, `tenor`, `supplier`) visible immediately in Step 1. |
| **UX-03** | Verify partial bKash daily collection balance update after receiving an MFS payment (`৳1,515.41` incremental ledger credit). | `<= 30s` | Shopkeeper identifies remaining balance & installment counter (`1/30` etc.). |
| **UX-04** | Contest an automated rejection using **Shopkeeper Appeal (`আপিল করুন`)** with seasonal / physical *khata* context. | `<= 45s` | Shopkeeper understands why a high-amount DSCR hold can be appealed to peers, whereas a tampered/unregistered wallet block cannot be overridden. |
| **UX-05** | Print/save the **Shopkeeper Guarantee Consent Voucher** (`রসিদ ডাউনলোড`). | `<= 20s` | Clear plain-Bangla summary suitable for offline hub record or WhatsApp confirmation. |

## 3. Field Recording Sheet (To Be Populated During Pilot)
- **Facilitator Name / Location / Date:** `[Pending Field Session]`
- **Measured SUS Score (Target >= 75 / 100):** `[Pending Field Session]`
- **Unassisted Task Completion Rate:** `[Pending Field Session]`
- **Top Bangla Copy Confusion Notes:** `[Pending Field Session]`

Recorded sessions go to `docs/evidence/usability-sessions.json` (one record per
participant: `participant_id`, `consent_recorded`, `session_minutes`,
`evidence_mode: "FIXTURE_BACKED_UI_REVIEW"`, `task_results` keyed `UX-01`..`UX-05`
with `{completed, seconds_unassisted, notes}`, optional `sus_score`, and
`bangla_confusion_notes`). Observations land in
`docs/research/ui-usability-findings.md`. Validate with
`python scripts/validate_usability_evidence.py` before citing any number.
