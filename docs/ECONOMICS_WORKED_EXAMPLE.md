# KendraFi — Reconciled Loan, Fee, Repayment, Default & Guarantee Worked Example

> **Authoritative Spec Alignment:** Every constant and rounding step below matches [`CONTEXT.md`](../CONTEXT.md) §2 and [`api/core/risk_engine.py`](../api/core/risk_engine.py) (`ACT/365` day-count). Reconciled automatically by [`tests/test_economics_reconciliation.py`](../tests/test_economics_reconciliation.py).

---

## 1. Canonical Facility Assumptions (Rahim Store `AGT-01`)

| Parameter | Exact Formula / Policy | Value | Paid / Borne By |
| :--- | :--- | :---: | :--- |
| **Facility Principal ($L_1$)** | Wholesale rice restock (`50 sacks Miniket`) | **`45,000.00 BDT`** | Wholesale pool (80% MFI/Bank + 20% platform roadmap) |
| **Tenor ($\Delta\tau$)** | ACT/365 fixed cycle | **`30 days`** | Fixed term |
| **Wholesaler MDR** | `1.50%` flat on principal (`45,000 × 0.015`) | **`675.00 BDT`** | KYB supplier (`MEGHNA-01`) for instant fraud-screened B2B payout |
| **Net Supplier Payout** | `45,000.00 − 675.00` (`98.50%`) | **`44,325.00 BDT`** | Disbursed directly to `0x71C...A91` (never touches borrower wallet) |
| **All-In Borrower APR** | `8.50%` wholesale + `0.40%` IT + `1.40%` NPL + `1.20%` platform + `1.00%` peer | **`12.50% APR`** | Borrower (`AGT-01`) |
| **Total Borrower Interest** | `45,000 × 0.125 × (30 / 365)` | **`462.33 BDT`** | Borrower (`AGT-01`) |
| **Gross Repayment ($R_1$)** | `round(45,000 × (1 + 0.125 × 30 / 365), 2)` | **`45,462.33 BDT`** | Total obligation locked by peer syndicate |
| **Daily MFS Sweep** | `1,515.41 BDT` × 29 days + `1,515.44 BDT` day 30 | **`1,515.41 BDT/day`** | Automated bKash/Nagad merchant sweep (exact sum = `45,462.33`) |

### Itemized APR Cost Waterfall (Per 30-Day `45,000 BDT` Cycle)
- **Wholesale Cost of Funds (`8.50%` APR):** `45,000 × 0.085 × (30 / 365) = 314.38 BDT`
- **IT / Serverless Ops (`0.40%` APR):** `45,000 × 0.004 × (30 / 365) = 14.79 BDT`
- **NPL Buffer Provision (`1.40%` APR):** `45,000 × 0.014 × (30 / 365) = 51.78 BDT`
- **Protocol Platform Fee (`1.20%` APR):** `45,000 × 0.012 × (30 / 365) = 44.38 BDT` (`~0.53M BDT/yr` across `1,000` active slots × 12 cycles, plus `8.10M BDT/yr` MDR)
- **Peer Yield Allocation (`1.00%` APR):** Calculated on staked `R_1`: `45,462.33 × 0.010 × (30 / 365) =` **`37.37 BDT`** *(total borrower interest charge component is `36.99 BDT` on `L_1`; tiny `0.38 BDT` difference covered by platform buffer so guarantors earn `1.00%` APR on full locked stake)*.

---

## 2. Underwriting & Peer Guarantee Stake Allocation

1. **Zero-LLM Deterministic Audit (`AGT-01`):**
   - Daily net inflow: $\hat{\mu}_{\text{net},1} = 8{,}500 - 3{,}450 = 5{,}050.00\text{ BDT/day}$, household subsistence $C_{\text{sub},1} = 2{,}200.00\text{ BDT/day}$, $\hat{\sigma}_{\text{net},1} = 1{,}012.35\text{ BDT/day}$.
   - Projected 95%-confidence cashflow:
     $$\text{CF}_{\text{proj},1} = (5{,}050 - 2{,}200)\cdot 30 - 1.645\cdot 1{,}012.35\cdot \sqrt{30} = 76{,}376.71\text{ BDT}$$
   - Debt-Service Coverage Ratio: `76,376.71 / 45,462.33 = 1.6800x >= 1.25`.
   - Zero-Knowledge 16-bit CDS94 Solvency Excess: $v = 76{,}376$, threshold $T = \mathrm{round}(1.25 \times 45{,}462.33) = 56{,}828$, $\Delta v = 19{,}548 \in [0, 65{,}535]$.
