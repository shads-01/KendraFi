# DESIGN.md — KendraFi UI Design System & Visual Specification Guide

> **MANDATORY DIRECTIVE FOR ALL AI AGENTS & DEVELOPERS:**  
> Whenever any agent or developer performs tasks related to the KendraFi frontend or user interface, you **MUST** strictly follow the exact design properties, tokens, color codes, typography, layout rules, animations, and multi-view structure specified in this document. **Zero arbitrary styling, micro unreadable fonts (<12px), or dark-theme drift is permitted.**

---

## 1. Design Inspiration & Core Philosophy

The KendraFi visual system is inspired by the **Planora Productivity & Banking Dashboard** design language (by Agensip on EpicPxls) fused with high-velocity FinTech ergonomics. It embodies:
- **Clean Enterprise Light Canvas:** Soft neutral backdrop (`#F4F5F7`), crisp elevated white cards (`#FFFFFF`), generous white space, and zero visual clutter.
- **Warm Energetic Primary Accent:** Signature vibrant **Orange (`#FF5C00`)** used for primary calls-to-action, brand identity, active navigation states, and interactive highlights.
- **Big, High-Legibility Typography:** Readable at a distance for hackathon judges and executive presentations. No unreadable micro text (minimum 12px `text-xs` for chips/badges, standard `text-sm` to `text-base` for body, `text-xl` to `text-3xl` for metrics and titles).
- **Lively Micro-Animations & Dynamic Feedback:** Shimmering gradient buttons (`.btn-animated-primary`), pulsing agent nodes, bouncing voice note equalizer bars, flowing SVG data packet cables (`animate-data-flow`), and interactive card hover lifts (`.planora-card-interactive`).
- **Pastel Semantic Feedback Tints:** Multi-tier status badges combining vivid foreground text with 10%–15% opacity pastel background tints (Emerald for verified/completed, Crimson for attention/blocked, Electric Blue for blockchain/zk, Sunset Peach for in-progress/active).
- **Multi-View Architecture:** Seamless switching between **Overview (Landing Page)**, **Command Center (Operational Dashboard)**, and **Backtest Analytics (Empirical Monte Carlo View)**.

---

## 2. Typography System & Sizing Scale

### 2.1 Font Family Stack
- **Display / Headings:** **`Plus Jakarta Sans`** (Google Fonts, weights 500/600/700/800) — crisp geometric-humanist for hero, section titles, KPI figures
- **Body / UI / Data:** **`Inter`** (Google Fonts, weights 400/500/600/700) — high x-height, true tabular numerals for BDT amounts, percentages, DSCR, ledger tables
- **Bangla (EN + বাংলা HUD, merchant names, voice notes):** **`Hind Siliguri`** (Google Fonts, weights 400/500/600/700) — kept in BOTH display and body stacks so `.kf-bn` never falls back to a Latin face
- **Hashes / Wallet addresses / Axis labels only:** **`IBM Plex Mono`** (Google Fonts, weights 400/500/600/700)

```css
--font-display: var(--font-plus-jakarta, "Plus Jakarta Sans"), var(--font-hind-siliguri, "Hind Siliguri"), -apple-system, BlinkMacSystemFont, sans-serif;
--font-sans: var(--font-inter, "Inter"), var(--font-hind-siliguri, "Hind Siliguri"), -apple-system, BlinkMacSystemFont, sans-serif;
--font-mono: var(--font-ibm-plex-mono, "IBM Plex Mono"), ui-monospace, SFMono-Regular, Menlo, monospace;
```

All tokens are loaded via self-hosted `next/font/google` in `src/app/layout.tsx` (NO external `<link>` tags).