2. **Assortative Stake Allocation (`40%` Session-Key Cap Enforced):**

| Agent | Merchant | Reliability ($p_j$) | Buffer ($B_j$) | Locked Share ($\alpha_j^*$) | Locked Collateral | Expected Utility ($E[U_j]$) |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: |
| `AGT-04` | Nasrin Pharmacy | `0.992` | `85,000.00` | **`40.0%`** *(cap-bound)* | **`18,184.93 BDT`** | **`+169.85 BDT`** |
| `AGT-02` | Fatema Textiles | `0.970` | `48,000.00` | **`35.0%`** | **`15,911.82 BDT`** | **`+64.12 BDT`** |
| `AGT-03` | Kamal Agro | `0.960` | `34,642.85` | **`25.0%`** | **`11,365.58 BDT`** | **`+51.40 BDT`** |
| `AGT-05` | Sohel Electronics | `0.890` | `12,000.00` | `0.0%` *(abstained, $CV=0.634>0.55$)* | `0.00 BDT` | `-142.60 BDT` *(avoided)* |
| **Total** | **3 Active Guarantors** | — | — | **`100.0%`** | **`45,462.33 BDT`** | — |

---

## 3. Three Settlement & Default Resolution Outcomes

| Outcome Path | Trigger Condition | Principal / Unpaid Balance Handling | Guarantor Collateral Outcome | Net Lender Loss |
| :--- | :--- | :--- | :--- | :---: |
| **Path A: On-Time Repayment** *(Happy Path)* | All 30 daily sweeps succeed (`30 × 1,515.41 + 0.03 = 45,462.33`) | Lender pool receives principal + agreed yield; protocol retains fee + MDR | All `45,462.33 BDT` unlocked + exact `1.00% APR` yield paid: Nasrin **`৳14.95`**, Fatema **`৳13.08`**, Kamal **`৳9.34`** (**Total `৳37.37`**) | **`0.00 BDT`** |
| **Path B: Idiosyncratic Borrower Default** *(e.g., Day 15 Missed)* | Only 15 sweeps collected (`22,731.15 BDT` paid; `22,731.18 BDT` unpaid after grace) and syndicate average is healthy | `KendraEscrow` slashes locked peer collateral pro-rata to cover unpaid `22,731.18 BDT` | Slashed pro-rata: Nasrin **`৳9,092.47`** (`40%`), Fatema **`৳7,955.91`** (`35%`), Kamal **`৳5,682.80`** (`25%`); remainder (`22,731.15`) unlocked with `0` yield | **`0.00 BDT`** *(within `31.31%` peer-absorption buffer)* |
| **Path C: Covariant Monsoon Shock** *(Scenario C)* | Regional inflow shock (`−44.2%` across Karwan Bazar cluster) | Exogenous shock triggers `FLASH_BAILOUT_ACTIVE` (`14-day` grace moratorium via `675.00 BDT` MDR bailout reserve) | **Zero reputational slashing**; stakes remain protected and unlock on rescheduled recovery | Shielded by MDR bailout reserve (`−60.76%` portfolio NPL loss in backtest) |

---

## 4. Synthetic Backtest vs Real Partner Validation Boundary & MFS Sandbox Spec

1. **Current Dataset Scope:** All default-rate and ROC-AUC figures (`0.8769` vs `0.7190` = `+21.96%`; net NPL `27.21% -> 10.68%`) come from our reproducible `seed=20260422` Karwan Bazar Monte Carlo simulation (`1,000 Kendras / 5,000 synthetic merchants`, `api/scripts/monte_carlo_backtest.py`). **No real-world historical loan performance claim is made yet.**
2. **Partner MFS Sandbox Contract (Already Enforced in Code):**
   - Webhook endpoint: `POST /api/kendra/mfs-webhook` (`api/core/mfs_security.py`) accepts `provider` (`BKASH` | `NAGAD` | `ROCKET`), `provider_tx_id`, `facility_id`, `amount_bdt`, signed with header `X-MFS-Signature = HMAC_SHA256(secret, "{timestamp}.{PROVIDER}.{TX_ID}.{FACILITY_ID}.{amount:.2f}")` and `X-MFS-Timestamp` (`<= 300s` skew).
   - Ready for direct drop-in replacement with licensed bKash Tokenized Checkout / Nagad webhook payload verifier once partner sandbox credentials are provisioned.
3. **Required Partner Data Columns for Post-Competition Out-of-Sample Validation:** Anonymized merchant ID (salted SHA-256), weekly MFS cash-in/cash-out totals, wholesaler payment history (`>= 90 days`), binary 30/60/90-day default outcome, and Dhaka ward/weather date index.