### 2.2 Strict Typography Sizing Scale (Role-based, no micro-fonts)
| Role | CSS Token | Pixel Equivalent | Weight / Tracking | Usage Context |
| :--- | :--- | :--- | :--- | :--- |
| Hero display | `--text-hero` | `clamp(2rem, 2.4vw, 2.5rem)` → 32–40px | 700 / -0.028em | Overview hero title only |
| Section title | `--text-title` | `clamp(1.4375rem, 1.7vw, 1.625rem)` → 23–26px | 700 / -0.022em | Section headers, view banners, card/panel titles |
| KPI figure | `--text-kpi` | `clamp(1.5rem, 1.7vw, 1.75rem)` → 24–28px | 700 / -0.025em + `tnum` | Headline BDT/APR/DSCR numbers, proof strip values |
| Panel title | `--text-h3` | `1.0625rem` → 17px | 600 / -0.012em | Stage cards, roster names, simulator card titles |
| **Body prose** | `--text-body` | `0.875rem` → **14px** | 400 / 1.55 | Paragraph text, card descriptions, scenario summaries |
| UI label / button / KV key | `--text-ui` | `0.8125rem` → **13px** | 500 / 1.5 | Buttons, nav tabs, key-value list keys, chips |
| Meta / caption / note | `--text-meta` | `0.8125rem` → **13px** | 400 / muted | Helper text, table headers, badge notes (never < 13px) |
| Badge / chip / tag | `--text-badge` | `0.75rem` → **12px** | 600 / +0.01em | Status pills, scenario badges, agent tags |
| Micro / agent ID / table header | `--text-micro` | `0.75rem` → **12px** | 600 / +0.04em | Agent IDs (AGT-01), table column headers, compact labels |
| Mono / hash / ledger ID | `--text-mono` | `0.78125rem` → **12.5px** | 400 | Wallet addresses, EIP-712/ZK hashes, SVG axis labels |

> ⚠️ **RULE:** Never use below 12px. Badge/chip/micro floor is 12px (`text-xs` equivalent). Body floor is 13px meta / 14px body. Bangla line-height ≥ 1.6 body / ≥ 1.3 headings. All financial figures, BDT amounts, percentages, DSCR values, and ledger/backtest table columns use `font-variant-numeric: tabular-nums` (`.kf-tabular` utility).

> ⚠️ **RULE:** The old `Instrument Sans` / `Instrument Serif` / `Noto Sans` families have been retired. `--font-serif-accent` removed. Tailwind `fontFamily.sans` override deleted so the CSS token wins.

---

## 3. Color Palette & Style Tokens

### 3.1 Primary Brand & Accent Colors (Warm Muslin + Terracotta + Ultramarine)

| Color Name | Hex Code | CSS Variable | Usage |
| :--- | :--- | :--- | :--- |
| **Canvas / Page Background** | `#F4EEE6` | `--bg-canvas` | Overall application background (warm muslin sand) |
| **Subtle Surface** | `#E8E0D5` | `--bg-subtle` | Secondary backgrounds, disabled states |
| **Card Surface** | `#FCF9F4` | `--surface-card` | Main card backgrounds, elevated containers |
| **Warm Surface** | `#F6F1EA` | `--surface-warm` | Alternate card rows, hover states, input backgrounds |
| **Vault Surface** | `#EFE6DA` | `--surface-vault` | Hero ticket, facility amount card |
| **Ink Primary** | `#241915` | `--surface-ink`, `--ink-primary` | Headings, prominent figures, primary text |
| **Ink Soft** | `#33241F` | `--surface-ink-soft` | Secondary headings, strong labels |
| **Border Subtle** | `#DFD5C7` | `--border-subtle` | 1px structural borders, dividers |
| **Border Strong** | `#C5B6A3` | `--border-strong` | Emphasis borders, table header rules |
| **Terracotta (Primary Accent)** | `#C0502B` | `--accent-primary` | Brand mark, primary CTA buttons, active pills, progress fills, key links |
| **Terracotta Hover** | `#A34324` | `--accent-hover` | Primary button hover, active link hover |
| **Terracotta Soft** | `#F8EBE4` | `--accent-soft` | Selected tab background, active scenario pill, warm highlight backgrounds |
| **Terracotta Border** | `#E5C2B3` | `--accent-border` | Accent underlines, focused input rings |
| **Ultramarine (Complement)** | `#3653A5` | `--complement-primary` | Secondary brand voice, complementary highlights, "neighboring shops" phrase |
| **Ultramarine Soft** | `#EBF0FA` | `--complement-soft` | Info tags, low-priority badges, complementary tint backgrounds |
| **Success Green** | `#059669` | `--status-valid` | DSCR pass, quorum verified, repaid status, positive utility |
| **Success Tint** | `#E8F8F0` | `--status-valid-bg` | Verified supplier badges, growth chips, success containers |
| **Attention Red** | `#FF1744` | `--status-danger` | Red-Team intercept, unverified counterparty, overdue, critical alerts |
| **Danger Tint** | `#FEECEE` | `--status-danger-bg` | Threat badges, security alert containers |
| **Warning Amber** | `#E8A838` | `--status-warn` | Bailout active, peer review pending, conditional states |
| **Warn Tint** | `#FFF8E8` | `--status-warn-bg` | Bailout chips, pending review containers |
| **Muted Text** | `#52423A` | `--ink-secondary` | Body copy, descriptions, secondary labels |
| **Subdued Text** | `#756359` | `--ink-muted` | Captions, timestamps, helper text, hash prefixes |

---

## 3.2 Semantic Color Aliases (Tailwind-compatible via CSS variables)

| Alias | Resolves To | Use For |
| :--- | :--- | :--- |
| `bg-canvas` | `var(--bg-canvas)` | Page background |
| `bg-card` | `var(--surface-card)` | Card backgrounds |
| `text-primary` | `var(--ink-primary)` | Headings, key figures |
| `text-secondary` | `var(--ink-secondary)` | Body prose |
| `text-muted` | `var(--ink-muted)` | Captions, metadata |
| `border-subtle` | `var(--border-subtle)` | Standard borders |
| `accent` | `var(--accent-primary)` | Primary actions, brand marks |
| `accent-soft` | `var(--accent-soft)` | Selected/active states |
| `valid` | `var(--status-valid)` | Success states |
| `danger` | `var(--status-danger)` | Critical alerts, security blocks |
| `warn` | `var(--status-warn)` | Conditional/warning states |

---

## 4. Animation System & Keyframe Tokens

KendraFi features a modern micro-animation engine built directly into `src/app/globals.css`:

### 4.1 Keyframes & Classes
- **Button Shimmer & Lift (`.btn-animated-primary`):**
  - Vibrant gradient from `#FF5C00` to `#E05200`.
  - Floating shadow: `shadow-[0_4px_16px_rgba(255,92,0,0.25)]`.
  - Hover state: `-translate-y-0.5 shadow-[0_8px_24px_rgba(255,92,0,0.35)]`.
  - Continuous animated sheen sweep via `::after` gradient transform.
- **Card Interactive Lift (`.planora-card-interactive`):**
  - Crisp white background, `rounded-2xl`, border `#E5E7EB`.
  - Hover state: `-translate-y-1 border-[#FFD8BF] shadow-[0_12px_28px_-6px_rgba(0,0,0,0.08)]`.
- **SVG Data Packet Flow (`.animate-data-flow`):**
  - Dashed SVG stroke moving dynamically along agent connection chords (`stroke-dashoffset: 40`).
- **Bangla Voice Equalizer Bounce (`.animate-wave-bar`):**
  - Alternating height bounce (`waveBarBounce`) scaled across 16 voice bars with staggered animation delays (0.1s to 0.7s).
- **Pulsing Agent Halos (`animate-pulse-glow-orange` & `animate-pulse-glow-green`):**
  - Multi-stage box-shadow diffusion giving active agents a breathing, living aura.
- **Ceramic Phone Chassis (`.phone-chassis`):**
  - Multi-layer bezel with realistic camera notch, ear speaker pill, and depth shadow `shadow-[0_20px_50px_-10px_rgba(0,0,0,0.12)]`.

---

## 5. Multi-View Architecture

KendraFi provides three top-level views managed by `activeView` in `src/app/page.tsx` and toggled via `JudgeCommandHeader`:

### 5.1 View 1: Overview (`"landing"`) — High-Impact Protocol Landing Page
- **Component:** `src/components/ProtocolLandingView.tsx`
- **Features:**
  1. **Hero Badge:** "AI Builders Congress 2026 • FinSphere AI: SME Capital Engine"
  2. **Hero Header & Value Prop:** Large high-contrast heading, clear subheader, and dual CTAs ("Launch Command Center" and "Explore Monte Carlo Backtest").
  3. **Live Protocol Metrics Ticker:** 6 metric cards (45,000 BDT facility, 12.50% APR, 1.6800x DSCR, 100% Staked, 1.50% Wholesaler MDR, +21.96% FATE AUC Uplift).
  4. **Interactive Scenario Launchpad:** 3 scenario cards with direct "Run Scenario" actions that instantly switch the app into the Command Center and trigger the scenario.
  5. **Dual Problem Visualizer:** "The Informal Merchant Trap" (24-27% predatory APR, cash-only) vs "The KendraFi Solution" (12.50% APR, zero-trust EIP-712 settlement).
  6. **5 Autonomous Agent Persona Cards:** Interactive grid featuring Rahim Store, Nasrin Pharmacy, Fatema Textiles, Kamal Agro, and Sohel Electronics with live balances and roles.
  7. **5-Layer ABCD Architecture Grid:** Visual mapping of Tier 0 Perception, Tier 1 CNP Arena, Tier 2 Risk Gate, Tier 3 ZK-Solvency, and Tier 4 Blockscout Settlement.

### 5.2 View 2: Command Center (`"command_center"`) — Live 3-Panel Cockpit
- **Components:**
  - Left Panel: `MerchantMobilePanel.tsx` (Ceramic smartphone with voice restock note, invoice OCR, scenario triggers, 20/80 joint lending economics).
  - Center Panel: `KendraArenaPanel.tsx` (5-agent pentagon arena with animated SVG chords, 3-round CNP negotiation timeline, ZK solvency proof card, Nash Equilibrium table).
  - Right Panel: `SecurityEscrowPanel.tsx` (4-tier zero-trust firewall, EIP-712 quorum session keys, direct B2B escrow breakdown, Blockscout verification link).

### 5.3 View 3: Backtest Analytics (`"backtest"`) — Empirical Monte Carlo Dashboard
- **Component:** `src/components/MonteCarloAnalyticsView.tsx`
- **Features:**
  1. Full-screen empirical simulation analysis of 1,000 Kendras / 5,000 synthetic merchants.
  2. 4 Primary KPI cards: +21.96% AUC lift (0.866 vs 0.742 baseline), -60.76% default reduction (1.1% vs 14.8%), $18.42M BDT simulated volume, 0.00% collusion escape.
  3. Federated Hetero-LR benchmark comparison (IEEE P3652.1 citation).
  4. Feature importance ranking bar chart (Besley-Coate Peer Staking, FATE Supplier KYB, Graph Collusion Entropy, Invoice Velocity).
  5. Quick action CTA to return directly to the live Command Center.

---

## 6. Mathematical Invariants & Reconciled Numbers

All numbers across all views must strictly reconcile to the core protocol economics:
- **Loan Principal:** `45,000.00 BDT` ($400 USD, 30-day tenor)
- **Borrower Interest Rate:** `12.50% APR` (ACT/365: `462.33 BDT` total interest)
- **Gross Repayment Amount:** `45,462.33 BDT`
- **Daily Automated Sales Sweep:** `1,515.41 BDT/day` over 30 days
- **Wholesaler MDR Rebate (Meghna Group):** `1.50% flat` (`-675.00 BDT`)
- **Net Direct Supplier Payout:** `44,325.00 BDT`
- **Borrower DSCR:** `1.6800x` (Threshold $\ge 1.25\text{x}$)
- **Besley-Coate Peer Guarantees (100% total):**
  - Nasrin Pharmacy (AGT-04): 40.0% (`18,184.93 BDT`)
  - Fatema Textiles (AGT-02): 35.0% (`15,911.82 BDT`)
  - Kamal Agro (AGT-03): 25.0% (`11,365.58 BDT`)
  - Sohel Electronics (AGT-05): 0.0% (Abstained, CV = 0.62)
- **Federated Hetero-LR Survival Score:** `98.5%` ($p_1 = 0.985$)
- **Federated Hetero-LR AUC Lift:** `+21.96%` ($0.8769$ vs $0.7190$ Solo MFS baseline)

---

## 7. Floating Browser Mockup Hero (Landing Page)

Inspired by modern SaaS design systems (Planora/InternLink), the landing page features a **floating browser window mockup** (`.browser-window-mockup`):
- **Window Chrome:** Rounded-3xl ceramic container (`bg-white/95`, `border border-[#E5E7EB]`, `shadow-2xl hover:shadow-orange-500/10`) with macOS traffic light buttons (Red `#EF4444`, Amber `#F59E0B`, Green `#10B981`) and a centered subtle URL pill (`bg-[#F3F4F6]`, lock icon, monospace URL: `kendrafi.network/dhaka/kendra-01/dashboard`).
- **Internal Mini Navigation Sidebar:** Quick navigation icons with high-contrast active pill:
  - `Dashboard` (Active emerald tint `#ECFDF5` + `#059669`)
  - `Browse Loans`
  - `Agent Arena`
  - `ZK Privacy`
  - `Risk Gateways`
- **Merchant Greeting Header:** High-visibility greeting: `Welcome back, Rahim Store` with subtitle `Karwan Bazar Rice & Grocery • Active Borrower Node (AGT-01)` and notification bell + merchant avatar badge (`RS`).
- **3 Prominent Metric Cards:**
  1. `Active Facility`: **45,000 BDT** (30-Day Tenor @ 12.50%)
  2. `Cosigned Quorum`: **4-of-5 Signed** (100.0% Coverage Locked)
  3. `Solvency Score`: **1.6800x** (98.5% FATE Hetero-LR)
- **"Recommended for you" Restock Facilities:**
  - 1st Row: Fully populated facility card: `50 Sacks Miniket Rice • Meghna Group Wholesale` (30-Day Tenor, 1.50% Wholesaler MDR, `98.5% match` chip).
  - 2nd & 3rd Rows: Realistic shimmering skeleton rows (`.skeleton-shimmer`) with match percentage chips (`87.0% match`), illustrating active agent discovery in progress.
- **Exterior Floating Accent Badges:**
  - Top-Right Floating Badge (`.animate-float-slow`): `ZK Solvency Score: 98.5 / 100` with `16-Bit Verified` emerald chip.
  - Bottom-Left Floating Badge (`.animate-float-delayed`): `New Syndicate Quorum: Nasrin Pharmacy Cosigned` with `40.0% Stake` orange chip.

---

## 8. Reactive Skeleton Loaders & Transition Rules

During asynchronous operations (scenario execution, OCR ingestion, voice note parsing, ZK solvency proof generation, and on-chain escrow cosigning), UI components **MUST** render smooth shimmering skeleton loaders instead of blank or frozen states:

- **CSS Shimmer Effect:**
  ```css
  @keyframes skeletonShimmer {
    0% { background-position: -200% 0; }
    100% { background-position: 200% 0; }
  }
  .skeleton-shimmer {
    background: linear-gradient(90deg, #F3F4F6 25%, #E5E7EB 50%, #F3F4F6 75%);
    background-size: 200% 100%;
    animation: skeletonShimmer 1.8s infinite ease-in-out;
  }
  ```
- **Execution States:**
  - `MerchantMobilePanel.tsx`: Shimmering OCR table rows and audio waveform skeleton when `isExecuting` is true.
  - `KendraArenaPanel.tsx`: Shimmering CNP message rows and ZK commitment proof card during execution.
  - `SecurityEscrowPanel.tsx`: Shimmering 4-tier firewall gate indicators and 4-signer session key rows during verification.

---

## 9. Pagination Standards & Controls

All data-intensive lists, feeds, and tables must implement clean, accessible pagination controls matching the Planora design tokens:

- **Styling Tokens:**
  - Inactive Page Button: `.pagination-btn` (`px-3 py-1.5 rounded-xl text-xs font-bold bg-[#F3F4F6] text-[#4B5563] border border-[#E5E7EB] hover:bg-white`)
  - Active Page Button: `.pagination-btn-active` (`bg-[#FF5C00] text-white shadow-sm border border-[#FF5C00]`)
- **Implemented Paginated Elements:**
  1. **Contract Net Protocol (CNP) Timeline:** Round filters (`All`, `R1`, `R2`, `R3`) + Previous/Next pagination for multi-agent negotiation logs.
  2. **Besley-Coate Nash Equilibrium Table:** Multi-page paging (`P1`, `P2`) with quick toggle chips.
  3. **Feature Importance Ranking List:** 2-page pagination (`Page 1 of 2` and `Page 2 of 2`) displaying top 3 features per page.
  4. **Synthetic Kendra Cohort Dataset Explorer:** Full table pagination across 1,000 Kendras (5 samples per page, `< Previous`, `1`, `2`, `Next >`).

---

## 10. Animated Interactive Analytical Charts & ROC-AUC Dual Visualizer

In the **Backtest Analytics View** (`MonteCarloAnalyticsView.tsx`), the protocol features an interactive SVG-driven ROC-AUC and Precision-Recall dual curve visualizer:
- **Interactive Threshold Slider:** $\tau \in [0.10, 0.85]$ allowing judges to dynamically slide the operating cutoff threshold.
- **Dynamic Operating Point Cursor:** Moving cursor dot on the ROC curve that updates in real-time as $\tau$ changes.
- **Live Performance Metrics:** Real-time calculation and display of True Positive Rate (Sensitivity), False Positive Rate ($1 - \text{Specificity}$), Precision (PPV), and F1 Score at the selected threshold.
- **Visual Curves:**
  - **KendraFi Protocol Curve (Green):** $\text{AUC} = 0.8769$ with smooth cubic bezier curve.
  - **Solo MFS Baseline (Red Dashed):** $\text{AUC} = 0.7190$ representing traditional uncollateralized microfinance.
  - **Random Baseline (Gray Diagonal):** $\text{AUC} = 0.5000$.
  - **Shaded Lift Area:** Soft emerald gradient fill illustrating the **+21.96% AUC Lift**.

